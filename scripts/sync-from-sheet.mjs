#!/usr/bin/env node
/**
 * Sync pipeline: Google Sheet "OnStandby" (tab: "Desk & Tech") -> data/onstandby.json
 *
 * Node >= 20, zero external dependencies.
 * Read-only against Google Sheets: NEVER mutates cells or touches scorecard formulas in K1:L10.
 *
 * Usage:
 *   node scripts/sync-from-sheet.mjs                         # Sync via authenticated `gsheets` CLI
 *   node scripts/sync-from-sheet.mjs --input export.csv      # Sync from exported CSV or API JSON file
 *   node scripts/sync-from-sheet.mjs --api-key $SHEETS_KEY   # Sync via Sheets REST API v4
 *   node scripts/sync-from-sheet.mjs --verify                # Validate data/onstandby.json schema
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');

export const DEFAULT_SPREADSHEET_ID = '1t2l7Mqh0K1_n7I8NUGBjDOMEdRxqaU-yhhfmQlniF9o';
export const DEFAULT_SHEET_NAME = 'OnStandby';
export const DEFAULT_SHEET_TAB = 'Desk & Tech';
export const DEFAULT_OUTPUT_PATH = resolve(REPO_ROOT, 'data/onstandby.json');

export const ITEM_KEYS = Object.freeze([
  'id',
  'title',
  'category',
  'status',
  'price_usd',
  'specs',
  'url',
  'added_date',
  'notes',
]);

export const VALID_STATUSES = new Set(['open', 'owned', 'archived']);
const ID_PATTERN = /^ss-\d{3,}$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const NUMERIC_PRICE_PATTERN = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*$/;

function parseArgs(argv) {
  const options = {
    sheetId: process.env.ONSTANDBY_SHEET_ID || DEFAULT_SPREADSHEET_ID,
    sheetName: process.env.ONSTANDBY_SHEET_NAME || DEFAULT_SHEET_NAME,
    sheet: process.env.ONSTANDBY_SHEET_TAB || DEFAULT_SHEET_TAB,
    input: null,
    csvUrl: process.env.ONSTANDBY_CSV_URL || null,
    apiKey: process.env.GOOGLE_SHEETS_API_KEY || null,
    output: DEFAULT_OUTPUT_PATH,
    syncedAt: null,
    dryRun: false,
    verify: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for ${arg}`);
      }
      i += 1;
      return argv[i];
    };

    switch (arg) {
      case '--sheet-id':
        options.sheetId = next();
        break;
      case '--sheet-name':
        options.sheetName = next();
        break;
      case '--sheet':
        options.sheet = next();
        break;
      case '--input':
      case '-i':
        options.input = next();
        break;
      case '--csv-url':
        options.csvUrl = next();
        break;
      case '--api-key':
        options.apiKey = next();
        break;
      case '--output':
      case '-o':
        options.output = resolve(process.cwd(), next());
        break;
      case '--synced-at':
        options.syncedAt = next();
        break;
      case '--dry-run':
        options.dryRun = true;
        break;
      case '--verify':
        options.verify = true;
        break;
      case '--help':
      case '-h':
        options.help = true;
        break;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
}

function printHelp() {
  console.log(`Usage: node scripts/sync-from-sheet.mjs [options]

Options:
  --sheet-id <id>     Google Spreadsheet ID (default: ${DEFAULT_SPREADSHEET_ID})
  --sheet-name <name> Spreadsheet name recorded in metadata (default: "${DEFAULT_SHEET_NAME}")
  --sheet <name>      Tab name to read (default: "${DEFAULT_SHEET_TAB}")
  --input, -i <path>  Read from local CSV export or JSON payload ("-" for stdin)
  --csv-url <url>     Fetch CSV export URL directly
  --api-key <key>     Fetch via Google Sheets API v4 (or set GOOGLE_SHEETS_API_KEY)
  --output, -o <path> Output JSON path (default: data/onstandby.json)
  --synced-at <iso>   Override synced_at ISO-8601 timestamp
  --dry-run           Print normalized JSON to stdout without writing
  --verify            Validate existing output file against schema rules
  --help, -h          Show this help text`);
}

/**
 * RFC-4180 compliant CSV parser supporting quoted newlines, escaped quotes, and CRLF/LF.
 */
export function parseCsv(text) {
  const clean = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];

    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') {
        i += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    throw new Error('Malformed CSV input: unclosed double quote');
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

/**
 * Parse raw JSON or CSV text into an array of raw row objects keyed by ITEM_KEYS.
 * Ignores columns outside A:I (such as the K1:L10 Summary Scorecard in the Sheet).
 */
export function extractRawObjects(rawContent, formatHint = '') {
  const trimmed = rawContent.trim();
  if (!trimmed) {
    throw new Error('Input payload is empty');
  }

  const looksJson =
    formatHint === 'json' ||
    (formatHint !== 'csv' && (trimmed.startsWith('[') || trimmed.startsWith('{')));

  if (looksJson) {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      if (parsed.length === 0) return [];
      if (Array.isArray(parsed[0])) {
        return matrixToObjects(parsed);
      }
      return parsed;
    }
    if (Array.isArray(parsed.values)) {
      return matrixToObjects(parsed.values);
    }
    if (Array.isArray(parsed.items)) {
      return parsed.items;
    }
    throw new Error('Unsupported JSON payload shape: expected 2D array, { values }, or { items }');
  }

  return matrixToObjects(parseCsv(rawContent));
}

function matrixToObjects(matrix) {
  if (!Array.isArray(matrix) || matrix.length === 0) {
    return [];
  }

  const headerRow = matrix[0].slice(0, ITEM_KEYS.length).map((cell) => String(cell ?? '').trim().toLowerCase());
  const hasHeader = headerRow[0] === 'id' && headerRow.includes('title');
  const columnMap = new Map();

  if (hasHeader) {
    headerRow.forEach((colName, idx) => {
      if (ITEM_KEYS.includes(colName) && !columnMap.has(colName)) {
        columnMap.set(colName, idx);
      }
    });
    for (const required of ['id', 'title', 'category', 'status']) {
      if (!columnMap.has(required)) {
        throw new Error(`Sheet header is missing required column "${required}"`);
      }
    }
  } else {
    ITEM_KEYS.forEach((key, idx) => columnMap.set(key, idx));
  }

  const startIndex = hasHeader ? 1 : 0;
  const objects = [];

  for (let r = startIndex; r < matrix.length; r += 1) {
    const cells = matrix[r];
    if (!Array.isArray(cells)) continue;

    // Slice strictly through catalog columns A:I so K1:L10 scorecard cells never bleed into items.
    const catalogSlice = cells.slice(0, ITEM_KEYS.length);
    const allBlank = catalogSlice.every((cell) => String(cell ?? '').trim() === '');
    if (allBlank) continue;

    const rawObj = {};
    for (const key of ITEM_KEYS) {
      const idx = columnMap.get(key);
      rawObj[key] = idx !== undefined && idx < cells.length ? cells[idx] : '';
    }

    // If col A (id) is empty while trailing scorecard columns existed, skip if all core catalog cols are empty.
    if (
      String(rawObj.id ?? '').trim() === '' &&
      String(rawObj.title ?? '').trim() === ''
    ) {
      continue;
    }

    objects.push(rawObj);
  }

  return objects;
}

function normalizePriceAndNotes(rawPrice, rawNotes, id) {
  let notes = String(rawNotes ?? '').trim();

  if (rawPrice === null || rawPrice === undefined) {
    return { price_usd: null, notes };
  }

  if (typeof rawPrice === 'number') {
    if (!Number.isFinite(rawPrice) || rawPrice < 0) {
      throw new Error(`Invalid numeric price_usd for ${id}: ${rawPrice}`);
    }
    return { price_usd: Math.round(rawPrice * 100) / 100, notes };
  }

  const text = String(rawPrice).trim();
  if (text === '' || text === '—' || text === '-' || text.toLowerCase() === 'null' || text.toLowerCase() === 'tbd') {
    return { price_usd: null, notes };
  }

  const match = text.match(NUMERIC_PRICE_PATTERN);
  if (match) {
    const numeric = Number(text.replace(/[$,\s]/g, ''));
    if (!Number.isFinite(numeric) || numeric < 0) {
      throw new Error(`Invalid price_usd value for ${id}: "${text}"`);
    }
    return { price_usd: Math.round(numeric * 100) / 100, notes };
  }

  // Range or approximate note entered in price_usd cell: preserve in notes and keep price_usd null.
  if (!notes.includes(text)) {
    notes = notes ? `${text}; ${notes}` : text;
  }
  return { price_usd: null, notes };
}

function normalizeAddedDate(rawDate, id) {
  const text = String(rawDate ?? '').trim();
  if (!text) {
    throw new Error(`Missing added_date for ${id}`);
  }

  if (ISO_DATE_PATTERN.test(text)) {
    const parsed = new Date(`${text}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== text) {
      throw new Error(`Invalid calendar date in added_date for ${id}: "${text}"`);
    }
    return text;
  }

  // Support M/D/YYYY exports from unformatted locale sheets
  const usMatch = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (usMatch) {
    const [, mm, dd, yyyy] = usMatch;
    const iso = `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
    return normalizeAddedDate(iso, id);
  }

  throw new Error(`added_date for ${id} must be ISO YYYY-MM-DD, received "${text}"`);
}

function normalizeUrl(rawUrl, id) {
  if (rawUrl === null || rawUrl === undefined) return null;
  const text = String(rawUrl).trim();
  if (!text) return null;

  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw new Error(`Invalid URL for ${id}: "${text}"`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol for ${id}: "${parsed.protocol}"`);
  }

  return text;
}

function compareIds(a, b) {
  const numA = Number.parseInt(a.slice(3), 10);
  const numB = Number.parseInt(b.slice(3), 10);
  if (numA !== numB) return numA - numB;
  return a.localeCompare(b);
}

/**
 * Normalize, validate, deduplicate by id, and deterministically order items & keys.
 */
export function normalizeItems(rawObjects) {
  const byId = new Map();

  for (const raw of rawObjects) {
    const id = String(raw.id ?? '').trim().toLowerCase();
    if (!ID_PATTERN.test(id)) {
      throw new Error(`Invalid item id "${raw.id ?? ''}" (expected pattern ss-###)`);
    }

    const title = String(raw.title ?? '').trim();
    if (!title) {
      throw new Error(`Missing title for ${id}`);
    }

    const category = String(raw.category ?? '').trim();
    if (!category) {
      throw new Error(`Missing category for ${id}`);
    }

    const status = String(raw.status ?? '').trim().toLowerCase();
    if (!VALID_STATUSES.has(status)) {
      throw new Error(
        `Invalid status "${raw.status ?? ''}" for ${id} (expected one of: ${[...VALID_STATUSES].join(', ')})`
      );
    }

    const { price_usd, notes } = normalizePriceAndNotes(raw.price_usd, raw.notes, id);
    const specs = String(raw.specs ?? '').trim();
    const url = normalizeUrl(raw.url, id);
    const added_date = normalizeAddedDate(raw.added_date, id);

    if (byId.has(id)) {
      console.warn(`[sync-from-sheet] Duplicate id "${id}" detected; keeping latest occurrence.`);
    }

    // Construct object in strict deterministic ITEM_KEYS order.
    const normalized = {
      id,
      title,
      category,
      status,
      price_usd,
      specs,
      url,
      added_date,
      notes,
    };

    byId.set(id, normalized);
  }

  return [...byId.values()].sort((a, b) => compareIds(a.id, b.id));
}

export function validateCatalogDocument(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new Error('Catalog document must be a JSON object');
  }

  const topKeys = Object.keys(doc);
  const expectedTopKeys = ['source', 'sheet', 'synced_at', 'items'];
  if (JSON.stringify(topKeys) !== JSON.stringify(expectedTopKeys)) {
    throw new Error(
      `Top-level keys must be [${expectedTopKeys.join(', ')}] in exact order; got [${topKeys.join(', ')}]`
    );
  }

  if (typeof doc.source !== 'string' || !doc.source.trim()) {
    throw new Error('Top-level "source" must be a non-empty string');
  }
  if (typeof doc.sheet !== 'string' || !doc.sheet.trim()) {
    throw new Error('Top-level "sheet" must be a non-empty string');
  }
  if (typeof doc.synced_at !== 'string' || Number.isNaN(Date.parse(doc.synced_at))) {
    throw new Error('Top-level "synced_at" must be a valid ISO-8601 timestamp');
  }
  if (!Array.isArray(doc.items)) {
    throw new Error('Top-level "items" must be an array');
  }

  const seenIds = new Set();
  for (const item of doc.items) {
    const keys = Object.keys(item);
    if (JSON.stringify(keys) !== JSON.stringify(ITEM_KEYS)) {
      throw new Error(
        `Item ${item?.id ?? '<unknown>'} keys must match [${ITEM_KEYS.join(', ')}] in order; got [${keys.join(', ')}]`
      );
    }
    if (seenIds.has(item.id)) {
      throw new Error(`Duplicate id "${item.id}" found in catalog document`);
    }
    seenIds.add(item.id);

    if (!ID_PATTERN.test(item.id)) {
      throw new Error(`Invalid id "${item.id}"`);
    }
    if (typeof item.title !== 'string' || !item.title.trim()) {
      throw new Error(`Invalid title for ${item.id}`);
    }
    if (typeof item.category !== 'string' || !item.category.trim()) {
      throw new Error(`Invalid category for ${item.id}`);
    }
    if (!VALID_STATUSES.has(item.status)) {
      throw new Error(`Invalid status "${item.status}" for ${item.id}`);
    }
    if (item.price_usd !== null && (typeof item.price_usd !== 'number' || !Number.isFinite(item.price_usd) || item.price_usd < 0)) {
      throw new Error(`Invalid price_usd for ${item.id}: ${item.price_usd}`);
    }
    if (typeof item.specs !== 'string') {
      throw new Error(`Invalid specs for ${item.id}`);
    }
    if (item.url !== null) {
      normalizeUrl(item.url, item.id);
    }
    normalizeAddedDate(item.added_date, item.id);
    if (typeof item.notes !== 'string') {
      throw new Error(`Invalid notes for ${item.id}`);
    }
  }

  return true;
}

async function fetchRawPayload(options) {
  if (options.input) {
    const content =
      options.input === '-'
        ? readFileSync(0, 'utf8')
        : readFileSync(resolve(process.cwd(), options.input), 'utf8');
    const hint = options.input.endsWith('.csv') ? 'csv' : options.input.endsWith('.json') ? 'json' : '';
    return { content, hint };
  }

  if (options.csvUrl) {
    const res = await fetch(options.csvUrl);
    if (!res.ok) {
      throw new Error(`Failed to fetch CSV URL (${res.status} ${res.statusText})`);
    }
    return { content: await res.text(), hint: 'csv' };
  }

  if (options.apiKey) {
    const range = encodeURIComponent(`'${options.sheet}'!A1:I`);
    const endpoint = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      options.sheetId
    )}/values/${range}?key=${encodeURIComponent(options.apiKey)}&valueRenderOption=FORMATTED_VALUE`;
    const res = await fetch(endpoint);
    if (!res.ok) {
      throw new Error(`Google Sheets API error (${res.status} ${res.statusText})`);
    }
    return { content: await res.text(), hint: 'json' };
  }

  // Default in connected environment: read-only call via `gsheets` CLI scoped strictly to columns A:I.
  try {
    const stdout = execFileSync(
      'gsheets',
      ['readonly', 'read', options.sheetId, `'${options.sheet}'!A1:I500`, '--json'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    return { content: stdout, hint: 'json' };
  } catch (err) {
    const detail = err?.stderr ? String(err.stderr).trim() : err.message;
    throw new Error(
      `Unable to read Google Sheet via gsheets CLI (${detail}). Pass --input <export.csv|payload.json>, --csv-url, or --api-key.`
    );
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  if (options.verify) {
    if (!existsSync(options.output)) {
      throw new Error(`File not found: ${options.output}`);
    }
    const doc = JSON.parse(readFileSync(options.output, 'utf8'));
    validateCatalogDocument(doc);
    console.log(
      `Verified ${options.output}: ${doc.items.length} valid items from "${doc.sheet}" (synced_at: ${doc.synced_at}).`
    );
    return;
  }

  const { content, hint } = await fetchRawPayload(options);
  const rawObjects = extractRawObjects(content, hint);
  const items = normalizeItems(rawObjects);

  let syncedAt = options.syncedAt || new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  if (!options.syncedAt && existsSync(options.output)) {
    try {
      const existing = JSON.parse(readFileSync(options.output, 'utf8'));
      if (
        existing &&
        typeof existing.synced_at === 'string' &&
        JSON.stringify(existing.items) === JSON.stringify(items) &&
        existing.sheet === options.sheetName
      ) {
        syncedAt = existing.synced_at;
      }
    } catch {
      // Ignore unparseable existing file and regenerate cleanly.
    }
  }

  const document = {
    source: `https://docs.google.com/spreadsheets/d/${options.sheetId}/edit`,
    sheet: options.sheetName,
    synced_at: syncedAt,
    items,
  };

  validateCatalogDocument(document);
  const serialized = `${JSON.stringify(document, null, 2)}\n`;

  if (options.dryRun) {
    process.stdout.write(serialized);
    return;
  }

  mkdirSync(dirname(options.output), { recursive: true });
  writeFileSync(options.output, serialized, 'utf8');
  console.log(`Synced ${items.length} items from "${options.sheetName}" (${options.sheet}) -> ${options.output}`);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error(`[sync-from-sheet] Error: ${err.message}`);
    process.exitCode = 1;
  });
}
