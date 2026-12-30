/**
 * Non-destructive per-item art-direction framing (`image_frame`) and `#os-*` URL
 * fragment parser shared across the static compiler, Sheet sync, optical-focus
 * calibrator, and image quality gates.
 *
 * Supported `#os-*` fragment examples on `image_url` (Column J or JSON):
 *   https://cdn.example.com/stand.png#os-mode=cutout&inset=0,0,14,0&zoom=1.18&ty=7&levels=1.06,1.05
 *   https://example.com/kbd.webp#os-mode=cutout&blend=normal&inset=15.5,7.1,39.5,6.6&radius=8&zoom=1.06&ty=12
 */

export const VALID_IMAGE_FRAME_MODES = new Set(['packshot', 'alpha', 'cutout', 'mat']);
export const VALID_IMAGE_FRAME_BLENDS = new Set(['multiply', 'normal']);

const FRAME_KEY_ORDER = Object.freeze([
  'mode',
  'blend',
  'inset',
  'radius',
  'zoom',
  'tx',
  'ty',
  'contrast',
  'brightness',
  'feather_bottom',
]);

function round2(n) {
  return Math.round(n * 100) / 100;
}

function parseFiniteNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/(?:px|%)$/i, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

/**
 * Parse an inset specification (`[t, r, b, l]`, `"0,0,25,0"`, or `"0% 0% 25% 0%"`)
 * into a 4-number percentage tuple `[top, right, bottom, left]`, or `null` if invalid.
 */
export function parseInsetTuple(raw) {
  let parts = null;
  if (Array.isArray(raw)) {
    parts = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    parts = trimmed.includes(',') ? trimmed.split(',') : trimmed.split(/\s+/);
  }
  if (!parts || (parts.length !== 4 && parts.length !== 2 && parts.length !== 1)) {
    return null;
  }
  const nums = parts.map((p) => parseFiniteNumber(p));
  if (nums.some((n) => n === null || n < 0 || n >= 95)) return null;

  let tuple;
  if (nums.length === 1) tuple = [nums[0], nums[0], nums[0], nums[0]];
  else if (nums.length === 2) tuple = [nums[0], nums[1], nums[0], nums[1]];
  else tuple = [nums[0], nums[1], nums[2], nums[3]];

  if (tuple[0] + tuple[2] >= 92 || tuple[1] + tuple[3] >= 92) return null;
  return tuple.map((n) => round2(n));
}

export function formatInsetTuple(tuple) {
  return tuple.map((n) => `${round2(n)}%`).join(' ');
}

/**
 * Parse an `#os-...` hash fragment string (with or without leading `#`) into a raw
 * frame object. Returns `null` if the hash is not an `#os-*` art-direction fragment.
 */
export function parseOsImageFragment(hash) {
  if (typeof hash !== 'string' || !hash.trim()) return null;
  const trimmed = hash.trim().replace(/^#/, '');
  if (!/^os[-:&]/i.test(trimmed)) return null;

  // Normalize `#os-mode=cutout&...` or `#os:mode=cutout&...` or shorthand `#os-cutout&...`
  const body = trimmed.replace(/^os[-:&]/i, '');
  if (!body) return null;

  const out = {};
  const tokens = body.split('&').filter(Boolean);
  for (const token of tokens) {
    const eqIdx = token.indexOf('=');
    if (eqIdx === -1) {
      const bare = decodeURIComponent(token).trim().toLowerCase().replace(/^os-/, '');
      if (VALID_IMAGE_FRAME_MODES.has(bare)) {
        out.mode = bare;
      }
      continue;
    }
    const rawKey = decodeURIComponent(token.slice(0, eqIdx)).trim().toLowerCase().replace(/^os-/, '');
    const rawVal = decodeURIComponent(token.slice(eqIdx + 1)).trim();
    if (!rawKey || !rawVal) continue;

    switch (rawKey) {
      case 'mode':
        out.mode = rawVal.toLowerCase();
        break;
      case 'blend':
        out.blend = rawVal.toLowerCase();
        break;
      case 'inset':
        out.inset = rawVal;
        break;
      case 'radius':
      case 'round':
        out.radius = rawVal;
        break;
      case 'zoom':
      case 'scale':
        out.zoom = rawVal;
        break;
      case 'tx':
        out.tx = rawVal;
        break;
      case 'ty':
        out.ty = rawVal;
        break;
      case 'contrast':
        out.contrast = rawVal;
        break;
      case 'brightness':
        out.brightness = rawVal;
        break;
      case 'levels': {
        const pair = rawVal.split(',').map((s) => parseFiniteNumber(s));
        if (pair[0] !== null) out.contrast = pair[0];
        if (pair.length > 1 && pair[1] !== null) out.brightness = pair[1];
        break;
      }
      case 'feather':
      case 'feather_bottom':
      case 'feather-bottom':
        out.feather_bottom = rawVal;
        break;
      default:
        break;
    }
  }

  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Normalize and canonicalize an `image_frame` object into deterministic key order.
 * Throws when `strict` is true and any field is out of range; otherwise drops invalid
 * fields and returns `undefined` if empty.
 */
export function normalizeImageFrame(rawFrame, { id = '<item>', strict = false } = {}) {
  if (rawFrame === undefined || rawFrame === null) return undefined;
  if (typeof rawFrame !== 'object' || Array.isArray(rawFrame)) {
    if (strict) throw new Error(`Invalid image_frame for ${id}: expected an object`);
    return undefined;
  }

  const candidate = {};

  if (rawFrame.mode !== undefined && rawFrame.mode !== null && String(rawFrame.mode).trim() !== '') {
    const mode = String(rawFrame.mode).trim().toLowerCase();
    if (!VALID_IMAGE_FRAME_MODES.has(mode)) {
      if (strict) {
        throw new Error(
          `Invalid image_frame.mode "${rawFrame.mode}" for ${id} (expected one of: ${[...VALID_IMAGE_FRAME_MODES].join(', ')})`
        );
      }
    } else {
      candidate.mode = mode;
    }
  }

  if (rawFrame.blend !== undefined && rawFrame.blend !== null && String(rawFrame.blend).trim() !== '') {
    const blend = String(rawFrame.blend).trim().toLowerCase();
    if (!VALID_IMAGE_FRAME_BLENDS.has(blend)) {
      if (strict) {
        throw new Error(`Invalid image_frame.blend "${rawFrame.blend}" for ${id} (expected multiply or normal)`);
      }
    } else {
      candidate.blend = blend;
    }
  }

  if (rawFrame.inset !== undefined && rawFrame.inset !== null && String(rawFrame.inset).trim() !== '') {
    const tuple = parseInsetTuple(rawFrame.inset);
    if (!tuple) {
      if (strict) throw new Error(`Invalid image_frame.inset "${rawFrame.inset}" for ${id}`);
    } else if (tuple.some((n) => n !== 0)) {
      candidate.inset = formatInsetTuple(tuple);
    }
  }

  if (rawFrame.radius !== undefined && rawFrame.radius !== null && String(rawFrame.radius).trim() !== '') {
    const num = parseFiniteNumber(rawFrame.radius);
    if (num === null || num < 0 || num > 64) {
      if (strict) throw new Error(`Invalid image_frame.radius "${rawFrame.radius}" for ${id} (expected 0..64 px)`);
    } else if (num > 0) {
      candidate.radius = round2(num);
    }
  }

  if (rawFrame.zoom !== undefined && rawFrame.zoom !== null && String(rawFrame.zoom).trim() !== '') {
    const num = parseFiniteNumber(rawFrame.zoom);
    if (num === null || num < 0.25 || num > 4) {
      if (strict) throw new Error(`Invalid image_frame.zoom "${rawFrame.zoom}" for ${id} (expected 0.25..4)`);
    } else if (Math.abs(num - 1) >= 0.005) {
      candidate.zoom = round2(num);
    }
  }

  for (const axis of ['tx', 'ty']) {
    if (rawFrame[axis] !== undefined && rawFrame[axis] !== null && String(rawFrame[axis]).trim() !== '') {
      const num = parseFiniteNumber(rawFrame[axis]);
      if (num === null || num < -100 || num > 100) {
        if (strict) throw new Error(`Invalid image_frame.${axis} "${rawFrame[axis]}" for ${id} (expected -100..100)`);
      } else if (Math.abs(num) >= 0.05) {
        candidate[axis] = round2(num);
      }
    }
  }

  for (const tone of ['contrast', 'brightness']) {
    if (rawFrame[tone] !== undefined && rawFrame[tone] !== null && String(rawFrame[tone]).trim() !== '') {
      const num = parseFiniteNumber(rawFrame[tone]);
      if (num === null || num < 0.5 || num > 2.5) {
        if (strict) throw new Error(`Invalid image_frame.${tone} "${rawFrame[tone]}" for ${id} (expected 0.5..2.5)`);
      } else if (Math.abs(num - 1) >= 0.005) {
        candidate[tone] = round2(num);
      }
    }
  }

  if (
    rawFrame.feather_bottom !== undefined &&
    rawFrame.feather_bottom !== null &&
    String(rawFrame.feather_bottom).trim() !== ''
  ) {
    const num = parseFiniteNumber(rawFrame.feather_bottom);
    if (num === null || num <= 0 || num > 60) {
      if (strict) {
        throw new Error(`Invalid image_frame.feather_bottom "${rawFrame.feather_bottom}" for ${id} (expected 0..60)`);
      }
    } else {
      candidate.feather_bottom = round2(num);
    }
  }

  // Default mode to 'cutout' when inset or feather_bottom is configured without an explicit mode
  if (!candidate.mode && (candidate.inset || candidate.feather_bottom)) {
    candidate.mode = 'cutout';
  }

  const ordered = {};
  for (const key of FRAME_KEY_ORDER) {
    if (Object.prototype.hasOwnProperty.call(candidate, key)) {
      ordered[key] = candidate[key];
    }
  }

  return Object.keys(ordered).length > 0 ? ordered : undefined;
}

/**
 * Extract `#os-*` art-direction fragment from `rawImageUrl` (if present), return the
 * clean hotlink `imageUrl` (without `#os-*`) and the merged canonical `imageFrame`.
 */
export function extractImageUrlAndFrame(rawImageUrl, explicitFrame = undefined, { id = '<item>', strict = false } = {}) {
  if (rawImageUrl === null || rawImageUrl === undefined) {
    return { imageUrl: null, imageFrame: undefined };
  }
  const text = String(rawImageUrl).trim();
  if (!text) {
    return { imageUrl: null, imageFrame: undefined };
  }

  let cleanUrl = text;
  let fragmentFrame = null;
  const hashIdx = text.indexOf('#');
  if (hashIdx !== -1) {
    const hash = text.slice(hashIdx);
    const parsedFrag = parseOsImageFragment(hash);
    if (parsedFrag) {
      cleanUrl = text.slice(0, hashIdx);
      fragmentFrame = parsedFrag;
    }
  }

  const mergedRaw =
    fragmentFrame || explicitFrame
      ? { ...(fragmentFrame || {}), ...(explicitFrame && typeof explicitFrame === 'object' ? explicitFrame : {}) }
      : undefined;

  const imageFrame = normalizeImageFrame(mergedRaw, { id, strict });
  return { imageUrl: cleanUrl, imageFrame };
}

/**
 * Validate a stored `image_frame` object in `data/onstandby.json` (strict schema & key order).
 */
export function validateImageFrameObject(frame, id = '<item>') {
  const errors = [];
  if (!frame || typeof frame !== 'object' || Array.isArray(frame)) {
    return [`${id}: image_frame must be a non-empty object`];
  }
  const keys = Object.keys(frame);
  if (keys.length === 0) {
    return [`${id}: image_frame must not be empty (omit key when unused)`];
  }
  const unknown = keys.filter((k) => !FRAME_KEY_ORDER.includes(k));
  if (unknown.length > 0) {
    errors.push(`${id}: unknown image_frame key(s): ${unknown.join(', ')}`);
  }
  const expectedOrder = FRAME_KEY_ORDER.filter((k) => keys.includes(k));
  if (JSON.stringify(keys) !== JSON.stringify(expectedOrder)) {
    errors.push(`${id}: image_frame keys must appear in order [${expectedOrder.join(', ')}]; got [${keys.join(', ')}]`);
  }
  try {
    normalizeImageFrame(frame, { id, strict: true });
  } catch (err) {
    errors.push(err.message);
  }
  return errors;
}
