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
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractImageUrlAndFrame, parseInsetTuple } from '../compiler/image-frame.mjs';
import { inspectProductUrlHygiene } from './verify-catalog.mjs';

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
    skipProductUrls: false,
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
      case '--skip-product-urls':
        options.skipProductUrls = true;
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
  --input, -i <path>     Catalog JSON path (default: data/onstandby.json)
  --timeout <ms>         Per-request timeout in ms (default: 15000)
  --concurrency <n>      Max concurrent HTTP checks (default: 5)
  --skip-product-urls    Verify URL hygiene offline without probing third-party storefront HTML
  --help, -h             Show this help text`);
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
  const hygieneError = inspectProductUrlHygiene(item.url);
  if (hygieneError) {
    return { ...base, level: 'fail', reason: hygieneError };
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


/**
 * Studio-packshot quality gates (pixel + filename + geometry). Requires Python 3 + Pillow, the same
 * dependency as scripts/calibrate-focus.mjs. Rules:
 *  - reject multi-unit/composite candidates: aspect > 1.75:1, longest side < 800px, or
 *    filename/URL tokens (views, lineup, all-colors, family, comparison, exploded, diagram, bundle)
 *  - every image (any is_packshot value) must have a transparent (alpha 0) or near-white
 *    (RGB >= 240) perimeter; more than 10% non-clean pixels on any edge fails (dark banners,
 *    lifestyle photos and cut-off desk props). is_packshot only selects the blend mode.
 */
const COMPOSITE_TOKEN_RE = /(?:[-_./]views|lineup|line-up|all[-_]?colou?rs|family|comparison|exploded|diagram|bundle)(?:[-_./?]|$)/i;
const MAX_ASPECT = 1.75;
const MIN_LONGEST_SIDE = 800;

const PERIMETER_PY = `
import sys, io, json
from PIL import Image
cfg = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
raw_im = Image.open(io.BytesIO(sys.stdin.buffer.read())).convert('RGBA')
raw_w, raw_h = raw_im.size
raw_px = raw_im.load()

def lum(p):
    r, g, b, a = p
    if a < 16: return 255.0
    af = a / 255.0
    return (0.299*r + 0.587*g + 0.114*b) * af + 255.0 * (1 - af)

def clean(p):
    r, g, b, a = p
    return a < 16 or (a >= 16 and min(r, g, b) >= 240 and a > 240)

def stats_for(px, w, h):
    band = max(2, int(min(w, h) * 0.01))
    step_x = max(1, w // 400); step_y = max(1, h // 400)
    edges = {
        'top': [(x, y) for y in range(0, band) for x in range(0, w, step_x)],
        'bottom': [(x, y) for y in range(h - band, h) for x in range(0, w, step_x)],
        'left': [(x, y) for x in range(0, band) for y in range(0, h, step_y)],
        'right': [(x, y) for x in range(w - band, w) for y in range(0, h, step_y)],
    }
    res = {}
    for name, coords in edges.items():
        n = 0; ink = 0; total = 0.0; sq = 0.0
        for (x, y) in coords:
            pp = px[x, y]; l = lum(pp); n += 1; total += l; sq += l * l
            if not clean(pp): ink += 1
        mean = total / max(n, 1)
        std = max(sq / max(n, 1) - mean * mean, 0.0) ** 0.5
        res[name] = {'ink': round(ink / max(n, 1), 3), 'mean': round(mean, 1), 'std': round(std, 1)}
    return res

raw_edges = stats_for(raw_px, raw_w, raw_h)
raw_uniform_bg = all(raw_edges[e]['mean'] >= 200 and raw_edges[e]['std'] <= 6 for e in ('top', 'bottom', 'left', 'right'))

im = raw_im
inset = cfg.get('inset')
if inset and len(inset) == 4:
    t, r, b, l = inset
    x0 = max(0, min(raw_w - 2, int(round(raw_w * l / 100.0))))
    y0 = max(0, min(raw_h - 2, int(round(raw_h * t / 100.0))))
    x1 = max(x0 + 2, min(raw_w, int(round(raw_w * (100.0 - r) / 100.0))))
    y1 = max(y0 + 2, min(raw_h, int(round(raw_h * (100.0 - b) / 100.0))))
    im = im.crop((x0, y0, x1, y1)).copy()

contrast = cfg.get('contrast')
brightness = cfg.get('brightness')
feather_bottom = cfg.get('feather_bottom') or 0
if contrast or brightness or feather_bottom > 0:
    c_val = float(contrast or 1.0)
    b_val = float(brightness or 1.0)
    w, h = im.size
    px = im.load()
    feather_rows = int(round(raw_h * float(feather_bottom) / 100.0)) if feather_bottom > 0 else 0
    for y in range(h):
        a_mul = 1.0
        if feather_rows > 0 and y >= h - feather_rows:
            a_mul = max(0.0, (h - 1 - y) / max(1, feather_rows))
        for x in range(w):
            pr, pg, pb, pa = px[x, y]
            if c_val != 1.0 or b_val != 1.0:
                pr = int(max(0, min(255, round((((pr / 255.0 - 0.5) * c_val + 0.5) * b_val) * 255.0))))
                pg = int(max(0, min(255, round((((pg / 255.0 - 0.5) * c_val + 0.5) * b_val) * 255.0))))
                pb = int(max(0, min(255, round((((pb / 255.0 - 0.5) * c_val + 0.5) * b_val) * 255.0))))
            if a_mul < 1.0:
                pa = int(round(pa * a_mul))
            px[x, y] = (pr, pg, pb, pa)

w, h = im.size
eff_edges = stats_for(im.load(), w, h)
out = {
    'raw_width': raw_w,
    'raw_height': raw_h,
    'raw_uniform_bg': raw_uniform_bg,
    'width': w,
    'height': h,
    **eff_edges,
}
print(json.dumps(out))
`;

async function qualityCheck(item, timeoutMs) {
  const { imageUrl: url, imageFrame: frame } = extractImageUrlAndFrame(item.image_url, item.image_frame, {
    id: item.id,
  });
  const problems = [];
  const warnings = [];
  const isPackshot = item.is_packshot !== false;
  const mode = frame?.mode || (isPackshot ? 'packshot' : 'alpha');
  const hasLevels = Boolean(frame?.contrast || frame?.brightness);
  const hasNonWhiteBackdrop = Boolean(item.image_backdrop && item.image_backdrop !== 'white');
  const blend =
    frame?.blend ||
    (mode === 'alpha' || mode === 'mat'
      ? 'normal'
      : hasNonWhiteBackdrop && !hasLevels
        ? 'normal'
        : mode === 'packshot'
          ? 'multiply'
          : isPackshot
            ? 'multiply'
            : 'normal');
  const insetTuple = frame?.inset ? parseInsetTuple(frame.inset) : null;

  if (hasLevels && hasNonWhiteBackdrop) {
    problems.push(
      `image_backdrop "${item.image_backdrop}" cannot be combined with image_frame contrast/brightness white-point knockout (causes grey box under stage multiply)`
    );
  }

  if (COMPOSITE_TOKEN_RE.test(url) && !(mode === 'cutout' && insetTuple)) {
    problems.push('image URL looks like a multi-angle/composite asset (views, lineup, all-colors, family, comparison, exploded, diagram, bundle)');
  }

  let bytes;
  let lastErr = null;
  for (let attempt = 1; attempt <= 3 && !bytes; attempt++) {
    try {
      const res = await fetch(url, {
        redirect: 'follow',
        referrerPolicy: 'no-referrer',
        headers: { 'User-Agent': USER_AGENT, Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*,*/*;q=0.8' },
        signal: AbortSignal.timeout(timeoutMs * 2),
      });
      if (!res.ok) {
        lastErr = new Error(`HTTP ${res.status}`);
        if (res.status < 500) break;
      } else {
        bytes = Buffer.from(await res.arrayBuffer());
      }
    } catch (err) {
      lastErr = err;
    }
    if (!bytes) await new Promise((r) => setTimeout(r, 400 * attempt));
  }
  if (!bytes) return { id: item.id, title: item.title, problems: [`quality download failed: ${lastErr ? lastErr.message : 'unknown'}`], warnings };

  const pyCfg = JSON.stringify({
    inset: insetTuple,
    contrast: frame?.contrast || null,
    brightness: frame?.brightness || null,
    feather_bottom: frame?.feather_bottom || 0,
  });
  const py = spawnSync('python3', ['-c', PERIMETER_PY, pyCfg], { input: bytes, encoding: 'utf8', maxBuffer: 1 << 20 });
  if (py.status !== 0) {
    return { id: item.id, title: item.title, problems: [`pixel analysis failed (needs python3 + Pillow): ${(py.stderr || '').trim().split('\n').pop()}`], warnings };
  }
  const m = JSON.parse(py.stdout);
  const rawAspect = m.raw_width / m.raw_height;
  if (!insetTuple && rawAspect > MAX_ASPECT) {
    problems.push(`aspect ratio ${rawAspect.toFixed(2)}:1 is wider than ${MAX_ASPECT}:1 (likely multi-unit or banner frame)`);
  }
  if (Math.max(m.raw_width, m.raw_height) < MIN_LONGEST_SIDE) {
    problems.push(`resolution ${m.raw_width}x${m.raw_height} is under ${MIN_LONGEST_SIDE}px`);
  }
  if (insetTuple && Math.max(m.width, m.height) < 400) {
    problems.push(`cutout crop resolution ${m.width}x${m.height} is under 400px`);
  }

  // mode: "mat" explicitly frames unclippable dark/bleeding studio shots inside the 14%-padded archival mat.
  if (mode === 'mat') {
    return { id: item.id, title: item.title, problems, warnings, metrics: m };
  }

  // Tight silhouette cutout onto rectangular dark hardware from a uniform studio sheet (e.g. Altar II top view).
  if (mode === 'cutout' && blend === 'normal' && insetTuple && (frame?.radius > 0 || m.raw_uniform_bg)) {
    return { id: item.id, title: item.title, problems, warnings, metrics: m };
  }

  const edges = ['top', 'bottom', 'left', 'right'];
  // Never exempt non-white perimeters when multiply blend is active — multiplying <240 RGB darkens --plate-bg into a visible grey box.
  const uniformSweep = (e) => blend !== 'multiply' && hasNonWhiteBackdrop && m[e].mean >= 200 && m[e].std <= 6;
  const maxInkForEdge = (e) => (mode === 'cutout' && insetTuple && e === 'bottom' ? 0.22 : 0.10);
  const dirty = edges.filter((e) => m[e].ink > maxInkForEdge(e) && !uniformSweep(e));
  if (dirty.length > 0) {
    problems.push(`perimeter is neither transparent nor near-white on ${dirty.join(', ')} (${dirty.map((e) => Math.round(m[e].ink * 100) + '% non-clean').join(', ')}): dark/lifestyle/desk-surface frames or unknocked off-white backdrops under multiply are not allowed`);
  }
  return { id: item.id, title: item.title, problems, warnings, metrics: m };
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

  // Studio-packshot quality gates (composites, resolution, perimeter pixels).
  const qResults = new Array(itemsWithImages.length);
  let qCursor = 0;
  async function qWorker() {
    while (qCursor < itemsWithImages.length) {
      const idx = qCursor;
      qCursor += 1;
      qResults[idx] = await qualityCheck(itemsWithImages[idx], options.timeoutMs);
    }
  }
  await Promise.all(Array.from({ length: Math.min(options.concurrency, itemsWithImages.length) }, () => qWorker()));
  let qFails = 0;
  let qWarns = 0;
  for (const r of qResults) {
    for (const w of r.warnings) {
      qWarns += 1;
      console.warn(`[WARN QUALITY] ${r.id} — ${r.title}: ${w}`);
    }
    if (r.problems.length > 0) {
      qFails += 1;
      console.error(`[BAD QUALITY] ${r.id} — ${r.title}\n  ${r.problems.join('\n  ')}`);
    }
  }
  console.log(`Quality gates: ${qResults.length - qFails} passed, ${qFails} failed, ${qWarns} warning(s).`);
  if (qFails > 0) {
    process.exitCode = 1;
  }

  if (options.skipProductUrls) {
    let hygieneFails = 0;
    for (const item of catalog.items) {
      const hygieneError = inspectProductUrlHygiene(item.url);
      if (hygieneError) {
        hygieneFails += 1;
        console.error(`[BAD URL] ${item.id} — ${item.title}\n  Reason: ${hygieneError}\n  URL:    ${item.url}`);
      }
    }
    if (hygieneFails > 0) {
      process.exitCode = 1;
    }
    return;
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
