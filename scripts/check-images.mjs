#!/usr/bin/env node
/**
 * Broken-image checker for OnStandby (`data/onstandby.json`).
 *
 * Node >= 20, zero external dependencies (uses built-in fetch).
 * Sends a HEAD request to every item's remote `image_url` (falling back to GET
 * if HEAD returns 405 Method Not Allowed or 501 Not Implemented) and exits with
 * a non-zero status if any image URL returns a non-2xx status or fails to resolve.
 *
 * Usage:
 *   node scripts/check-images.mjs
 *   node scripts/check-images.mjs --input data/onstandby.json
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
const DEFAULT_INPUT_PATH = resolve(REPO_ROOT, 'data/onstandby.json');

const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function parseArgs(argv) {
  const options = {
    input: DEFAULT_INPUT_PATH,
    timeoutMs: 15000,
    concurrency: 5,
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
      case '--input':
      case '-i':
        options.input = resolve(process.cwd(), next());
        break;
      case '--timeout':
        options.timeoutMs = Number.parseInt(next(), 10);
        if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) {
          throw new Error('--timeout must be a positive integer (ms)');
        }
        break;
      case '--concurrency':
        options.concurrency = Number.parseInt(next(), 10);
        if (!Number.isFinite(options.concurrency) || options.concurrency <= 0) {
          throw new Error('--concurrency must be a positive integer');
        }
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
  console.log(`Usage: node scripts/check-images.mjs [options]

Options:
  --input, -i <path>  Catalog JSON path (default: data/onstandby.json)
  --timeout <ms>      Per-request timeout in ms (default: 15000)
  --concurrency <n>   Max concurrent HTTP checks (default: 5)
  --help, -h          Show this help text`);
}

async function requestUrl(url, method, timeoutMs) {
  const res = await fetch(url, {
    method,
    redirect: 'follow',
    referrerPolicy: 'no-referrer',
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*,*/*;q=0.8',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });

  // Drain/cancel body immediately so sockets close cleanly without downloading full images on GET fallback.
  if (res.body) {
    try {
      await res.body.cancel();
    } catch {
      // Ignore cancel errors
    }
  }

  return res;
}

async function checkImageUrl(item, timeoutMs) {
  const url = item.image_url;

  if (!/^https:\/\//i.test(url)) {
    return {
      ok: false,
      id: item.id,
      title: item.title,
      url,
      method: 'VALIDATE',
      status: null,
      reason: 'image_url must be a remote https:// URL (relative and plain http:// URLs are not allowed)',
    };
  }

  let method = 'HEAD';
  try {
    let res = await requestUrl(url, 'HEAD', timeoutMs);

    if (res.status === 405 || res.status === 501) {
      method = 'GET';
      res = await requestUrl(url, 'GET', timeoutMs);
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const is2xx = res.status >= 200 && res.status < 300;
    const isHtmlError = contentType.includes('text/html');

    if (!is2xx) {
      return {
        ok: false,
        id: item.id,
        title: item.title,
        url,
        method,
        status: res.status,
        reason: `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`,
      };
    }

    if (isHtmlError) {
      return {
        ok: false,
        id: item.id,
        title: item.title,
        url,
        method,
        status: res.status,
        reason: `Unexpected Content-Type "${contentType}" (expected image)`,
      };
    }

    return {
      ok: true,
      id: item.id,
      title: item.title,
      url,
      method,
      status: res.status,
      contentType: contentType || 'unknown',
    };
  } catch (err) {
    return {
      ok: false,
      id: item.id,
      title: item.title,
      url,
      method,
      status: null,
      reason: err?.name === 'TimeoutError' ? `Timed out after ${timeoutMs}ms` : err.message,
    };
  }
}

/**
 * Product `url` validation: every row needs a non-empty http(s) url that resolves with HTTP 2xx.
 * Bot-protection responses (401/403/429/999) cannot be verified from CI and are reported as
 * warnings rather than failures; 404/410/5xx, DNS errors, and timeouts fail the run.
 */
const BOT_WALL_STATUSES = new Set([401, 403, 429, 999]);

async function checkProductUrl(item, timeoutMs) {
  const base = { id: item.id, title: item.title, url: item.url };
  if (typeof item.url !== 'string' || !item.url.trim()) {
    return { ...base, level: 'fail', reason: 'empty url' };
  }
  if (!/^https?:\/\//i.test(item.url)) {
    return { ...base, level: 'fail', reason: 'url must be http(s)' };
  }
  const headers = { 'User-Agent': USER_AGENT, Accept: 'text/html,*/*;q=0.8' };
  try {
    let res = await fetch(item.url, { method: 'HEAD', redirect: 'follow', headers, signal: AbortSignal.timeout(timeoutMs) });
    if (res.status === 405 || res.status === 501 || res.status === 404 || res.status === 403) {
      // Some storefronts reject HEAD; confirm with GET before judging.
      res = await fetch(item.url, { method: 'GET', redirect: 'follow', headers, signal: AbortSignal.timeout(timeoutMs) });
      if (res.body) await res.body.cancel().catch(() => {});
    }
    if (res.status >= 200 && res.status < 300) return { ...base, level: 'ok', status: res.status };
    if (BOT_WALL_STATUSES.has(res.status)) return { ...base, level: 'warn', status: res.status, reason: `HTTP ${res.status} (bot protection, not verifiable)` };
    return { ...base, level: 'fail', status: res.status, reason: `HTTP ${res.status}` };
  } catch (err) {
    return { ...base, level: 'fail', reason: err?.name === 'TimeoutError' ? `Timed out after ${timeoutMs}ms` : err.message };
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  const catalog = JSON.parse(readFileSync(options.input, 'utf8'));
  if (!catalog || !Array.isArray(catalog.items)) {
    throw new Error(`Invalid catalog JSON at ${options.input}: missing "items" array`);
  }

  const itemsWithImages = catalog.items.filter(
    (item) => typeof item.image_url === 'string' && item.image_url.trim().length > 0
  );

  if (itemsWithImages.length === 0) {
    console.log(`No image_url entries found in ${options.input}.`);
    return;
  }

  const results = new Array(itemsWithImages.length);
  let cursor = 0;

  async function worker() {
    while (cursor < itemsWithImages.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await checkImageUrl(itemsWithImages[idx], options.timeoutMs);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(options.concurrency, itemsWithImages.length) }, () => worker())
  );

  const broken = [];
  for (const r of results) {
    if (r.ok) {
      console.log(`[OK] ${r.id} (${r.method} ${r.status}, ${r.contentType}) — ${r.title}`);
    } else {
      broken.push(r);
      console.error(`[BROKEN] ${r.id} — ${r.title}\n  Reason: ${r.reason}\n  URL:    ${r.url}`);
    }
  }

  console.log(
    `\nChecked ${results.length} image URLs in ${options.input}: ${results.length - broken.length} OK, ${broken.length} broken.`
  );

  if (broken.length > 0) {
    process.exitCode = 1;
  }

  // Product url validation (empty or non-2xx fails CI).
  const urlResults = new Array(catalog.items.length);
  let urlCursor = 0;
  async function urlWorker() {
    while (urlCursor < catalog.items.length) {
      const idx = urlCursor;
      urlCursor += 1;
      urlResults[idx] = await checkProductUrl(catalog.items[idx], options.timeoutMs);
    }
  }
  await Promise.all(Array.from({ length: Math.min(options.concurrency, catalog.items.length) }, () => urlWorker()));

  let urlFails = 0;
  let urlWarns = 0;
  for (const r of urlResults) {
    if (r.level === 'fail') {
      urlFails += 1;
      console.error(`[BAD URL] ${r.id} — ${r.title}\n  Reason: ${r.reason}\n  URL:    ${r.url}`);
    } else if (r.level === 'warn') {
      urlWarns += 1;
      console.warn(`[WARN URL] ${r.id} — ${r.reason}: ${r.url}`);
    }
  }
  console.log(
    `Checked ${urlResults.length} product URLs: ${urlResults.length - urlFails - urlWarns} OK, ${urlWarns} unverifiable (bot protection), ${urlFails} failing.`
  );
  if (urlFails > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`[check-images] Fatal error: ${err.message}`);
  process.exitCode = 1;
});
