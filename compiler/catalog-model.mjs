import { extractImageUrlAndFrame, parseInsetTuple } from './image-frame.mjs';

const TRACKING_PARAM_PREFIXES = ['utm_', 'fbclid', 'gclid', 'mc_cid', 'mc_eid', 'ref', 'ref_', 'variant', 'srsltid'];

const CATEGORY_META = Object.freeze({
  'Desk & Peripherals': { slug: 'desk', shortLabel: 'Desk' },
  'Hi-Fi Audio': { slug: 'hifi', shortLabel: 'Hi-Fi' },
  'Office & Home': { slug: 'office', shortLabel: 'Office' },
});

const STATUS_META = Object.freeze({
  open: { slug: 'standby', label: 'Standby' },
  owned: { slug: 'rotation', label: 'In Rotation' },
  archived: { slug: 'archived', label: 'Archived' },
});

const VALID_IMAGE_BACKDROPS = new Set(['white', 'cool-white', 'light-grey', 'mid-grey']);

export function stripEmDashes(value, replacement = ', ') {
  return String(value ?? '')
    .replace(/\s*\u2014\s*/g, replacement)
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function mapToOsId(rawId) {
  const str = String(rawId ?? '').trim().toLowerCase();
  if (/^os-\d{3,}$/.test(str)) return str;
  const legacy = str.match(/^ss-(\d{3,})$/);
  if (legacy) return `os-${legacy[1]}`;
  return str;
}

export function buildMonogram(brand, category) {
  const src = String(brand || category || 'OS').trim();
  const clean = src.replace(/[^a-zA-Z0-9\s-]/g, ' ').trim();
  if (!clean) return 'OS';
  const words = clean.split(/[\s-]+/).filter(Boolean);
  if (words.length === 1) {
    return words[0].slice(0, 3).toUpperCase();
  }
  if (words.length === 2 && words[0].length <= 2 && words[1].length <= 2) {
    return `${words[0]}${words[1]}`.toUpperCase();
  }
  return words
    .slice(0, 3)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

/**
 * Strip quantity/cart reminders and em-dash suffixes from primary object titles,
 * returning both the clean gallery title and any extracted spec chips for the drawer.
 */
export function normalizeTitle(rawTitle) {
  let title = String(rawTitle ?? '').trim();
  const extractedChips = [];

  // Extract parenthetical quantity / packaging reminders like "(1 Pair / 2 Speakers)", "(1 Unit)", "(1 Cable)"
  const qtyPattern = /\s*\(((?:1\s+(?:pair|unit|cable)|(?:\d+\s+(?:speakers|stands|cables|units)))[^)]*)\)/gi;
  title = title.replace(qtyPattern, (_m, inner) => {
    const cleaned = stripEmDashes(inner, ' - ').replace(/\u2013/g, '-').trim();
    if (cleaned) extractedChips.push(cleaned);
    return '';
  });

  // Remove stylized phonetic duplicate parentheticals like "(k•no•b•1)"
  title = title.replace(/\s*\([^)]*[•·][^)]*\)/g, '');

  // Handle em-dash subtitle suffixes (e.g., "Creator Micro 2 Pro — Agent Bundle (Black, Silent)")
  if (title.includes('\u2014')) {
    const parts = title.split(/\s*\u2014\s*/).filter(Boolean);
    const base = parts[0].trim();
    const rest = parts.slice(1).join(': ').trim();

    if (/^basic module\b/i.test(rest)) {
      // e.g., "Basic Module 1 (BM1, 236–252 cm)" -> move module detail to spec chips
      extractedChips.push(rest.replace(/\u2013/g, '-'));
      title = base;
    } else if (rest) {
      // Extract trailing finish/switch parenthetical from subtitle into chips
      const subClean = rest.replace(/\s*\(([^)]+)\)\s*$/, (_m, detail) => {
        for (const piece of detail.split(',')) {
          const t = piece.trim();
          if (t) extractedChips.push(t);
        }
        return '';
      });
      title = subClean ? `${base}: ${subClean.trim()}` : base;
    } else {
      title = base;
    }
  }

  // Clean quotation marks and hyphen edition subtitles (e.g., 'o-ii studio "The Incense Burner" - Edition 01')
  title = title
    .replace(/"([^"]+)"/g, '$1')
    .replace(/\s+-\s+(Edition\s+\w+)$/i, ' · $1')
    .replace(/\u2013/g, '-')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return { displayTitle: title, extractedChips };
}

/**
 * Determine if an item represents an undecided multi-brand comparison
 * (e.g., "e.g., SVS SoundPath or AudioQuest Black Lab" or "Mechcables / DogeMods / Space Cables").
 */
export function isMultiBrandComparison(item) {
  const combined = `${item.title || ''} ${item.specs || ''} ${item.notes || ''}`;
  if (
    /^comparing\b/i.test(String(item.notes || '').trim()) ||
    /\be\.g\.,?\s+/i.test(item.specs || '') ||
    /\be\.g\.,?\s+/i.test(item.notes || '')
  ) {
    return true;
  }
  if (/^[A-Z][\w.-]+(?:\s+[A-Z][\w.-]+)?\s*\/\s*[A-Z][\w.-]+(?:\s+[A-Z][\w.-]+)?\s*\/\s*[A-Z][\w.-]+/.test(String(item.specs || '').trim())) {
    return true;
  }
  if (/\b(?:or)\b/i.test(item.specs || '') && /\be\.g\./i.test(combined)) {
    return true;
  }
  return false;
}

/**
 * Normalize outbound product URLs:
 * - Suppress completely for undecided multi-brand comparisons.
 * - Strip tracking and Shopify variant query params.
 * - Rewrite checkout-funnel URLs (/buy.html, /shop/buy-home/...) to canonical product overviews.
 */
export function normalizeOutboundLink(item) {
  if (isMultiBrandComparison(item)) {
    return { outboundUrl: null, outboundDomain: null };
  }

  const rawUrl = typeof item.url === 'string' ? item.url.trim() : '';
  if (!rawUrl) {
    return { outboundUrl: null, outboundDomain: null };
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { outboundUrl: null, outboundDomain: null };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { outboundUrl: null, outboundDomain: null };
  }

  // Strip tracking & Shopify variant params
  for (const key of [...parsed.searchParams.keys()]) {
    const lower = key.toLowerCase();
    if (TRACKING_PARAM_PREFIXES.some((prefix) => lower === prefix || lower.startsWith(prefix))) {
      parsed.searchParams.delete(key);
    }
  }

  // Rewrite checkout-funnel paths to canonical product overview pages
  const host = parsed.hostname.toLowerCase();
  if (/\/buy\.html$/i.test(parsed.pathname)) {
    parsed.pathname = parsed.pathname.replace(/\/buy\.html$/i, '.html');
  } else if (host.endsWith('apple.com') && /^\/shop\/buy-[^/]+\/([^/]+)(?:\/.*)?$/i.test(parsed.pathname)) {
    const match = parsed.pathname.match(/^\/shop\/buy-[^/]+\/([^/]+)(?:\/.*)?$/i);
    if (match && match[1]) {
      parsed.pathname = `/${match[1]}/`;
    }
  }

  const outboundUrl = parsed.toString();
  const outboundDomain = host.replace(/^www\./, '');
  return { outboundUrl, outboundDomain };
}

/**
 * Determine if an item is commodity cabling/wiring or system accessory that belongs
 * tucked under the "Show cabling & accessories" toggle and cross-linked on parent items.
 */
export function detectAccessory(item) {
  if (typeof item.is_accessory === 'boolean') return item.is_accessory;
  const text = `${item.title || ''} ${item.specs || ''} ${item.notes || ''}`.toLowerCase();
  if (/\b(push-pull cable|rca-rca cables?)\b/i.test(String(item.title || ''))) return true;
  return /\b(speaker wire|speaker cables?|subwoofer cable|coaxial cable|keyboard cable|coiled usb-c|rca subwoofer|system cabling)\b/.test(
    text
  );
}

/**
 * Parse an estimated USD price range (e.g., "~$78–$120" or "~$1,299–$1,699") from notes
 * when exact price_usd is null, for accurate filter-reactive cost breakdowns.
 */
export function parsePriceRange(item) {
  if (typeof item.price_usd === 'number' && Number.isFinite(item.price_usd)) {
    return null;
  }
  const notes = String(item.notes || '').trim();
  const rangeMatch = notes.match(
    /~?\s*\$(\d[\d,]*(?:\.\d{2})?)\s*[\u2013-]\s*\$?(\d[\d,]*(?:\.\d{2})?)/
  );
  if (!rangeMatch) return null;
  const min = Number(rangeMatch[1].replace(/,/g, ''));
  const max = Number(rangeMatch[2].replace(/,/g, ''));
  if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max < min) {
    return null;
  }
  return { min, max };
}

/**
 * Format clean gallery prices: "$599", "~$2,500", "~$65-$110", or null (never "Price TBD" or "—").
 */
export function formatDisplayPrice(item) {
  const notes = String(item.notes || '').trim();
  const isApproxNote = /^approximate\b/i.test(notes) || /~+\s*\$/.test(notes);

  if (typeof item.price_usd === 'number' && Number.isFinite(item.price_usd)) {
    const rounded = isApproxNote ? Math.round(item.price_usd) : item.price_usd;
    const isWhole = Math.abs(rounded - Math.round(rounded)) < 0.005;
    const formatted = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: isWhole ? 0 : 2,
      maximumFractionDigits: isWhole ? 0 : 2,
    }).format(rounded);
    return isApproxNote ? `~${formatted}` : formatted;
  }

  // Extract clean price range estimate from notes (e.g., "~$65–$110" or "~$1,299–$1,699")
  const rangeMatch = notes.match(/~?\s*\$\d[\d,]*(?:\.\d{2})?(?:\s*[\u2013-]\s*\$?\d[\d,]*(?:\.\d{2})?)?/);
  if (rangeMatch) {
    return rangeMatch[0]
      .replace(/\s*\u2013\s*/g, '-')
      .replace(/\s*-\s*/g, '-')
      .replace(/\s+/g, '');
  }

  return null;
}

/**
 * Strip internal migration scraps ("Checked in Google Keep", duplicate "Approximate (~$...)" notes)
 * and price ranges already promoted to displayPrice.
 */
export function sanitizeNotes(rawNotes, item, displayPrice) {
  let note = stripEmDashes(String(rawNotes || ''), ', ');
  if (!note) return '';

  // Remove "(checked in Google Keep)" or standalone "Checked in Google Keep"
  note = note.replace(/\s*\(\s*checked in google keep\s*\)/gi, '');
  note = note.replace(/^checked in google keep\.?$/gi, '');
  note = note.replace(/\bchecked in google keep\.?/gi, '');

  // Remove duplicate "Approximate (~$...)" and price ranges when price is already shown
  if (displayPrice) {
    note = note.replace(/^approximate\s*\([^)]*\)\.?$/gi, '');
    note = note.replace(
      /\s*\(\s*~?\s*\$\d[\d,]*(?:\.\d{2})?(?:\s*[\u2013-]\s*\$?\d[\d,]*(?:\.\d{2})?)?\s*\)/gi,
      ''
    );
    note = note.replace(/^~?\s*\$\d[\d,]*(?:\.\d{2})?(?:\s*[\u2013-]\s*\$?\d[\d,]*(?:\.\d{2})?)?\s*/i, '');
    if (/^depending on\b/i.test(note)) {
      note = note.replace(/^depending on\s+/i, 'Varies by ');
    }
  }

  note = note
    .replace(/\u2013/g, '-')
    .replace(/^[\s,;:-]+|[\s,;:-]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return note;
}

/**
 * Split raw specification text into crisp scannable tokens/pills for the inspection drawer.
 */
export function tokenizeSpecs(rawSpecs, extractedChips = []) {
  const tokens = [];
  const seen = new Set();

  const pushToken = (val) => {
    const cleaned = stripEmDashes(val, ': ')
      .replace(/\u2013/g, '-')
      .replace(/^e\.g\.,?\s*/i, 'Examples: ')
      .replace(/\s{2,}/g, ' ')
      .trim();
    if (!cleaned) return;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      tokens.push(cleaned);
    }
  };

  for (const chip of extractedChips) {
    pushToken(chip);
  }

  const raw = String(rawSpecs || '').trim();
  if (raw) {
    // Strip leading multi-brand prefix separated by em-dash into its own chip, then split comma/semicolon lists
    const dashSections = raw.split(/\s*\u2014\s*/);
    for (const section of dashSections) {
      for (const piece of section.split(/[;,]/)) {
        pushToken(piece);
      }
    }
  }

  return tokens;
}

function stripLeadingBrand(title, brand) {
  const cleanTitle = String(title || '').trim();
  const cleanBrand = String(brand || '').trim();
  if (!cleanBrand || cleanTitle.length <= cleanBrand.length + 2) return cleanTitle;
  const escaped = cleanBrand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = cleanTitle.match(new RegExp(`^${escaped}\\s+(.+)$`, 'i'));
  if (match && match[1] && match[1].trim().length >= 3) {
    return match[1].trim();
  }
  return cleanTitle;
}

/**
 * Build bidirectional pairing links when an item's specs or notes reference another catalog item
 * (e.g., "for Work Louder Knob1", "for KEF R3 Meta", "for Audiolab 6000CDT", "to KEF KC62").
 */
function attachCrossLinks(normalizedItems) {
  const matchers = normalizedItems.map((item) => {
    const aliases = new Set();
    const fullLower = item.fullTitle.toLowerCase();
    const strippedParen = fullLower.replace(/\s*\([^)]*\)/g, '').trim();
    aliases.add(fullLower);
    if (strippedParen.length >= 4) aliases.add(strippedParen);

    const brandLower = item.brand.toLowerCase();
    const shortLower = item.displayTitle.replace(/\s*\([^)]*\)/g, '').trim().toLowerCase();
    if (shortLower.length >= 4) aliases.add(shortLower);

    // Add "brand + first model token" (e.g., "kef kc62", "kef r3", "audiolab 6000cdt")
    const firstModelToken = shortLower.split(/\s+/)[0] || '';
    if (brandLower && firstModelToken && /\d/.test(firstModelToken)) {
      aliases.add(`${brandLower} ${firstModelToken}`);
    }

    return { osId: item.osId, aliases: [...aliases].filter((a) => a.length >= 4) };
  });

  const linkMap = new Map(normalizedItems.map((it) => [it.osId, new Set()]));

  for (const item of normalizedItems) {
    const haystack = `${item.rawSpecs} ${item.rawNotes}`.toLowerCase();
    for (const candidate of matchers) {
      if (candidate.osId === item.osId) continue;
      if (candidate.aliases.some((alias) => haystack.includes(alias))) {
        linkMap.get(item.osId).add(candidate.osId);
        linkMap.get(candidate.osId).add(item.osId);
      }
    }
  }

  return normalizedItems.map((item) => ({
    ...item,
    relatedIds: [...linkMap.get(item.osId)].sort(),
  }));
}

export function buildCatalogViewModel(rawPayload) {
  const rawItems = Array.isArray(rawPayload?.items) ? rawPayload.items : [];

  const preliminary = rawItems.map((item) => {
    const osId = mapToOsId(item.id);
    const legacyId = /^os-\d{3,}$/.test(osId) ? osId.replace(/^os-/, 'ss-') : String(item.id || '').trim().toLowerCase();
    const { displayTitle: fullTitle, extractedChips } = normalizeTitle(item.title);
    const brand = stripEmDashes(item.brand || '', ' ');
    const displayTitle = stripLeadingBrand(fullTitle, brand);
    const catInfo = CATEGORY_META[item.category] || {
      slug: String(item.category || 'other')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, ''),
      shortLabel: String(item.category || 'Other'),
    };
    const statusInfo = STATUS_META[item.status] || { slug: 'standby', label: 'Standby' };
    const priceRange = parsePriceRange(item);
    const displayPrice = formatDisplayPrice(item);
    const { outboundUrl, outboundDomain } = normalizeOutboundLink(item);
    const specTokens = tokenizeSpecs(item.specs, extractedChips);
    const sanitizedNotes = sanitizeNotes(item.notes, item, displayPrice);
    const isAccessory = detectAccessory(item);
    const backdrop = VALID_IMAGE_BACKDROPS.has(item.image_backdrop) ? item.image_backdrop : null;
    const { imageUrl: rawCleanImageUrl, imageFrame: parsedFrame } = extractImageUrlAndFrame(
      item.image_url,
      item.image_frame,
      { id: osId }
    );
    const imageUrl =
      typeof rawCleanImageUrl === 'string' && /^https:\/\//i.test(rawCleanImageUrl) ? rawCleanImageUrl : null;
    const isPackshot = item.is_packshot !== false;
    const frameMode = parsedFrame?.mode || (isPackshot ? 'packshot' : 'alpha');
    const frameBlend =
      parsedFrame?.blend ||
      (frameMode === 'alpha' || frameMode === 'mat'
        ? 'normal'
        : frameMode === 'packshot'
          ? 'multiply'
          : isPackshot
            ? 'multiply'
            : 'normal');
    const insetTuple = parsedFrame?.inset ? parseInsetTuple(parsedFrame.inset) : null;
    const hasFramingOverride = Boolean(
      parsedFrame &&
        (parsedFrame.mode === 'cutout' ||
          parsedFrame.mode === 'mat' ||
          parsedFrame.inset ||
          parsedFrame.zoom ||
          parsedFrame.tx ||
          parsedFrame.ty ||
          parsedFrame.feather_bottom)
    );
    const imageFrame = imageUrl
      ? {
          mode: frameMode,
          blend: frameBlend,
          inset: parsedFrame?.inset || null,
          insetBottom: insetTuple ? insetTuple[2] : 0,
          radius: parsedFrame?.radius || 0,
          zoom: parsedFrame?.zoom || 1,
          tx: parsedFrame?.tx || 0,
          ty: parsedFrame?.ty || 0,
          contrast: parsedFrame?.contrast || null,
          brightness: parsedFrame?.brightness || null,
          featherBottom: parsedFrame?.feather_bottom || 0,
          hasLevels: Boolean(parsedFrame?.contrast || parsedFrame?.brightness),
          hasFramingOverride,
        }
      : null;

    const rawFocus = item.image_focus && typeof item.image_focus === 'object' ? item.image_focus : null;
    const focusPosition =
      rawFocus && typeof rawFocus.position === 'string' && /^\d+(?:\.\d+)?%\s+\d+(?:\.\d+)?%$/.test(rawFocus.position.trim())
        ? rawFocus.position.trim()
        : null;
    const focusShiftX =
      rawFocus && Array.isArray(rawFocus.shift) && typeof rawFocus.shift[0] === 'number' && Number.isFinite(rawFocus.shift[0])
        ? rawFocus.shift[0]
        : 0;
    const focusShiftY =
      rawFocus && Array.isArray(rawFocus.shift) && typeof rawFocus.shift[1] === 'number' && Number.isFinite(rawFocus.shift[1])
        ? rawFocus.shift[1]
        : 0;
    const imageFocus =
      !hasFramingOverride && (focusPosition || focusShiftX !== 0 || focusShiftY !== 0)
        ? { position: focusPosition, shiftX: focusShiftX, shiftY: focusShiftY }
        : null;

    return {
      osId,
      legacyId,
      displayTitle,
      fullTitle,
      brand,
      monogram: buildMonogram(brand, item.category),
      category: item.category,
      categorySlug: catInfo.slug,
      categoryShort: catInfo.shortLabel,
      status: item.status,
      statusSlug: statusInfo.slug,
      statusLabel: statusInfo.label,
      isInRotation: item.status === 'owned',
      priceUsd: typeof item.price_usd === 'number' && Number.isFinite(item.price_usd) ? item.price_usd : null,
      priceRange,
      displayPrice,
      specTokens,
      sanitizedNotes,
      outboundUrl,
      outboundDomain,
      imageUrl,
      isPackshot,
      imageBackdrop: backdrop,
      imageFrame,
      imageFocus,
      isAccessory,
      rawSpecs: String(item.specs || ''),
      rawNotes: String(item.notes || ''),
      searchIndex: [
        osId,
        displayTitle,
        fullTitle,
        brand,
        item.category,
        catInfo.shortLabel,
        statusInfo.label,
        specTokens.join(' '),
        sanitizedNotes,
        outboundDomain || '',
      ]
        .join(' ')
        .toLowerCase(),
    };
  });

  const withLinks = attachCrossLinks(preliminary).map(({ rawSpecs, rawNotes, ...pub }) => pub);
  return withLinks;
}

export function formatUsd(amount) {
  const num = Number.isFinite(amount) ? amount : 0;
  const isWhole = Math.abs(num - Math.round(num)) < 0.005;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: isWhole ? 0 : 2,
  }).format(isWhole ? Math.round(num) : num);
}

function formatUsdRange(min, max) {
  return `${formatUsd(Math.round(min))}-${formatUsd(Math.round(max))}`;
}

function summarizeCostGroup(list) {
  let exactTotal = 0;
  let exactCount = 0;
  let rangeMin = 0;
  let rangeMax = 0;
  let rangeCount = 0;

  for (const it of list) {
    if (typeof it.priceUsd === 'number' && Number.isFinite(it.priceUsd)) {
      exactTotal += it.priceUsd;
      exactCount += 1;
    } else if (it.priceRange && typeof it.priceRange.min === 'number' && typeof it.priceRange.max === 'number') {
      rangeMin += it.priceRange.min;
      rangeMax += it.priceRange.max;
      rangeCount += 1;
    }
  }

  return {
    count: list.length,
    exactTotal: Math.round(exactTotal * 100) / 100,
    exactCount,
    rangeMin: Math.round(rangeMin * 100) / 100,
    rangeMax: Math.round(rangeMax * 100) / 100,
    rangeCount,
    unpricedCount: list.length - exactCount - rangeCount,
  };
}

/**
 * Compute the 3-cell Swiss cost breakdown strip for the active category, status, and accessory filters.
 */
export function computeCostBreakdown(items, { category = 'all', status = 'all', showAccessories = false } = {}) {
  const scopePool = items.filter((it) => {
    if (!showAccessories && it.isAccessory) return false;
    if (category !== 'all' && it.categorySlug !== category) return false;
    return true;
  });

  const standby = summarizeCostGroup(scopePool.filter((it) => it.statusSlug === 'standby'));
  const rotation = summarizeCostGroup(scopePool.filter((it) => it.statusSlug === 'rotation'));
  const all = summarizeCostGroup(scopePool);

  if (status === 'standby') {
    const quotedCount = standby.exactCount + standby.rangeCount;
    const rangeMeta =
      standby.rangeCount > 0
        ? `${standby.rangeCount} range-quoted ${standby.rangeCount === 1 ? 'item' : 'items'}`
        : 'No range estimates';
    const projectedValue =
      standby.rangeCount > 0
        ? `~${formatUsdRange(standby.exactTotal + standby.rangeMin, standby.exactTotal + standby.rangeMax)}`
        : formatUsd(standby.exactTotal);
    const projectedMeta =
      standby.unpricedCount > 0
        ? `${quotedCount} of ${standby.count} quoted · ${standby.unpricedCount} unpriced`
        : `${quotedCount} of ${standby.count} quoted`;

    return [
      {
        label: 'Standby Known',
        led: false,
        value: formatUsd(standby.exactTotal),
        meta: `${standby.exactCount} of ${standby.count} priced`,
      },
      {
        label: 'Est. Ranges',
        led: false,
        value: standby.rangeCount > 0 ? `+${formatUsdRange(standby.rangeMin, standby.rangeMax)}` : '$0',
        meta: rangeMeta,
      },
      {
        label: 'Projected Standby',
        led: false,
        value: projectedValue,
        meta: projectedMeta,
      },
    ];
  }

  if (status === 'rotation') {
    const sharePct = all.exactTotal > 0 ? `${((rotation.exactTotal / all.exactTotal) * 100).toFixed(1)}%` : '0%';
    const coverageMeta =
      rotation.count === 0
        ? 'No items in view'
        : rotation.unpricedCount > 0
          ? `${rotation.unpricedCount} unpriced ${rotation.unpricedCount === 1 ? 'item' : 'items'}`
          : 'All items priced';

    return [
      {
        label: 'In Rotation Known',
        led: true,
        value: formatUsd(rotation.exactTotal),
        meta: `${rotation.exactCount} of ${rotation.count} priced`,
      },
      {
        label: 'Share of Known',
        led: false,
        value: sharePct,
        meta: `of ${formatUsd(all.exactTotal)} total known`,
      },
      {
        label: 'Priced Coverage',
        led: false,
        value: `${rotation.exactCount} of ${rotation.count}`,
        meta: coverageMeta,
      },
    ];
  }

  const standbyMeta =
    standby.rangeCount > 0
      ? `${standby.exactCount} of ${standby.count} priced · +${formatUsdRange(standby.rangeMin, standby.rangeMax)} est.`
      : `${standby.exactCount} of ${standby.count} priced`;
  const rotationMeta =
    rotation.rangeCount > 0
      ? `${rotation.exactCount} of ${rotation.count} priced · +${formatUsdRange(rotation.rangeMin, rotation.rangeMax)} est.`
      : `${rotation.exactCount} of ${rotation.count} priced`;
  const totalMeta =
    all.rangeCount > 0
      ? `${all.exactCount} of ${all.count} priced · Projected ~${formatUsdRange(all.exactTotal + all.rangeMin, all.exactTotal + all.rangeMax)}`
      : `${all.exactCount} of ${all.count} priced`;

  return [
    {
      label: 'On Standby',
      led: false,
      value: formatUsd(standby.exactTotal),
      meta: standbyMeta,
    },
    {
      label: 'In Rotation',
      led: true,
      value: formatUsd(rotation.exactTotal),
      meta: rotationMeta,
    },
    {
      label: 'Total Known',
      led: false,
      value: formatUsd(all.exactTotal),
      meta: totalMeta,
    },
  ];
}

