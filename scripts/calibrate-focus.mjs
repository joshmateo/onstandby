#!/usr/bin/env node
/**
 * OnStandby Optical Focus Calibrator & CI Enforcement Gate
 *
 * Measures the foreground subject bounding box of every remote `image_url` in
 * `data/onstandby.json` (in memory only; never saves third-party images to disk)
 * and computes deterministic `image_focus` metadata so every gallery card and
 * inspection drawer well optically centers its subject inside the 4:3 frame.
 *
 * Usage:
 *   node scripts/calibrate-focus.mjs          # Measure & update image_focus in data/onstandby.json
 *   node scripts/calibrate-focus.mjs --check  # CI gate: fail if any item is missing or drifted
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_DATA_PATH = path.join(REPO_ROOT, 'data', 'onstandby.json');

export const TARGET_ASPECT = 4 / 3;
export const FOCUS_DRIFT_TOLERANCE_PCT = 3.5;
export const SHIFT_THRESHOLD_PCT = 2.0;
export const MAX_PACKSHOT_SHIFT_PCT = 12.0;

const PYTHON_MEASURER = `
import io, json, sys, urllib.request
from PIL import Image

items = json.loads(sys.stdin.read())
results = []

def measure_bbox(im, threshold=28, ignore_bright_table=False):
    w, h = im.size
    corners = [im.getpixel(p) for p in [(2, 2), (w - 3, 2), (2, h - 3), (w - 3, h - 3)]]
    top_transparent = corners[0][3] < 20 and corners[1][3] < 20
    is_transparent = sum(1 for c in corners if c[3] < 20) >= 2
    bg_r = sorted(c[0] for c in corners)[1]
    bg_g = sorted(c[1] for c in corners)[1]
    bg_b = sorted(c[2] for c in corners)[1]

    xs, ys = [], []
    step = max(1, min(w, h) // 260)
    for y in range(0, h, step):
        for x in range(0, w, step):
            r, g, b, a = im.getpixel((x, y))
            if is_transparent:
                if a <= 30:
                    continue
                if ignore_bright_table and top_transparent and r > 205 and g > 205 and b > 205:
                    continue
                fg = True
            else:
                dist = abs(r - bg_r) + abs(g - bg_g) + abs(b - bg_b)
                fg = dist > threshold
            if fg:
                xs.append(x)
                ys.append(y)
    if not xs:
        return None
    return (min(xs) / w, max(xs) / w, min(ys) / h, max(ys) / h)

for item in items:
    url = item.get('image_url')
    if not url:
        results.append({'id': item['id'], 'skipped': True})
        continue
    url = url.split('#', 1)[0]
    req = urllib.request.Request(url, headers={
        'User-Agent': 'OnStandby-FocusCalibrator/1.0 (+https://onstandby.design)',
        'Accept': 'image/png,image/jpeg,image/webp,*/*;q=0.8',
    })
    with urllib.request.urlopen(req, timeout=20) as resp:
        data = resp.read()
    im = Image.open(io.BytesIO(data)).convert('RGBA')
    w, h = im.size
    corners = [im.getpixel(p) for p in [(2, 2), (w - 3, 2), (2, h - 3), (w - 3, h - 3)]]
    top_transparent = corners[0][3] < 20 and corners[1][3] < 20
    bottom_opaque = corners[2][3] > 200 and corners[3][3] > 200
    perimeter_pts = corners + [im.getpixel(p) for p in [(w // 2, 2), (w // 2, h - 3), (2, h // 2), (w - 3, h // 2)]]
    all_opaque = all(p[3] > 240 for p in perimeter_pts)
    lums = [(0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]) for p in perimeter_pts]
    mean_lum = sum(lums) / len(lums)
    max_dev = max(abs(l - mean_lum) for l in lums)
    uniform_light_grey_bg = bool(all_opaque and 210.0 <= mean_lum < 244.0 and max_dev <= 6.0)

    # If top is transparent and bottom has an opaque pale tabletop strip, isolate the product silhouette
    bbox = measure_bbox(im, threshold=28, ignore_bright_table=(top_transparent and bottom_opaque))
    # If subtle textured studio mat triggered full-frame edges, re-measure with higher contrast threshold
    if bbox and (bbox[1] - bbox[0]) > 0.96 and (bbox[3] - bbox[2]) > 0.96:
        refined = measure_bbox(im, threshold=64, ignore_bright_table=False)
        if refined and ((refined[1] - refined[0]) < 0.94 or (refined[3] - refined[2]) < 0.94):
            bbox = refined

    if not bbox:
        bbox = (0.0, 1.0, 0.0, 1.0)

    x0, x1, y0, y1 = bbox
    results.append({
        'id': item['id'],
        'width': w,
        'height': h,
        'x0': round(x0, 4),
        'x1': round(x1, 4),
        'y0': round(y0, 4),
        'y1': round(y1, 4),
        'uniform_light_grey_bg': uniform_light_grey_bg,
    })

print(json.dumps(results))
`;

function round1(n) {
  return Math.round(n * 10) / 10;
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

/**
 * Given natural dimensions and subject bounding box [x0..x1, y0..y1], compute the
 * deterministic `image_focus` metadata for `data/onstandby.json`.
 */
export function computeImageFocus(measurement, isPackshot) {
  const { width, height, x0, x1, y0, y1 } = measurement;
  const cx = ((x0 + x1) / 2) * 100;
  const cy = ((y0 + y1) / 2) * 100;
  const focus = { x: round1(cx), y: round1(cy) };

  // Every card renders object-fit: contain inside the same padded well (no full-bleed cover), so the
  // cover-pan branch below is retained only for explicit legacy callers (`legacyCover: true`).
  if (!isPackshot && measurement.legacyCover === true) {
    // object-fit: cover inside 4:3 container -> compute exact object-position to center (cx, cy)
    const naturalAspect = width / height;
    let posX = 50;
    let posY = 50;

    if (naturalAspect < TARGET_ASPECT - 0.01) {
      // Taller than 4:3 -> vertical pan room exists
      const visibleH = naturalAspect / TARGET_ASPECT;
      const excessY = 1 - visibleH;
      const desiredTop = clamp((cy / 100) - visibleH / 2, 0, excessY);
      posY = excessY > 0 ? round1((desiredTop / excessY) * 100) : 50;
    } else if (naturalAspect > TARGET_ASPECT + 0.01) {
      // Wider than 4:3 -> horizontal pan room exists
      const visibleW = TARGET_ASPECT / naturalAspect;
      const excessX = 1 - visibleW;
      const desiredLeft = clamp((cx / 100) - visibleW / 2, 0, excessX);
      posX = excessX > 0 ? round1((desiredLeft / excessX) * 100) : 50;
    }

    if (Math.abs(posX - 50) >= 1.5 || Math.abs(posY - 50) >= 1.5) {
      focus.position = `${posX}% ${posY}%`;
    }
    return focus;
  }

  // object-fit: contain (packshot) -> apply subtle shift only on axes that do NOT bleed to image edges
  const dx = 50 - cx;
  const dy = 50 - cy;
  const bleedsX = x0 <= 0.02 || x1 >= 0.98;
  const bleedsY = y0 <= 0.02 || y1 >= 0.98;

  const shiftX = !bleedsX && Math.abs(dx) >= SHIFT_THRESHOLD_PCT
    ? round1(clamp(dx, -MAX_PACKSHOT_SHIFT_PCT, MAX_PACKSHOT_SHIFT_PCT))
    : 0;
  const shiftY = !bleedsY && Math.abs(dy) >= SHIFT_THRESHOLD_PCT
    ? round1(clamp(dy, -MAX_PACKSHOT_SHIFT_PCT, MAX_PACKSHOT_SHIFT_PCT))
    : 0;

  if (shiftX !== 0 || shiftY !== 0) {
    focus.shift = [shiftX, shiftY];
  }
  return focus;
}

export function measureRemoteImages(items) {
  const payload = JSON.stringify(items.map((it) => ({ id: it.id, image_url: it.image_url })));
  const stdout = execFileSync('python3', ['-c', PYTHON_MEASURER], {
    input: payload,
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  });
  return JSON.parse(stdout);
}

/**
 * Validate `image_focus` shape (used by sync-from-sheet.mjs --verify and compiler gates).
 */
export function validateImageFocusObject(focus, itemId) {
  const errors = [];
  if (!focus || typeof focus !== 'object' || Array.isArray(focus)) {
    return [`${itemId}: missing required image_focus calibration object (run "npm run focus:calibrate")`];
  }
  if (typeof focus.x !== 'number' || !Number.isFinite(focus.x) || focus.x < 0 || focus.x > 100) {
    errors.push(`${itemId}: image_focus.x must be a number in [0, 100]`);
  }
  if (typeof focus.y !== 'number' || !Number.isFinite(focus.y) || focus.y < 0 || focus.y > 100) {
    errors.push(`${itemId}: image_focus.y must be a number in [0, 100]`);
  }
  if (focus.position !== undefined) {
    if (
      typeof focus.position !== 'string' ||
      !/^\d+(?:\.\d+)?%\s+\d+(?:\.\d+)?%$/.test(focus.position.trim())
    ) {
      errors.push(`${itemId}: image_focus.position must match "<x>% <y>%"`);
    }
  }
  if (focus.shift !== undefined) {
    if (
      !Array.isArray(focus.shift) ||
      focus.shift.length !== 2 ||
      focus.shift.some((v) => typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > MAX_PACKSHOT_SHIFT_PCT)
    ) {
      errors.push(`${itemId}: image_focus.shift must be [dx, dy] within ±${MAX_PACKSHOT_SHIFT_PCT}%`);
    }
  }
  return errors;
}

function parsePosition(posStr) {
  if (!posStr) return [50, 50];
  const m = String(posStr).trim().match(/^(\d+(?:\.\d+)?)%\s+(\d+(?:\.\d+)?)%$/);
  return m ? [Number(m[1]), Number(m[2])] : [50, 50];
}

function parseShift(shift) {
  if (!Array.isArray(shift) || shift.length !== 2) return [0, 0];
  return [Number(shift[0]) || 0, Number(shift[1]) || 0];
}

function compareFocus(stored, expected) {
  if (!stored) return 'missing image_focus';
  const [sx, sy] = [Number(stored.x), Number(stored.y)];
  if (Math.abs(sx - expected.x) > FOCUS_DRIFT_TOLERANCE_PCT || Math.abs(sy - expected.y) > FOCUS_DRIFT_TOLERANCE_PCT) {
    return `measured center (${expected.x}%, ${expected.y}%) drifted from stored (${sx}%, ${sy}%)`;
  }
  const [spx, spy] = parsePosition(stored.position);
  const [epx, epy] = parsePosition(expected.position);
  if (Math.abs(spx - epx) > 6 || Math.abs(spy - epy) > 6) {
    return `object-position ${stored.position || '50% 50%'} drifted from calibrated ${expected.position || '50% 50%'}`;
  }
  const [sdx, sdy] = parseShift(stored.shift);
  const [edx, edy] = parseShift(expected.shift);
  if (Math.abs(sdx - edx) > FOCUS_DRIFT_TOLERANCE_PCT || Math.abs(sdy - edy) > FOCUS_DRIFT_TOLERANCE_PCT) {
    return `packshot shift [${sdx}, ${sdy}] drifted from calibrated [${edx}, ${edy}]`;
  }
  return null;
}

function rebuildItemWithFocus(item, focus) {
  // Preserve canonical key order: place image_focus immediately after image_frame / image_backdrop / is_packshot / image_url
  const ordered = {};
  const keys = [
    'id',
    'title',
    'brand',
    'category',
    'status',
    'price_usd',
    'specs',
    'url',
    'image_url',
    'is_packshot',
    'image_backdrop',
    'image_frame',
    'image_focus',
    'image_locked',
    'source_domain',
    'added_date',
    'notes',
  ];
  for (const key of keys) {
    if (key === 'image_focus') {
      if (focus) ordered.image_focus = focus;
    } else if (Object.prototype.hasOwnProperty.call(item, key)) {
      ordered[key] = item[key];
    }
  }
  return ordered;
}

async function main() {
  const args = process.argv.slice(2);
  const checkOnly = args.includes('--check');
  const dataPath = DEFAULT_DATA_PATH;
  const doc = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  const items = Array.isArray(doc.items) ? doc.items : [];

  const measurements = measureRemoteImages(items);
  const measById = new Map(measurements.map((m) => [m.id, m]));

  const failures = [];
  const updatedItems = [];

  for (const item of items) {
    if (!item.image_url) {
      updatedItems.push(rebuildItemWithFocus(item, null));
      continue;
    }

    const meas = measById.get(item.id);
    if (!meas || meas.skipped) {
      failures.push(`${item.id}: failed to measure remote image`);
      updatedItems.push(item);
      continue;
    }

    const isPackshot = item.is_packshot !== false;
    const expected = computeImageFocus(meas, isPackshot);

    if (checkOnly) {
      const schemaErrs = validateImageFocusObject(item.image_focus, item.id);
      if (schemaErrs.length > 0) {
        failures.push(...schemaErrs);
      } else {
        const drift = compareFocus(item.image_focus, expected);
        if (drift) {
          failures.push(`${item.id} (${item.title}): ${drift}`);
        } else {
          const detail = expected.position
            ? `pos=${expected.position}`
            : expected.shift
              ? `shift=[${expected.shift.join(', ')}]`
              : 'centered';
          console.log(`[OK] ${item.id} (${expected.x}%, ${expected.y}%) ${detail}`);
        }
      }
    } else {
      const detail = expected.position
        ? `pos=${expected.position}`
        : expected.shift
          ? `shift=[${expected.shift.join(', ')}]`
          : 'centered';
      console.log(`[CALIBRATED] ${item.id} (${expected.x}%, ${expected.y}%) ${detail}`);
      updatedItems.push(rebuildItemWithFocus(item, expected));
    }
  }

  if (checkOnly) {
    if (failures.length > 0) {
      console.error('\nOptical focus centering check FAILED:');
      for (const f of failures) console.error(`  - ${f}`);
      console.error('\nRun `npm run focus:calibrate` to update image_focus metadata.');
      process.exit(1);
    }
    console.log(`\nVerified optical centering for ${items.length}/${items.length} catalog images (0 drifted).`);
    return;
  }

  const nextDoc = {
    source: doc.source,
    sheet: doc.sheet,
    synced_at: doc.synced_at,
    items: updatedItems,
  };
  fs.writeFileSync(dataPath, `${JSON.stringify(nextDoc, null, 2)}\n`, 'utf8');
  console.log(`\nWrote calibrated image_focus metadata for ${updatedItems.length} items -> ${dataPath}`);
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isCli) {
  main().catch((err) => {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  });
}
