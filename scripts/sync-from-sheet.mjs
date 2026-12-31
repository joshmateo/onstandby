#!/usr/bin/env node
/**
 * Sync pipeline: Google Sheet "OnStandby" (tab: "Desk & Tech") -> data/onstandby.json
 *
 * Node >= 20, zero external dependencies.
 * Read-only against Google Sheets: NEVER mutates cells or touches scorecard formulas in K1:L10.
 * Automatically resolves isolated studio product imagery (`image_url` — preferring transparent
 * cutouts and clean studio packshots over lifestyle scenes or OG banners), manufacturer (`brand`),
 * and `source_domain` directly from each item's official `url`.
 *
 * Usage:
 *   node scripts/sync-from-sheet.mjs                         # Sync via authenticated `gsheets` CLI
 *   node scripts/sync-from-sheet.mjs --refresh-images        # Force re-fetching imagery from all source URLs
 *   node scripts/sync-from-sheet.mjs --input export.csv      # Sync from exported CSV or API JSON file
 *   node scripts/sync-from-sheet.mjs --verify                # Validate data/onstandby.json schema
 */

import { execFileSync } from 'node:child_process';
import { createSign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import {
  computeImageFocus,
  measureRemoteImages,
  validateImageFocusObject,
} from './calibrate-focus.mjs';
import {
  extractImageUrlAndFrame,
  normalizeImageFrame,
  validateImageFrameObject,
} from '../compiler/image-frame.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');

export const DEFAULT_SPREADSHEET_ID = '1t2l7Mqh0K1_n7I8NUGBjDOMEdRxqaU-yhhfmQlniF9o';
export const DEFAULT_SHEET_NAME = 'OnStandby';
export const DEFAULT_SHEET_TAB = 'Desk & Tech';
export const DEFAULT_OUTPUT_PATH = resolve(REPO_ROOT, 'data/onstandby.json');

// Canonical columns A:I in the Google Sheet
export const SHEET_COLUMNS = Object.freeze([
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

// Deterministic output keys for every item in data/onstandby.json
// Optional `is_packshot` (boolean) and `image_backdrop` ("cool-white" | "light-grey" | "mid-grey")
// appear immediately after `image_url` in that order when set.
export const ITEM_KEYS = Object.freeze([
  'id',
  'title',
  'brand',
  'category',
  'status',
  'price_usd',
  'specs',
  'url',
  'image_url',
  'source_domain',
  'added_date',
  'notes',
]);

export const VALID_IMAGE_BACKDROPS = new Set(['white', 'cool-white', 'light-grey', 'mid-grey']);

export const VALID_STATUSES = new Set(['open', 'owned', 'archived']);
const ID_PATTERN = /^os-\d{3,}$/;
const LEGACY_ID_PATTERN = /^ss-(\d{3,})$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const NUMERIC_PRICE_PATTERN = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*$/;
const TRACKING_URL_PARAMS = ['utm_', 'fbclid', 'gclid', 'mc_cid', 'mc_eid', 'ref', 'ref_', 'variant', 'srsltid'];
const QUANTITY_TITLE_PAREN_RE =
  /\s*\((?:(?:1\s+(?:pair|unit|cable|set))|(?:\d+\s*(?:x|pack|pcs|speakers|stands|cables|units))|(?:x\s*\d+)|(?:pair|set\s+of\s+\d+|qty\s*\d+))[^)]*\)/gi;

const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const KNOWN_BRAND_RULES = [
  { test: /^work louder\b/i, brand: 'Work Louder' },
  { test: /^woodupp\b/i, brand: 'WoodUpp' },
  { test: /^o-ii studio\b/i, brand: 'o-ii studio' },
  { test: /^kuxiu\b/i, brand: 'KUXIU' },
  { test: /^kef\b/i, brand: 'KEF' },
  { test: /^gearit\b/i, brand: 'GEARit' },
  { test: /^dh labs silver sonic\b|^dh labs\b/i, brand: 'DH Labs Silver Sonic' },
  { test: /^teenage engineering\b/i, brand: 'Teenage Engineering' },
  { test: /^audiolab\b/i, brand: 'Audiolab' },
  { test: /^benq\b/i, brand: 'BenQ' },
  { test: /^apple\b/i, brand: 'Apple' },
  { test: /^electronic materials office\b/i, brand: 'Electronic Materials Office' },
  { test: /^bright tangerine\b/i, brand: 'Bright Tangerine' },
  { test: /^camvate\b/i, brand: 'CAMVATE' },
  { test: /^svs\b/i, brand: 'SVS' },
  { test: /^mechcables\b/i, brand: 'Mechcables' },
  { test: /^cambridge audio\b/i, brand: 'Cambridge Audio' },
  { test: /^ergotron\b/i, brand: 'Ergotron' },
  { test: /^herman miller\b/i, brand: 'Herman Miller' },
  { test: /^victrola\b/i, brand: 'Victrola' },
  { test: /^mogami\b/i, brand: 'Mogami' },
  { test: /^symbol audio\b/i, brand: 'Symbol Audio' },
  { test: /^oakywood\b/i, brand: 'Oakywood' },
  { test: /^caldigit\b/i, brand: 'CalDigit' },
  { test: /^audeze\b/i, brand: 'Audeze' },
];

const DOMAIN_BRAND_MAP = new Map([
  ['worklouder.cc', 'Work Louder'],
  ['woodupp.com', 'WoodUpp'],
  ['mechcables.com', 'Mechcables'],
  ['dogemods.com', 'DogeMods'],
  ['o-ii.studio', 'o-ii studio'],
  ['kuxiu.co', 'KUXIU'],
  ['kuxiu.com', 'KUXIU'],
  ['us.kef.com', 'KEF'],
  ['kef.com', 'KEF'],
  ['gearit.com', 'GEARit'],
  ['silversonic.com', 'DH Labs Silver Sonic'],
  ['svsound.com', 'SVS'],
  ['teenage.engineering', 'Teenage Engineering'],
  ['audiolab.co.uk', 'Audiolab'],
  ['benq.com', 'BenQ'],
  ['apple.com', 'Apple'],
  ['electronicmaterialsoffice.com', 'Electronic Materials Office'],
  ['brighttangerine.com', 'Bright Tangerine'],
  ['camvate.com', 'CAMVATE'],
  ['cambridgeaudio.com', 'Cambridge Audio'],
  ['ergotron.com', 'Ergotron'],
  ['hermanmiller.com', 'Herman Miller'],
  ['victrola.com', 'Victrola'],
  ['mogamicable.com', 'Mogami'],
  ['symbolaudio.com', 'Symbol Audio'],
  ['oakywood.shop', 'Oakywood'],
  ['oakywood.com', 'Oakywood'],
  ['caldigit.com', 'CalDigit'],
  ['audeze.com', 'Audeze'],
]);

const NON_PRODUCT_ASSET_RE =
  /(?:favicon|apple-touch-icon|\/cursors?\/|\/elementor\/thumbs\/|echo\.png|fc-free-badge|designaward|award|chevron|close\.svg|\.svg(?:\?|$)|sticker-\d|wrk_?mat|wrk_cable|accessories-thumb|accessories-(?:mat|case|cap|booster)|m-dial-pack|desk-mat|rigid-case|typical-contents|in-the-box|native-app-|reschart|port-diagram|_icon\.|(?:^|[-_/])[^/?#]*logo[^/?#]*\.(?:png|jpe?g|webp|gif)|\/u_file\/[^/]+\/[^/]+\/\d+\/(?:\d+\/)?photo\/|(?:[-_./]views|lineup|line-up|all[-_]?colou?rs|family|comparison|exploded|diagram|bundle)(?:[-_./?]|$))/i;

const LIFESTYLE_OR_BANNER_RE =
  /(?:lifestyle|in[_-]?context|in[_-]?situ|insitu|environmental|open-graph|og-card|og[_-]image|[_-]og\.(?:jpe?g|png|webp)|\/images\/meta\/|film-poster|framerusercontent\.com\/assets\/|framerusercontent\.com\/images\/|unselect-gallery|stakes|monitor-lighting|comprehensive-lighting)/i;

const PACKSHOT_BOOST_RE =
  /(?:fmt=png-alpha|_product__|product_accessory_front|standalone|checkout-modal-[a-z0-9-]+-us-layout|checkout-modal-|3_4_view|agentbundle|knob_-_ansi|cm2-pro-1)/i;

function parseArgs(argv) {
  const options = {
    sheetId: process.env.ONSTANDBY_SHEET_ID || DEFAULT_SPREADSHEET_ID,
    sheetName: process.env.ONSTANDBY_SHEET_NAME || DEFAULT_SHEET_NAME,
    sheet: process.env.ONSTANDBY_SHEET_TAB || DEFAULT_SHEET_TAB,
    input: null,
    serviceAccountJson: process.env.GOOGLE_SERVICE_ACCOUNT_JSON || null,
    csvUrl: process.env.ONSTANDBY_CSV_URL || null,
    apiKey: process.env.GOOGLE_SHEETS_API_KEY || null,
    output: DEFAULT_OUTPUT_PATH,
    syncedAt: null,
    refreshImages: false,
    fetchImages: true,
    ifChanged: false,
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
      case '--service-account-json':
        options.serviceAccountJson = next();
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
      case '--refresh-images':
        options.refreshImages = true;
        break;
      case '--no-fetch-images':
        options.fetchImages = false;
        break;
      case '--if-changed':
        options.ifChanged = true;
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
  --sheet-id <id>             Google Spreadsheet ID (default: ${DEFAULT_SPREADSHEET_ID})
  --sheet-name <name>         Spreadsheet name recorded in metadata (default: "${DEFAULT_SHEET_NAME}")
  --sheet <name>              Tab name to read (default: "${DEFAULT_SHEET_TAB}")
  --input, -i <path>          Read from local CSV export or JSON payload ("-" for stdin)
  --service-account-json <j>  Fetch via GCP service account JSON (or set GOOGLE_SERVICE_ACCOUNT_JSON)
  --csv-url <url>             Fetch published CSV export URL (or set ONSTANDBY_CSV_URL)
  --api-key <key>             Fetch via Google Sheets API v4 (or set GOOGLE_SHEETS_API_KEY)
  --output, -o <path>         Output JSON path (default: data/onstandby.json)
  --refresh-images            Re-fetch product imagery for all items even if cached
  --no-fetch-images           Skip remote HTTP scraping for missing product images
  --if-changed                Skip writing output file when catalog items are unchanged
  --synced-at <iso>           Override synced_at ISO-8601 timestamp
  --dry-run                   Print normalized JSON to stdout without writing
  --verify                    Validate existing output file against schema rules
  --help, -h                  Show this help text`);
}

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

export function assertNotHtmlSignInPayload(rawContent, sourceLabel = 'Sheet payload', finalUrl = '') {
  const urlText = String(finalUrl || '');
  const trimmed = String(rawContent ?? '').trimStart();
  const isLoginRedirect = /accounts\.google\.com|\/ServiceLogin\b|\/v3\/signin\b/i.test(urlText);
  const isHtmlBody = /^(?:<!doctype\s+html\b|<html\b|<head\b)/i.test(trimmed);
  if (isLoginRedirect || isHtmlBody) {
    throw new Error(
      `${sourceLabel} returned an HTML sign-in page instead of Sheet data. Publish the 'Desk & Tech' tab to web as CSV (ONSTANDBY_CSV_URL) or configure GOOGLE_SERVICE_ACCOUNT_JSON.`
    );
  }
}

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

  assertNotHtmlSignInPayload(rawContent, 'CSV input');
  return matrixToObjects(parseCsv(rawContent));
}

const OPTIONAL_SHEET_COLUMNS = Object.freeze(['brand', 'image_url', 'is_packshot', 'image_backdrop', 'image_frame']);
const ALL_KNOWN_SHEET_COLUMNS = Object.freeze([...SHEET_COLUMNS, ...OPTIONAL_SHEET_COLUMNS]);

function matrixToObjects(matrix) {
  if (!Array.isArray(matrix) || matrix.length === 0) {
    return [];
  }

  const fullHeaderRow = matrix[0].map((cell) => String(cell ?? '').trim().toLowerCase());
  const catalogHeaderRow = fullHeaderRow.slice(0, SHEET_COLUMNS.length);
  const hasHeader = catalogHeaderRow[0] === 'id' && catalogHeaderRow.includes('title');
  const columnMap = new Map();

  if (hasHeader) {
    fullHeaderRow.forEach((colName, idx) => {
      // Never map columns K:L (indices 10..11) from full-tab Sheet exports to protect K1:L10 scorecard.
      // Column J (index 9) is allowed for optional `image_url` (+ `#os-*` art-direction fragments).
      if (idx >= 10 && idx <= 11) return;
      if (ALL_KNOWN_SHEET_COLUMNS.includes(colName) && !columnMap.has(colName)) {
        columnMap.set(colName, idx);
      }
    });
    // Support unlabelled Column J (`J1` blank) when data rows place an `https://...` image_url in Column J.
    if (!columnMap.has('image_url') && fullHeaderRow.length > 9 && fullHeaderRow[9] === '') {
      const hasColJUrl = matrix.slice(1).some((row) => Array.isArray(row) && /^https:\/\//i.test(String(row[9] ?? '').trim()));
      if (hasColJUrl) {
        columnMap.set('image_url', 9);
      }
    }
    for (const required of ['id', 'title', 'category', 'status']) {
      if (!columnMap.has(required)) {
        throw new Error(`Sheet header is missing required column "${required}"`);
      }
    }
  } else {
    SHEET_COLUMNS.forEach((key, idx) => columnMap.set(key, idx));
    if (matrix.some((row) => Array.isArray(row) && /^https:\/\//i.test(String(row[9] ?? '').trim()))) {
      columnMap.set('image_url', 9);
    }
  }

  const startIndex = hasHeader ? 1 : 0;
  const objects = [];

  for (let r = startIndex; r < matrix.length; r += 1) {
    const cells = matrix[r];
    if (!Array.isArray(cells)) continue;

    const catalogSlice = cells.slice(0, SHEET_COLUMNS.length);
    const allBlank = catalogSlice.every((cell) => String(cell ?? '').trim() === '');
    if (allBlank) continue;

    const rawObj = {};
    for (const key of ALL_KNOWN_SHEET_COLUMNS) {
      const idx = columnMap.get(key);
      if (idx !== undefined) {
        rawObj[key] = idx < cells.length ? cells[idx] : '';
      } else if (SHEET_COLUMNS.includes(key)) {
        rawObj[key] = '';
      }
    }

    if (String(rawObj.id ?? '').trim() === '' && String(rawObj.title ?? '').trim() === '') {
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
  if (
    text === '' ||
    text === '—' ||
    text === '-' ||
    text.toLowerCase() === 'null' ||
    text.toLowerCase() === 'tbd'
  ) {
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

  const usMatch = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (usMatch) {
    const [, mm, dd, yyyy] = usMatch;
    const iso = `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
    return normalizeAddedDate(iso, id);
  }

  throw new Error(`added_date for ${id} must be ISO YYYY-MM-DD, received "${text}"`);
}

function cleanEditorialText(raw, emDashReplacement = ', ') {
  return String(raw ?? '')
    .replace(/\s*\u2014\s*/g, emDashReplacement)
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function normalizeIngestTitle(rawTitle) {
  let title = cleanEditorialText(rawTitle, ' · ');
  title = title.replace(QUANTITY_TITLE_PAREN_RE, '').replace(/\s{2,}/g, ' ').trim();
  return title;
}

function normalizeIngestSpecs(rawSpecs) {
  let specs = cleanEditorialText(rawSpecs, ', ');
  if (!specs) return '';
  let parts = specs.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length < 3) {
    // Split dense 2-clause compound technical descriptions cleanly at " with " or "battery-powered "
    specs = specs
      .replace(/\bbattery-powered\s+(?=super-cardioid|large-diaphragm|condenser)/i, 'battery-powered, ')
      .replace(/\s+with\s+(?=[a-z0-9-]+(?:\s+[a-z0-9-]+){1,5},)/i, ', ');
    parts = specs.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return parts.join(', ');
}

function normalizeUrl(rawUrl, id, fieldName = 'url') {
  if (rawUrl === null || rawUrl === undefined) return null;
  const text = String(rawUrl).trim();
  if (!text) return null;

  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw new Error(`Invalid ${fieldName} for ${id}: "${text}"`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported ${fieldName} protocol for ${id}: "${parsed.protocol}"`);
  }

  if (fieldName === 'url') {
    if (parsed.protocol === 'http:') {
      parsed.protocol = 'https:';
    }
    for (const key of [...parsed.searchParams.keys()]) {
      const lower = key.toLowerCase();
      if (TRACKING_URL_PARAMS.some((p) => lower === p || lower.startsWith(p))) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.pathname = parsed.pathname.replace(/^\/collections\/[^/]+\/products\//i, '/products/');
    if (/\/buy\.html$/i.test(parsed.pathname)) {
      parsed.pathname = parsed.pathname.replace(/\/buy\.html$/i, '.html');
    } else if (
      parsed.hostname.toLowerCase().endsWith('apple.com') &&
      /^\/shop\/buy-[^/]+\/([^/]+)(?:\/.*)?$/i.test(parsed.pathname)
    ) {
      const match = parsed.pathname.match(/^\/shop\/buy-[^/]+\/([^/]+)(?:\/.*)?$/i);
      if (match && match[1]) parsed.pathname = `/${match[1]}/`;
    }
    return parsed.toString();
  }

  return text;
}

function normalizeImageUrl(rawUrl, id) {
  if (rawUrl === null || rawUrl === undefined) return null;
  const text = String(rawUrl).trim();
  if (!text) return null;

  // Self-hosted / relative image paths and insecure http:// URLs are prohibited.
  const validated = normalizeUrl(text, id, 'image_url');
  if (!validated.toLowerCase().startsWith('https://')) {
    throw new Error(`image_url for ${id} must use https://, received "${validated}"`);
  }
  return validated;
}

function normalizeOptionalPackshot(rawValue, id) {
  if (rawValue === undefined || rawValue === null) return undefined;
  if (typeof rawValue === 'boolean') return rawValue;
  const text = String(rawValue).trim().toLowerCase();
  if (!text) return undefined;
  if (text === 'true' || text === '1' || text === 'yes') return true;
  if (text === 'false' || text === '0' || text === 'no') return false;
  throw new Error(`Invalid is_packshot value for ${id}: "${rawValue}" (expected boolean)`);
}

function normalizeOptionalBackdrop(rawValue, id) {
  if (rawValue === undefined || rawValue === null) return undefined;
  const text = String(rawValue).trim().toLowerCase();
  if (!text) return undefined;
  if (!VALID_IMAGE_BACKDROPS.has(text)) {
    throw new Error(
      `Invalid image_backdrop "${rawValue}" for ${id} (expected one of: ${[...VALID_IMAGE_BACKDROPS].join(', ')})`
    );
  }
  return text;
}

function buildCanonicalItem(fields) {
  const item = {
    id: fields.id,
    title: fields.title,
    brand: fields.brand,
    category: fields.category,
    status: fields.status,
    price_usd: fields.price_usd,
    specs: fields.specs,
    url: fields.url,
    image_url: fields.image_url,
  };
  if (typeof fields.is_packshot === 'boolean') {
    item.is_packshot = fields.is_packshot;
  }
  if (typeof fields.image_backdrop === 'string' && fields.image_backdrop) {
    item.image_backdrop = fields.image_backdrop;
  }
  if (fields.image_frame && typeof fields.image_frame === 'object' && !Array.isArray(fields.image_frame)) {
    const normalizedFrame = normalizeImageFrame(fields.image_frame, { id: fields.id });
    if (normalizedFrame) item.image_frame = normalizedFrame;
  }
  if (fields.image_focus && typeof fields.image_focus === 'object' && !Array.isArray(fields.image_focus)) {
    item.image_focus = fields.image_focus;
  }
  if (fields.image_locked === true) {
    item.image_locked = true;
  }
  item.source_domain = fields.source_domain;
  item.added_date = fields.added_date;
  item.notes = fields.notes;
  return item;
}

export function extractSourceDomain(url) {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return null;
  }
}

export function isMultiBrandComparisonRow({ specs = '', notes = '' } = {}) {
  const s = String(specs || '').trim();
  const n = String(notes || '').trim();
  if (/^comparing\b/i.test(n) || /\be\.g\.,?\s+/i.test(s) || /\be\.g\.,?\s+/i.test(n)) {
    return true;
  }
  if (/^[A-Z][\w.-]+(?:\s+[A-Z][\w.-]+)?\s*\/\s*[A-Z][\w.-]+(?:\s+[A-Z][\w.-]+)?\s*\/\s*[A-Z][\w.-]+/.test(s)) {
    return true;
  }
  return false;
}

export function isSameProductUrl(cachedUrl, nextUrl) {
  if (!cachedUrl || !nextUrl) return false;
  if (cachedUrl === nextUrl) return true;
  try {
    const a = new URL(cachedUrl);
    const b = new URL(nextUrl);
    const hostA = a.hostname.replace(/^www\./i, '').toLowerCase();
    const hostB = b.hostname.replace(/^www\./i, '').toLowerCase();
    if (hostA !== hostB) return false;
    const normPath = (p) =>
      p
        .toLowerCase()
        .replace(/\/buy\.html$/i, '.html')
        .replace(/^\/store\//, '/products/')
        .replace(/\/+$/, '');
    return normPath(a.pathname) === normPath(b.pathname);
  } catch {
    return false;
  }
}

export function inferBrand({ title, specs, notes, url, explicitBrand, vendorHint }) {
  if (typeof explicitBrand === 'string' && explicitBrand.trim()) {
    return explicitBrand.trim();
  }

  for (const rule of KNOWN_BRAND_RULES) {
    if (rule.test.test(title)) {
      return rule.brand;
    }
  }

  const domain = extractSourceDomain(url);
  if (domain && DOMAIN_BRAND_MAP.has(domain)) {
    return DOMAIN_BRAND_MAP.get(domain);
  }

  if (typeof vendorHint === 'string' && vendorHint.trim()) {
    return vendorHint.trim();
  }

  if (isMultiBrandComparisonRow({ specs, notes })) {
    return 'Various makers';
  }

  if (specs) {
    for (const rule of KNOWN_BRAND_RULES) {
      if (rule.test.test(specs)) {
        return rule.brand;
      }
    }
  }

  if (domain) {
    const base = domain.split('.')[0];
    return base.charAt(0).toUpperCase() + base.slice(1);
  }

  return 'Unattributed';
}

function optimizeCdnDimensions(href, targetWidth = 1000) {
  try {
    const u = new URL(href);
    if (u.hostname.endsWith('cdn-apple.com') && Number(u.searchParams.get('wid')) > 1400) {
      const wid = Number(u.searchParams.get('wid'));
      const hei = Number(u.searchParams.get('hei'));
      if (wid && hei) {
        const nextWid = 1200;
        const nextHei = Math.round((hei / wid) * nextWid);
        u.searchParams.set('wid', String(nextWid));
        u.searchParams.set('hei', String(nextHei));
      }
    }
    if (u.pathname.includes('/cdn/shop/') && !u.searchParams.has('width')) {
      u.searchParams.set('width', String(targetWidth));
    }
    return u.href;
  } catch {
    return href;
  }
}

function rewriteShopifyCdnToStorefront(imageUrl, pageUrl, shopifyOriginOverride = null) {
  try {
    const imgParsed = new URL(imageUrl, pageUrl);
    if (imgParsed.protocol === 'http:') imgParsed.protocol = 'https:';

    const storefrontOrigin = shopifyOriginOverride || new URL(pageUrl).origin;
    const shopifyMatch = imgParsed.pathname.match(
      /^\/s\/files\/(?:\d+\/)+(files|products)\/(.+)$/i
    );
    if (imgParsed.hostname === 'cdn.shopify.com' && shopifyMatch) {
      const [, folder, rest] = shopifyMatch;
      return optimizeCdnDimensions(`${storefrontOrigin}/cdn/shop/${folder}/${rest}${imgParsed.search}`);
    }
    return optimizeCdnDimensions(imgParsed.href);
  } catch {
    return null;
  }
}

function toHttpsUrl(rawCandidate, baseUrl) {
  if (!rawCandidate) return null;
  const decoded = String(rawCandidate)
    .replace(/&amp;/g, '&')
    .replace(/&#38;/g, '&')
    .trim();
  if (!decoded) return null;
  try {
    const resolved = new URL(decoded, baseUrl);
    if (resolved.protocol === 'http:') resolved.protocol = 'https:';
    if (resolved.protocol !== 'https:') return null;
    return optimizeCdnDimensions(resolved.href);
  } catch {
    return null;
  }
}

function inspectPngTopScanline(buf) {
  try {
    if (buf.length < 33 || buf[0] !== 0x89 || buf[1] !== 0x50) return null;
    const width = buf.readUInt32BE(16);
    const bitDepth = buf[24];
    const colorType = buf[25];
    if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) return null;
    const bpp = colorType === 6 ? 4 : 3;

    const idats = [];
    let off = 8;
    while (off + 8 <= buf.length) {
      const len = buf.readUInt32BE(off);
      const type = buf.toString('ascii', off + 4, off + 8);
      if (type === 'IDAT') idats.push(buf.subarray(off + 8, off + 8 + len));
      if (type === 'IEND') break;
      off += 12 + len;
    }
    if (idats.length === 0) return null;

    const inflated = inflateSync(Buffer.concat(idats));
    if (inflated.length < 1 + width * bpp) return null;

    const filter = inflated[0];
    const row = Buffer.alloc(width * bpp);
    for (let i = 0; i < width * bpp; i += 1) {
      const x = inflated[1 + i];
      const a = i >= bpp ? row[i - bpp] : 0;
      row[i] =
        filter === 0
          ? x
          : filter === 1
            ? (x + a) & 0xff
            : filter === 2
              ? x
              : filter === 3
                ? (x + (a >> 1)) & 0xff
                : (x + a) & 0xff;
    }

    const left = [row[0], row[1], row[2], bpp === 4 ? row[3] : 255];
    const rOff = (width - 1) * bpp;
    const right = [row[rOff], row[rOff + 1], row[rOff + 2], bpp === 4 ? row[rOff + 3] : 255];
    const transparentCorners = left[3] < 16 && right[3] < 16;
    const colorDiff =
      Math.abs(left[0] - right[0]) + Math.abs(left[1] - right[1]) + Math.abs(left[2] - right[2]);
    return {
      transparentCorners,
      uniformBackdrop: transparentCorners || colorDiff <= 14,
    };
  } catch {
    return null;
  }
}

async function probeImageCandidate(candidateUrl, inspectPixels = false) {
  if (!candidateUrl) return { ok: false, transparentCorners: false, uniformBackdrop: false };
  const probeUrl = (() => {
    if (!inspectPixels) return candidateUrl;
    try {
      const u = new URL(candidateUrl);
      if (u.pathname.includes('/cdn/shop/')) {
        u.searchParams.set('width', '300');
        return u.href;
      }
    } catch {
      // Keep original URL
    }
    return candidateUrl;
  })();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9500);
  try {
    const wantsPngProbe = inspectPixels && /\.png(?:\?|$)/i.test(probeUrl);
    const res = await fetch(probeUrl, {
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: wantsPngProbe
          ? 'image/png,image/*;q=0.8'
          : 'image/webp,image/png,image/jpeg,image/*,*/*;q=0.8',
      },
      signal: controller.signal,
    });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const ok = res.ok && contentType.startsWith('image/');
    if (!ok) {
      controller.abort();
      return { ok: false, transparentCorners: false, uniformBackdrop: false };
    }

    if (inspectPixels && contentType.includes('png')) {
      const buf = Buffer.from(await res.arrayBuffer());
      const pngInfo = inspectPngTopScanline(buf);
      if (pngInfo) {
        return { ok: true, ...pngInfo };
      }
    } else {
      controller.abort();
    }

    return { ok: true, transparentCorners: false, uniformBackdrop: false };
  } catch {
    return { ok: false, transparentCorners: false, uniformBackdrop: false };
  } finally {
    clearTimeout(timer);
  }
}

function scoreImageCandidate(url, { isVariantMatch = false, isPrimaryProduct = false, position = 0, pageUrl = '' } = {}) {
  if (!url || NON_PRODUCT_ASSET_RE.test(url)) return -999;

  let score = 50 - Math.min(position * 3, 24);

  if (isVariantMatch) score += 60;
  if (isPrimaryProduct) score += 18;
  if (PACKSHOT_BOOST_RE.test(url)) score += 45;
  if (/\.png(?:\?|$)|fmt=png-alpha/i.test(url)) score += 12;

  try {
    const slug = new URL(pageUrl).pathname.split('/').filter(Boolean).pop() || '';
    const tokens = slug.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 4);
    const lowerUrl = url.toLowerCase();
    for (const tok of tokens) {
      if (lowerUrl.includes(tok)) score += 14;
    }
  } catch {
    // Ignore slug token bonus
  }

  if (LIFESTYLE_OR_BANNER_RE.test(url)) {
    score -= 65;
  }

  return score;
}

function extractCandidatesFromHtml(html, pageUrl) {
  const candidates = [];
  let vendorHint = null;

  const myshopifyMatch = html.match(/([a-z0-9-]+\.myshopify\.com)/i);
  const shopifyOriginOverride = myshopifyMatch ? `https://${myshopifyMatch[1].toLowerCase()}` : null;

  const pushCandidate = (raw, meta = {}) => {
    if (!raw || /\$\{/.test(raw)) return;
    const direct = toHttpsUrl(raw, pageUrl);
    const rewritten = rewriteShopifyCdnToStorefront(raw, pageUrl, shopifyOriginOverride);
    if (rewritten && rewritten !== direct) {
      candidates.push({ url: rewritten, ...meta });
    }
    if (direct && !direct.includes('cdn.shopify.com/')) {
      candidates.push({ url: direct, ...meta });
    }
  };

  const ldMatches = html.matchAll(
    /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  );
  for (const match of ldMatches) {
    try {
      const payload = JSON.parse(match[1].trim());
      const queue = Array.isArray(payload) ? [...payload] : [payload];
      while (queue.length > 0) {
        const node = queue.shift();
        if (!node || typeof node !== 'object') continue;
        if (Array.isArray(node['@graph'])) queue.push(...node['@graph']);
        const type = Array.isArray(node['@type']) ? node['@type'].join(',') : String(node['@type'] || '');
        if (/Product/i.test(type)) {
          if (!vendorHint && node.brand) {
            vendorHint = typeof node.brand === 'string' ? node.brand : node.brand?.name || null;
          }
          const imgs = Array.isArray(node.image) ? node.image : [node.image];
          imgs.forEach((entry, idx) => {
            const raw = typeof entry === 'string' ? entry : entry?.url || entry?.contentUrl;
            pushCandidate(raw, { isPrimaryProduct: idx === 0, position: idx });
          });
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }

  const attrMatches = [
    ...html.matchAll(/(?:src|href|content)=["']([^"']+)["']/gi),
    ...html.matchAll(/(https:\/\/cdn\.shopify\.com\/s\/files\/[^\s"'<>()\\]+)/gi),
  ];
  let assetPos = 0;
  for (const m of attrMatches) {
    const raw = m[1];
    if (!raw) continue;
    if (
      !/\.(?:png|webp|jpg|jpeg)(?:\?|$)|is\/image\/benqco\/|storeimages\.cdn-apple\.com\/.*\/is\//i.test(
        raw
      )
    ) {
      continue;
    }
    if (NON_PRODUCT_ASSET_RE.test(raw)) continue;
    pushCandidate(raw, { position: assetPos });
    assetPos += 1;
  }

  const metaPatterns = [
    /<meta[^>]+property=["']og:image:secure_url["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image:secure_url["']/i,
    /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i,
    /<meta[^>]+name=["']twitter:image(?::src)?["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image(?::src)?["']/i,
  ];

  for (const pattern of metaPatterns) {
    const match = html.match(pattern);
    if (match && match[1]) {
      pushCandidate(match[1], { position: 6 });
    }
  }

  return { candidates, vendorHint, shopifyOriginOverride };
}

export async function fetchProductSourceMedia(pageUrl, { title = '' } = {}) {
  if (!pageUrl) return { image_url: null, vendorHint: null };

  const rawCandidates = [];
  let vendorHint = null;
  const parsedUrl = new URL(pageUrl);
  const variantId = parsedUrl.searchParams.get('variant');
  let isShopifyProductJson = false;

  const productPathMatch = parsedUrl.pathname.match(/^(.*\/products\/[^/?#]+)\/?$/i);
  if (productPathMatch) {
    try {
      const jsonEndpoint = `${parsedUrl.origin}${productPathMatch[1]}.json`;
      const res = await fetch(jsonEndpoint, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok && (res.headers.get('content-type') || '').includes('json')) {
        const data = await res.json();
        const product = data?.product;
        if (product) {
          isShopifyProductJson = true;
          if (product.vendor) vendorHint = String(product.vendor).trim();
          const images = Array.isArray(product.images) ? product.images : [];
          const variants = Array.isArray(product.variants) ? product.variants : [];
          const numericVariant = variantId ? Number(variantId) : null;
          const parenMatch = String(title || '').match(/\(([^)]+)\)/);
          const finishHint = parenMatch ? parenMatch[1].trim().toLowerCase() : '';
          const finishImageIds = new Set();
          if (finishHint) {
            for (const v of variants) {
              if (v?.image_id && String(v?.title || '').toLowerCase().includes(finishHint)) {
                finishImageIds.add(Number(v.image_id));
              }
            }
          }

          images.forEach((img, idx) => {
            if (!img?.src) return;
            const altLower = String(img.alt || '').toLowerCase();
            const matchesFinish =
              Boolean(finishHint) &&
              (altLower.includes(finishHint) || (img.id && finishImageIds.has(Number(img.id))));
            const matchesVariant =
              (numericVariant !== null &&
                Array.isArray(img.variant_ids) &&
                img.variant_ids.includes(numericVariant)) ||
              matchesFinish;
            if (!matchesVariant && idx >= 12) return;
            const rewritten = rewriteShopifyCdnToStorefront(img.src, pageUrl);
            if (rewritten) {
              rawCandidates.push({
                url: rewritten,
                isVariantMatch: matchesVariant,
                isPrimaryProduct:
                  numericVariant !== null || finishImageIds.size > 0 || matchesFinish
                    ? matchesVariant
                    : idx === 0,
                position: matchesVariant ? Math.min(idx, 2) : idx,
              });
            }
          });
        }
      }
    } catch {
      // Fall through to HTML metadata parsing
    }
  }

  const collectionPathMatch = !isShopifyProductJson
    ? parsedUrl.pathname.match(/^(.*\/collections\/[^/?#]+)\/?$/i)
    : null;
  if (collectionPathMatch) {
    try {
      const jsonEndpoint = `${parsedUrl.origin}${collectionPathMatch[1]}/products.json?limit=50`;
      const res = await fetch(jsonEndpoint, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok && (res.headers.get('content-type') || '').includes('json')) {
        const data = await res.json();
        const products = Array.isArray(data?.products) ? data.products : [];
        const parenMatch = String(title || '').match(/\(([^)]+)\)/);
        const variantPhrase = parenMatch ? parenMatch[1].trim().toLowerCase() : '';
        const matching = variantPhrase
          ? products.filter((p) => String(p?.title || '').toLowerCase().includes(variantPhrase))
          : products;
        const chosen = matching[0] || products[0];
        if (chosen) {
          isShopifyProductJson = true;
          if (chosen.vendor) vendorHint = String(chosen.vendor).trim();
          const images = Array.isArray(chosen.images) ? chosen.images : [];
          images.slice(0, 4).forEach((img, idx) => {
            if (!img?.src) return;
            const rewritten = rewriteShopifyCdnToStorefront(img.src, pageUrl);
            if (rewritten) {
              rawCandidates.push({
                url: rewritten,
                isVariantMatch: Boolean(variantPhrase),
                isPrimaryProduct: idx === 0,
                position: idx,
              });
            }
          });
        }
      }
    } catch {
      // Fall through to HTML metadata parsing
    }
  }

  if (!isShopifyProductJson) {
    try {
      const res = await fetch(pageUrl, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
        signal: AbortSignal.timeout(12000),
      });
      if (res.ok) {
        const html = await res.text();
        const extracted = extractCandidatesFromHtml(html, pageUrl);
        if (!vendorHint && extracted.vendorHint) {
          vendorHint = extracted.vendorHint;
        }
        rawCandidates.push(...extracted.candidates);

        if (extracted.shopifyOriginOverride) {
          const slug = parsedUrl.pathname.split('/').filter(Boolean).pop();
          if (slug) {
            try {
              const sRes = await fetch(`${extracted.shopifyOriginOverride}/products/${slug}.json`, {
                headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
                signal: AbortSignal.timeout(6000),
              });
              if (sRes.ok && (sRes.headers.get('content-type') || '').includes('json')) {
                const sJson = await sRes.json();
                const sImgs = Array.isArray(sJson?.product?.images) ? sJson.product.images : [];
                sImgs.slice(0, 4).forEach((img, idx) => {
                  const rewritten = rewriteShopifyCdnToStorefront(
                    img.src,
                    pageUrl,
                    extracted.shopifyOriginOverride
                  );
                  if (rewritten) {
                    rawCandidates.unshift({
                      url: rewritten,
                      isVariantMatch: idx === 0,
                      isPrimaryProduct: idx === 0,
                      position: idx,
                    });
                  }
                });
              }
            } catch {
              // Ignore optional hybrid Shopify lookup
            }
          }
        }
      }
    } catch (err) {
      console.warn(`[sync-from-sheet] Warning: failed to fetch HTML from ${pageUrl} (${err.message})`);
    }
  }

  const bestByUrl = new Map();
  for (const entry of rawCandidates) {
    if (!entry?.url) continue;
    const score = scoreImageCandidate(entry.url, { ...entry, pageUrl });
    if (score < -200) continue;
    const prev = bestByUrl.get(entry.url);
    if (!prev || score > prev.score) {
      bestByUrl.set(entry.url, { url: entry.url, score });
    }
  }

  const ranked = [...bestByUrl.values()].sort((a, b) => b.score - a.score).slice(0, 5);
  if (ranked.length === 0) {
    return { image_url: null, vendorHint };
  }

  const pngCount = ranked.filter((c) => /\.png(?:\?|$)/i.test(c.url)).length;
  const shouldInspectPixels = pngCount >= 2;

  let bestVerified = null;
  for (const candidate of ranked) {
    const probe = await probeImageCandidate(candidate.url, shouldInspectPixels);
    if (!probe.ok) continue;

    let finalScore = candidate.score;
    if (probe.transparentCorners) {
      finalScore += 45;
    } else if (shouldInspectPixels && /\.png(?:\?|$)/i.test(candidate.url) && !probe.uniformBackdrop) {
      finalScore -= 25;
    }

    if (!bestVerified || finalScore > bestVerified.finalScore) {
      bestVerified = { url: candidate.url, finalScore };
    }

    if (!shouldInspectPixels || probe.transparentCorners) {
      break;
    }
  }

  return { image_url: bestVerified?.url || null, vendorHint };
}

function compareIds(a, b) {
  const numA = Number.parseInt(a.slice(3), 10);
  const numB = Number.parseInt(b.slice(3), 10);
  if (numA !== numB) return numA - numB;
  return a.localeCompare(b);
}

export function normalizeItems(rawObjects) {
  const byId = new Map();

  for (const raw of rawObjects) {
    let id = String(raw.id ?? '').trim().toLowerCase();
    const legacyMatch = id.match(LEGACY_ID_PATTERN);
    if (legacyMatch) {
      id = `os-${legacyMatch[1]}`;
    }
    if (!ID_PATTERN.test(id)) {
      throw new Error(`Invalid item id "${raw.id ?? ''}" (expected pattern os-###)`);
    }

    const title = normalizeIngestTitle(raw.title);
    if (!title) {
      throw new Error(`Missing title for ${id}`);
    }

    const category = cleanEditorialText(raw.category);
    if (!category) {
      throw new Error(`Missing category for ${id}`);
    }

    const status = String(raw.status ?? '').trim().toLowerCase();
    if (!VALID_STATUSES.has(status)) {
      throw new Error(
        `Invalid status "${raw.status ?? ''}" for ${id} (expected one of: ${[...VALID_STATUSES].join(', ')})`
      );
    }

    const { price_usd, notes: rawNotes } = normalizePriceAndNotes(raw.price_usd, raw.notes, id);
    const notes = cleanEditorialText(rawNotes, ' - ');
    const specs = normalizeIngestSpecs(raw.specs);
    const url = normalizeUrl(raw.url, id, 'url');
    const { imageUrl: rawCleanImageUrl, imageFrame: parsedFrame } = extractImageUrlAndFrame(
      raw.image_url,
      raw.image_frame,
      { id, strict: true }
    );
    const image_url = normalizeImageUrl(rawCleanImageUrl, id);
    const image_frame = image_url ? parsedFrame : undefined;
    const is_packshot =
      normalizeOptionalPackshot(raw.is_packshot, id) ??
      (image_frame && (image_frame.mode === 'alpha' || image_frame.mode === 'mat' || image_frame.blend === 'normal')
        ? false
        : undefined);
    const image_backdrop = normalizeOptionalBackdrop(raw.image_backdrop, id);
    const source_domain = extractSourceDomain(url);
    const brand = inferBrand({
      title,
      specs,
      notes,
      url,
      explicitBrand: raw.brand,
    });
    const added_date = normalizeAddedDate(raw.added_date, id);

    if (byId.has(id)) {
      console.warn(`[sync-from-sheet] Duplicate id "${id}" detected; keeping latest occurrence.`);
    }

    const normalized = buildCanonicalItem({
      id,
      title,
      brand,
      category,
      status,
      price_usd,
      specs,
      url,
      image_url,
      is_packshot,
      image_backdrop,
      image_frame,
      source_domain,
      added_date,
      notes,
    });

    byId.set(id, normalized);
  }

  return [...byId.values()].sort((a, b) => compareIds(a.id, b.id));
}

async function enrichItemsWithSourceMedia(items, { existingById, refreshImages, fetchImages }) {
  const CONCURRENCY = 4;
  const results = new Array(items.length);
  let cursor = 0;

  async function worker() {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      const item = items[idx];

      const cached = existingById.get(item.id);
      const isComparison = isMultiBrandComparisonRow(item);

      // Curated, human-verified imagery: never re-resolve or overwrite unless Sheet Column J explicitly provides an image_url.
      if (
        !item.image_url &&
        cached &&
        cached.image_locked === true &&
        (cached.image_url === null || (typeof cached.image_url === 'string' && /^https:\/\//i.test(cached.image_url)))
      ) {
        const { imageUrl: cleanCachedUrl, imageFrame: cachedFrame } = extractImageUrlAndFrame(
          cached.image_url,
          cached.image_frame,
          { id: item.id }
        );
        results[idx] = buildCanonicalItem({
          ...item,
          image_url: cleanCachedUrl,
          is_packshot: typeof cached.is_packshot === 'boolean' ? cached.is_packshot : undefined,
          image_backdrop: VALID_IMAGE_BACKDROPS.has(cached.image_backdrop) ? cached.image_backdrop : undefined,
          image_frame: cleanCachedUrl ? cachedFrame : undefined,
          image_focus: cached.image_focus,
          image_locked: true,
        });
        continue;
      }

      if (!item.url) {
        if (
          !isComparison &&
          !refreshImages &&
          !item.image_url &&
          cached &&
          typeof cached.image_url === 'string' &&
          /^https:\/\//i.test(cached.image_url)
        ) {
          const { imageUrl: cleanCachedUrl, imageFrame: cachedFrame } = extractImageUrlAndFrame(
            cached.image_url,
            cached.image_frame,
            { id: item.id }
          );
          const resolvedPackshot =
            typeof item.is_packshot === 'boolean'
              ? item.is_packshot
              : typeof cached.is_packshot === 'boolean'
                ? cached.is_packshot
                : undefined;
          const resolvedBackdrop =
            typeof item.image_backdrop === 'string'
              ? item.image_backdrop
              : VALID_IMAGE_BACKDROPS.has(cached.image_backdrop)
                ? cached.image_backdrop
                : undefined;
          const resolvedFrame = item.image_frame || cachedFrame;
          const cachedFocus =
            cached.is_packshot === resolvedPackshot &&
            cached.image_focus &&
            validateImageFocusObject(cached.image_focus, item.id).length === 0
              ? cached.image_focus
              : undefined;
          results[idx] = buildCanonicalItem({
            id: item.id,
            title: item.title,
            brand: item.brand || cached.brand,
            category: item.category,
            status: item.status,
            price_usd: item.price_usd,
            specs: item.specs,
            url: null,
            image_url: cleanCachedUrl,
            is_packshot: resolvedPackshot,
            image_backdrop: resolvedBackdrop,
            image_frame: resolvedFrame,
            image_focus: cachedFocus,
            source_domain: null,
            added_date: item.added_date,
            notes: item.notes,
          });
        } else {
          results[idx] = item;
        }
        continue;
      }

      const sameProduct = Boolean(cached && isSameProductUrl(cached.url, item.url));
      const cachedPackshot =
        sameProduct && typeof cached.is_packshot === 'boolean'
          ? cached.is_packshot
          : undefined;
      const resolvedPackshot =
        typeof item.is_packshot === 'boolean' ? item.is_packshot : cachedPackshot;

      const cachedBackdrop =
        sameProduct && VALID_IMAGE_BACKDROPS.has(cached.image_backdrop)
          ? cached.image_backdrop
          : undefined;
      const resolvedBackdrop =
        typeof item.image_backdrop === 'string' ? item.image_backdrop : cachedBackdrop;

      const cachedFrame =
        sameProduct && cached.image_frame ? normalizeImageFrame(cached.image_frame, { id: item.id }) : undefined;
      const resolvedFrame = item.image_frame || cachedFrame;

      const cachedFocus =
        sameProduct &&
        cached.is_packshot === resolvedPackshot &&
        cached.image_focus &&
        validateImageFocusObject(cached.image_focus, item.id).length === 0
          ? cached.image_focus
          : undefined;

      if (
        !refreshImages &&
        !item.image_url &&
        sameProduct &&
        typeof cached.image_url === 'string' &&
        /^https:\/\//i.test(cached.image_url)
      ) {
        const { imageUrl: cleanCachedUrl, imageFrame: mergedCachedFrame } = extractImageUrlAndFrame(
          cached.image_url,
          resolvedFrame,
          { id: item.id }
        );
        results[idx] = buildCanonicalItem({
          id: item.id,
          title: item.title,
          brand: item.brand || cached.brand,
          category: item.category,
          status: item.status,
          price_usd: item.price_usd,
          specs: item.specs,
          url: item.url,
          image_url: cleanCachedUrl,
          is_packshot: resolvedPackshot,
          image_backdrop: resolvedBackdrop,
          image_frame: mergedCachedFrame,
          image_focus: cachedFocus,
          source_domain: item.source_domain,
          added_date: item.added_date,
          notes: item.notes,
        });
        continue;
      }

      if (!fetchImages || item.image_url) {
        const sameImage =
          cached && cached.image_url === item.image_url && cached.is_packshot === resolvedPackshot;
        results[idx] = buildCanonicalItem({
          ...item,
          is_packshot: resolvedPackshot,
          image_backdrop: resolvedBackdrop,
          image_frame: item.image_frame || (sameImage ? resolvedFrame : undefined),
          image_focus: sameImage ? cachedFocus : undefined,
          image_locked: item.image_url ? true : undefined,
        });
        continue;
      }

      const { image_url, vendorHint } = await fetchProductSourceMedia(item.url, { title: item.title });
      const brand = inferBrand({
        title: item.title,
        specs: item.specs,
        notes: item.notes,
        url: item.url,
        vendorHint,
      });

      const unchanged = cached && cached.image_url === image_url && cached.is_packshot === resolvedPackshot;
      results[idx] = buildCanonicalItem({
        id: item.id,
        title: item.title,
        brand,
        category: item.category,
        status: item.status,
        price_usd: item.price_usd,
        specs: item.specs,
        url: item.url,
        image_url,
        is_packshot: resolvedPackshot,
        image_backdrop: resolvedBackdrop,
        image_focus: unchanged ? cachedFocus : undefined,
        source_domain: item.source_domain,
        added_date: item.added_date,
        notes: item.notes,
      });
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, () => worker()));

  const needsFocus = results.filter(
    (it) => it && it.image_url && (!it.image_focus || validateImageFocusObject(it.image_focus, it.id).length > 0)
  );
  if (needsFocus.length > 0) {
    const measurements = measureRemoteImages(needsFocus);
    const measById = new Map(measurements.map((m) => [m.id, m]));
    for (let i = 0; i < results.length; i += 1) {
      const it = results[i];
      if (!it || !it.image_url || !measById.has(it.id)) continue;
      const meas = measById.get(it.id);
      if (meas && !meas.skipped) {
        const autoLightGrey =
          meas.uniform_light_grey_bg === true && it.is_packshot !== false && !it.image_frame;
        results[i] = buildCanonicalItem({
          ...it,
          is_packshot: autoLightGrey ? true : it.is_packshot,
          image_backdrop: autoLightGrey ? it.image_backdrop || 'light-grey' : it.image_backdrop,
          image_frame: autoLightGrey
            ? { mode: 'packshot', contrast: 1.08, brightness: 1.06 }
            : it.image_frame,
          image_focus: computeImageFocus(meas, it.is_packshot !== false),
        });
      }
    }
  }

  return results;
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
    const hasPackshotKey = Object.prototype.hasOwnProperty.call(item, 'is_packshot');
    const hasBackdropKey = Object.prototype.hasOwnProperty.call(item, 'image_backdrop');
    const hasFrameKey = Object.prototype.hasOwnProperty.call(item, 'image_frame');
    const hasFocusKey = Object.prototype.hasOwnProperty.call(item, 'image_focus');
    const hasLockedKey = Object.prototype.hasOwnProperty.call(item, 'image_locked');
    const expectedKeys = [
      'id',
      'title',
      'brand',
      'category',
      'status',
      'price_usd',
      'specs',
      'url',
      'image_url',
      ...(hasPackshotKey ? ['is_packshot'] : []),
      ...(hasBackdropKey ? ['image_backdrop'] : []),
      ...(hasFrameKey ? ['image_frame'] : []),
      ...(hasFocusKey ? ['image_focus'] : []),
      ...(hasLockedKey ? ['image_locked'] : []),
      'source_domain',
      'added_date',
      'notes',
    ];
    if (JSON.stringify(keys) !== JSON.stringify(expectedKeys)) {
      throw new Error(
        `Item ${item?.id ?? '<unknown>'} keys must match [${expectedKeys.join(', ')}] in order; got [${keys.join(', ')}]`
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
    if (typeof item.brand !== 'string' || !item.brand.trim()) {
      throw new Error(`Invalid brand for ${item.id}`);
    }
    if (typeof item.category !== 'string' || !item.category.trim()) {
      throw new Error(`Invalid category for ${item.id}`);
    }
    if (!VALID_STATUSES.has(item.status)) {
      throw new Error(`Invalid status "${item.status}" for ${item.id}`);
    }
    if (
      item.price_usd !== null &&
      (typeof item.price_usd !== 'number' || !Number.isFinite(item.price_usd) || item.price_usd < 0)
    ) {
      throw new Error(`Invalid price_usd for ${item.id}: ${item.price_usd}`);
    }
    if (typeof item.specs !== 'string') {
      throw new Error(`Invalid specs for ${item.id}`);
    }
    if (typeof item.url !== 'string' || !item.url.trim()) {
      throw new Error(`Item ${item.id} has an empty url; every catalog row needs a product url in the Sheet`);
    }
    normalizeUrl(item.url, item.id, 'url');
    if (item.image_url !== null) {
      normalizeImageUrl(item.image_url, item.id);
      const focusErrors = validateImageFocusObject(item.image_focus, item.id);
      if (focusErrors.length > 0) {
        throw new Error(focusErrors.join('; '));
      }
      if (hasFrameKey) {
        const frameErrors = validateImageFrameObject(item.image_frame, item.id);
        if (frameErrors.length > 0) {
          throw new Error(frameErrors.join('; '));
        }
      }
    } else {
      if (hasFocusKey) {
        throw new Error(`Item ${item.id} must omit image_focus when image_url is null`);
      }
      if (hasFrameKey) {
        throw new Error(`Item ${item.id} must omit image_frame when image_url is null`);
      }
    }
    if (hasLockedKey && item.image_locked !== true) {
      throw new Error(`Invalid image_locked for ${item.id}: expected true (omit the key when unlocked)`);
    }
    if (hasPackshotKey && typeof item.is_packshot !== 'boolean') {
      throw new Error(`Invalid is_packshot for ${item.id}: expected boolean`);
    }
    if (hasBackdropKey && !VALID_IMAGE_BACKDROPS.has(item.image_backdrop)) {
      throw new Error(
        `Invalid image_backdrop "${item.image_backdrop}" for ${item.id} (expected one of: ${[...VALID_IMAGE_BACKDROPS].join(', ')})`
      );
    }
    if (item.source_domain !== null && (typeof item.source_domain !== 'string' || !item.source_domain.trim())) {
      throw new Error(`Invalid source_domain for ${item.id}`);
    }
    normalizeAddedDate(item.added_date, item.id);
    if (typeof item.notes !== 'string') {
      throw new Error(`Invalid notes for ${item.id}`);
    }
  }

  return true;
}

export function parseServiceAccountCredentials(rawCredentials) {
  const trimmed = String(rawCredentials ?? '').trim();
  if (!trimmed) {
    throw new Error('Service account credentials are empty');
  }
  const jsonText = trimmed.startsWith('{')
    ? trimmed
    : Buffer.from(trimmed, 'base64').toString('utf8');
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Invalid GOOGLE_SERVICE_ACCOUNT_JSON: expected JSON object or base64-encoded JSON');
  }
  const clientEmail = typeof parsed?.client_email === 'string' ? parsed.client_email.trim() : '';
  const privateKey =
    typeof parsed?.private_key === 'string' ? parsed.private_key.replace(/\\n/g, '\n').trim() : '';
  const tokenUri =
    typeof parsed?.token_uri === 'string' && parsed.token_uri.trim()
      ? parsed.token_uri.trim()
      : 'https://oauth2.googleapis.com/token';
  if (!clientEmail || !privateKey) {
    throw new Error('Invalid GOOGLE_SERVICE_ACCOUNT_JSON: missing client_email or private_key');
  }
  return { clientEmail, privateKey, tokenUri };
}

export function createServiceAccountJwt(
  rawCredentials,
  {
    nowSeconds = Math.floor(Date.now() / 1000),
    scope = 'https://www.googleapis.com/auth/spreadsheets.readonly',
  } = {}
) {
  const { clientEmail, privateKey, tokenUri } =
    typeof rawCredentials === 'object' && rawCredentials !== null && rawCredentials.clientEmail
      ? rawCredentials
      : parseServiceAccountCredentials(rawCredentials);

  const encodeSegment = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const header = encodeSegment({ alg: 'RS256', typ: 'JWT' });
  const claimSet = encodeSegment({
    iss: clientEmail,
    scope,
    aud: tokenUri,
    iat: nowSeconds,
    exp: nowSeconds + 3600,
  });
  const unsigned = `${header}.${claimSet}`;
  const signer = createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  const signature = signer.sign(privateKey, 'base64url');
  return { jwt: `${unsigned}.${signature}`, tokenUri };
}

async function fetchSheetViaServiceAccount(options) {
  const credentials = parseServiceAccountCredentials(options.serviceAccountJson);
  const { jwt, tokenUri } = createServiceAccountJwt(credentials);
  const tokenRes = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }).toString(),
  });
  if (!tokenRes.ok) {
    throw new Error(`Service account OAuth token exchange failed (${tokenRes.status} ${tokenRes.statusText})`);
  }
  const tokenJson = await tokenRes.json();
  if (!tokenJson?.access_token) {
    throw new Error('Service account OAuth token response did not include an access_token');
  }

  // Strictly scope read to 'Desk & Tech'!A1:J so K1:L10 Summary Scorecard is never read or touched.
  const range = encodeURIComponent(`'${options.sheet}'!A1:J`);
  const endpoint = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    options.sheetId
  )}/values/${range}?valueRenderOption=FORMATTED_VALUE`;
  const res = await fetch(endpoint, {
    headers: { Authorization: `Bearer ${tokenJson.access_token}` },
  });
  if (!res.ok) {
    throw new Error(
      `Google Sheets API error (${res.status} ${res.statusText}); verify the Sheet is shared (Viewer) with ${credentials.clientEmail}`
    );
  }
  return { content: await res.text(), hint: 'json' };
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

  if (options.serviceAccountJson) {
    return fetchSheetViaServiceAccount(options);
  }

  if (options.csvUrl) {
    const res = await fetch(options.csvUrl, { redirect: 'follow' });
    if (!res.ok) {
      throw new Error(`Failed to fetch CSV URL (${res.status} ${res.statusText})`);
    }
    const content = await res.text();
    assertNotHtmlSignInPayload(content, 'ONSTANDBY_CSV_URL', res.url);
    return { content, hint: 'csv' };
  }

  if (options.apiKey) {
    const range = encodeURIComponent(`'${options.sheet}'!A1:J`);
    const endpoint = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      options.sheetId
    )}/values/${range}?key=${encodeURIComponent(options.apiKey)}&valueRenderOption=FORMATTED_VALUE`;
    const res = await fetch(endpoint);
    if (!res.ok) {
      throw new Error(`Google Sheets API error (${res.status} ${res.statusText})`);
    }
    return { content: await res.text(), hint: 'json' };
  }

  try {
    const stdout = execFileSync(
      'gsheets',
      ['readonly', 'read', options.sheetId, `'${options.sheet}'!A1:J500`, '--json'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    return { content: stdout, hint: 'json' };
  } catch (err) {
    const detail = err?.stderr ? String(err.stderr).trim() : err.message;
    throw new Error(
      `Unable to read Google Sheet via gsheets CLI (${detail}). Pass --input <export.csv|payload.json>, --service-account-json, --csv-url, or --api-key.`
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
    const withImages = doc.items.filter((item) => Boolean(item.image_url)).length;
    console.log(
      `Verified ${options.output}: ${doc.items.length} valid items (${withImages} with source imagery) from "${doc.sheet}" (synced_at: ${doc.synced_at}).`
    );
    return;
  }

  const existingById = new Map();
  let existingDoc = null;
  let existingRawText = null;
  if (existsSync(options.output)) {
    try {
      existingRawText = readFileSync(options.output, 'utf8');
      existingDoc = JSON.parse(existingRawText);
      if (Array.isArray(existingDoc?.items)) {
        for (const prev of existingDoc.items) {
          if (!prev?.id) continue;
          existingById.set(prev.id, prev);
          const osAlias = prev.id.replace(/^ss-/i, 'os-');
          if (!existingById.has(osAlias)) {
            existingById.set(osAlias, prev);
          }
        }
      }
    } catch {
      existingDoc = null;
    }
  }

  const { content, hint } = await fetchRawPayload(options);
  const rawObjects = extractRawObjects(content, hint);
  const baseItems = normalizeItems(rawObjects);
  const items = await enrichItemsWithSourceMedia(baseItems, {
    existingById,
    refreshImages: options.refreshImages,
    fetchImages: options.fetchImages,
  });

  const expectedSource = `https://docs.google.com/spreadsheets/d/${options.sheetId}/edit`;
  const isCatalogUnchanged =
    Boolean(existingDoc) &&
    existingDoc.source === expectedSource &&
    existingDoc.sheet === options.sheetName &&
    JSON.stringify(existingDoc.items) === JSON.stringify(items);

  let syncedAt = options.syncedAt || new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  if (!options.syncedAt && isCatalogUnchanged && typeof existingDoc.synced_at === 'string') {
    syncedAt = existingDoc.synced_at;
  }

  const document = {
    source: expectedSource,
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

  if (options.ifChanged && isCatalogUnchanged && existingRawText === serialized) {
    console.log(
      `No catalog changes detected in "${options.sheetName}" (${options.sheet}); skipping write (--if-changed).`
    );
    return;
  }

  mkdirSync(dirname(options.output), { recursive: true });
  writeFileSync(options.output, serialized, 'utf8');
  const imageCount = items.filter((item) => Boolean(item.image_url)).length;
  console.log(
    `Synced ${items.length} items (${imageCount}/${items.length} with verified isolated product shots) from "${options.sheetName}" (${options.sheet}) -> ${options.output}`
  );
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error(`[sync-from-sheet] Error: ${err.message}`);
    process.exitCode = 1;
  });
}
