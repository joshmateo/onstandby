#!/usr/bin/env node
/**
 * Tier 1 Executable Catalog, Copy, Cost-HUD & Grid Guardrail Gate (`npm run verify:catalog` / `npm run check`).
 *
 * Enforces promoted lessons across `data/onstandby.json`, `dist/index.html`, and `dist/styles/main.css`:
 *  1. Data & Link Integrity: canonical `os-###` IDs (zero `ss-###`), non-empty `https://` product `url`
 *     free of `/collections/`, generic `/category/` browse pages, `/search`, `/buy` checkout funnels,
 *     and `?variant=` / `utm_*` tracking params, plus 3+ comma-separated attributes in `specs`.
 *  2. Editorial Copy & Default-Hidden Cost HUD: zero em-dashes (`—`), zero ERP provenance banners
 *     (`Source Sheet`, `Last Synced`, `Schema Contract`), zero Keep migration scraps, zero quantity
 *     parentheticals in `title`, and `<dl id="cost-breakdown">` rendered with `hidden` +
 *     `aria-hidden="true"` in static HTML alongside `[hidden]{display:none!important}` in CSS.
 *  3. Grid & Outer-Well CSS Guardrails: zero `padding: 0` or `--well-pad: 0` on `.object-well` /
 *     `.inspect-well`, zero non-mat `object-fit: cover`, and zero combined `filter` +
 *     `mix-blend-mode: multiply` on the same CSS rule.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validateCatalogDocument } from './sync-from-sheet.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const CANONICAL_OS_ID_RE = /^os-\d{3,}$/;
const DISALLOWED_QUERY_PARAM_PREFIXES = ['variant', 'utm_', 'fbclid', 'gclid', 'mc_cid', 'mc_eid', 'srsltid', 'ref', 'ref_'];
const ERP_PROVENANCE_RE = /\b(?:Source\s+Sheet|Last\s+Synced|Schema\s+Contract)\b/i;
const KEEP_MIGRATION_SCRAP_RE = /(?:\bImported\s+from\s+Keep\b|\bGoogle\s+Keep\b|^\s*\[[xX ]\]\s+)/m;
const QUANTITY_TITLE_PAREN_RE =
  /\(\s*(?:(?:1\s+(?:pair|unit|cable|set))|(?:\d+\s*(?:x|pack|pcs|speakers|stands|cables|units))|(?:x\s*\d+)|(?:pair|set\s+of\s+\d+|qty\s*\d+))\b[^)]*\)/i;

/**
 * Inspect a catalog item's `url` for Tier 1 link-hygiene violations.
 * Returns a human-readable violation string, or `null` when clean.
 */
export function inspectProductUrlHygiene(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return 'url must be a non-empty https:// URL';
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return `malformed URL "${rawUrl}"`;
  }
  if (parsed.protocol !== 'https:') {
    return `url must use https:// (got "${parsed.protocol}")`;
  }

  const pathname = parsed.pathname;
  if (/\/collections(?:\/|$)/i.test(pathname)) {
    return `url contains Shopify collection browse path "${pathname}" (use canonical /products/<handle>)`;
  }
  if (/\/search(?:\/|$)/i.test(pathname)) {
    return `url points to a search page "${pathname}"`;
  }
  if (/\/buy(?:\.html)?(?:\/|$)|\/shop\/buy-/i.test(pathname)) {
    return `url points to a checkout/buy funnel "${pathname}" (use canonical product overview URL)`;
  }
  // Reject generic `/category/<slug>` browse indexes while permitting product detail files under `/category/products/<sku>.php`
  if (/\/category(?:\/|$)/i.test(pathname) && !/\/category\/products\/[^/]+\.(?:php|html?)$/i.test(pathname)) {
    return `url points to a category index "${pathname}"`;
  }

  for (const key of parsed.searchParams.keys()) {
    const lower = key.toLowerCase();
    if (DISALLOWED_QUERY_PARAM_PREFIXES.some((p) => lower === p || lower.startsWith(p))) {
      return `url contains disallowed tracking/variant query parameter "${key}"`;
    }
  }
  return null;
}

export function findCssWellGuardrailViolations(compiledCss) {
  const errors = [];
  const cleaned = String(compiledCss || '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of cleaned.matchAll(/([^{}@][^{}]*)\{([^{}]*)\}/g)) {
    const selectors = m[1].split(',').map((s) => s.trim()).filter(Boolean);
    const body = m[2];

    const targetsOuterWell = selectors.some((s) =>
      /^\.(?:object-well|inspect-well)(?:--[a-z0-9-]+)?$/.test(s)
    );
    if (targetsOuterWell) {
      if (/(?:^|[;{])\s*padding(?:-[a-z-]+)?\s*:\s*0(?:px|rem|em|%)?\s*(?:[;}]|$)/i.test(body)) {
        errors.push(`outer card well (${selectors.join(', ')}) must not declare padding: 0`);
      }
      if (/--well-pad\s*:\s*0(?:px|rem|em|%)?\s*(?:[;}]|$)/i.test(body)) {
        errors.push(`outer card well (${selectors.join(', ')}) must not zero out --well-pad`);
      }
      if (/object-fit\s*:\s*cover/i.test(body)) {
        errors.push(`outer card well (${selectors.join(', ')}) must not set full-bleed object-fit: cover`);
      }
    }

    // Only `.object-img--mat` (inside the 14%-inset archival mat) may use `object-fit: cover`
    if (/object-fit\s*:\s*cover/i.test(body)) {
      const nonMatCover = selectors.filter((s) => !s.includes('object-img--mat'));
      if (nonMatCover.length > 0) {
        errors.push(`full-bleed object-fit: cover is prohibited outside .object-img--mat (found on ${nonMatCover.join(', ')})`);
      }
    }

    // Never combine non-none `filter` and `mix-blend-mode: multiply` on the same rule (iOS 26 WebKit bug)
    const filterMatch = body.match(/(?:^|[;{])\s*filter\s*:\s*([^;}]+)/i);
    const hasMultiply = /mix-blend-mode\s*:\s*multiply/i.test(body);
    if (filterMatch && filterMatch[1].trim().toLowerCase() !== 'none' && hasMultiply) {
      errors.push(`selector (${selectors.join(', ')}) combines filter and mix-blend-mode: multiply on the same element`);
    }

    // Every .object-img--backdrop-* rule must exclude :not(.object-img--levels) so it can never clobber white-point knockout
    for (const s of selectors) {
      if (/\.object-img--backdrop-(?:white|cool-white|light-grey|mid-grey)\b/.test(s) && !s.includes(':not(.object-img--levels)')) {
        errors.push(`backdrop selector "${s}" must include :not(.object-img--levels) so it cannot clobber white-point knockout filters`);
      }
      // Never apply transform or scale to .object-media-stage (creates an isolating stacking context on hover that reveals white packshot backgrounds)
      if (/\.object-media-stage(?:\b|$)/.test(s) && /(?:^|[;{])\s*(?:transform|scale)\s*:\s*(?!none\b)/i.test(body)) {
        errors.push(`stage selector "${s}" must not apply transform/scale (apply hover scale to .object-img instead so blend modes never isolate)`);
      }
    }
  }

  // Cascade order: .object-img--levels must appear after .object-img--backdrop-* rules
  const lastBackdropIdx = Math.max(
    cleaned.lastIndexOf('.object-img--backdrop-white'),
    cleaned.lastIndexOf('.object-img--backdrop-cool-white'),
    cleaned.lastIndexOf('.object-img--backdrop-light-grey'),
    cleaned.lastIndexOf('.object-img--backdrop-mid-grey')
  );
  const levelsRuleIdx = cleaned.lastIndexOf('.object-img--levels{') !== -1
    ? cleaned.lastIndexOf('.object-img--levels{')
    : cleaned.lastIndexOf('.object-img--levels {');
  if (lastBackdropIdx !== -1 && levelsRuleIdx !== -1 && levelsRuleIdx < lastBackdropIdx) {
    errors.push('.object-img--levels must be declared after .object-img--backdrop-* rules in compiled CSS');
  }
  return errors;
}

export function verifyCatalogAndDist({
  catalogPath = path.join(ROOT, 'data', 'onstandby.json'),
  distHtmlPath = path.join(ROOT, 'dist', 'index.html'),
  distCssPath = path.join(ROOT, 'dist', 'styles', 'main.css'),
} = {}) {
  const errors = [];

  if (!fs.existsSync(catalogPath)) {
    throw new Error(`Missing catalog JSON at ${catalogPath}`);
  }
  const doc = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
  validateCatalogDocument(doc);

  for (const item of doc.items) {
    if (!CANONICAL_OS_ID_RE.test(item.id)) {
      errors.push(`${item.id}: item ID must use canonical os-XXX format (legacy ss-XXX is prohibited)`);
    }

    const urlIssue = inspectProductUrlHygiene(item.url);
    if (urlIssue) {
      errors.push(`${item.id}: ${urlIssue} (${item.url ?? 'null'})`);
    }

    const specParts = String(item.specs || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (specParts.length < 3) {
      errors.push(`${item.id}: specs must include 3+ comma-separated attributes (found ${specParts.length}: "${item.specs}")`);
    }

    if (QUANTITY_TITLE_PAREN_RE.test(item.title)) {
      errors.push(`${item.id}: title contains quantity parenthetical "${item.title}"`);
    }

    const hasLevels = Boolean(item.image_frame && (item.image_frame.contrast || item.image_frame.brightness));
    if (hasLevels && item.image_backdrop && item.image_backdrop !== 'white') {
      errors.push(
        `${item.id}: image_backdrop "${item.image_backdrop}" cannot be combined with image_frame contrast/brightness white-point knockout (causes grey box under stage multiply)`
      );
    }

    for (const field of ['title', 'brand', 'category', 'specs', 'notes']) {
      const val = String(item[field] ?? '');
      if (val.includes('\u2014')) {
        errors.push(`${item.id}: em-dash (—) detected in ${field}`);
      }
      if (ERP_PROVENANCE_RE.test(val)) {
        errors.push(`${item.id}: ERP provenance banner text detected in ${field}`);
      }
      if (KEEP_MIGRATION_SCRAP_RE.test(val)) {
        errors.push(`${item.id}: Keep migration scrap detected in ${field}`);
      }
    }
  }

  if (!fs.existsSync(distHtmlPath)) {
    errors.push(`Missing compiled HTML at ${distHtmlPath} (run "node build.mjs" first)`);
  } else {
    const html = fs.readFileSync(distHtmlPath, 'utf8');
    const htmlNoScripts = html
      .replace(/<script\b[\s\S]*?<\/script>/gi, '')
      .replace(/<style\b[\s\S]*?<\/style>/gi, '');

    if (htmlNoScripts.includes('\u2014')) {
      errors.push('dist/index.html: em-dash (—) detected in rendered HTML copy');
    }
    if (ERP_PROVENANCE_RE.test(htmlNoScripts)) {
      errors.push('dist/index.html: pipeline/provenance banner text (Source Sheet / Last Synced / Schema Contract) detected');
    }
    if (KEEP_MIGRATION_SCRAP_RE.test(htmlNoScripts)) {
      errors.push('dist/index.html: Keep migration scrap detected in rendered HTML');
    }

    // Never emit object-img--levels and object-img--backdrop-* on the same <img> or inside a multiply stage
    for (const imgMatch of htmlNoScripts.matchAll(/<img\b[^>]*\bclass="([^"]*)"[^>]*>/gi)) {
      const cls = imgMatch[1];
      if (/\bobject-img--levels\b/.test(cls) && /\bobject-img--backdrop-/.test(cls)) {
        errors.push(`dist/index.html: <img> combines mutually exclusive object-img--levels and object-img--backdrop-* classes ("${cls}")`);
      }
    }
    for (const stageMatch of htmlNoScripts.matchAll(/<span\b[^>]*\bclass="[^"]*\bobject-media-stage--blend-multiply\b[^"]*"[^>]*>([\s\S]*?)<\/span>/gi)) {
      if (/\bobject-img--backdrop-(?:cool-white|light-grey|mid-grey)\b/.test(stageMatch[1])) {
        errors.push('dist/index.html: .object-media-stage--blend-multiply wraps a non-white .object-img--backdrop-* image (causes dark grey box)');
      }
    }

    const costTagMatch = htmlNoScripts.match(/<dl\b[^>]*\bid="cost-breakdown"[^>]*>/i);
    if (!costTagMatch) {
      errors.push('dist/index.html: missing <dl id="cost-breakdown"> Owner Cost HUD strip');
    } else {
      const tag = costTagMatch[0];
      if (!/\bhidden\b/i.test(tag)) {
        errors.push('dist/index.html: #cost-breakdown must include the "hidden" attribute by default in static HTML');
      }
      if (!/\baria-hidden="true"/i.test(tag)) {
        errors.push('dist/index.html: #cost-breakdown must include aria-hidden="true" by default in static HTML');
      }
    }
  }

  if (!fs.existsSync(distCssPath)) {
    errors.push(`Missing compiled CSS at ${distCssPath} (run "node build.mjs" first)`);
  } else {
    const css = fs.readFileSync(distCssPath, 'utf8');
    if (!/\[hidden\]\s*\{\s*display\s*:\s*none\s*!important\s*\}?/i.test(css)) {
      errors.push('dist/styles/main.css: missing "[hidden] { display: none !important; }" rule');
    }
    errors.push(...findCssWellGuardrailViolations(css));
  }

  if (errors.length > 0) {
    throw new Error(`Catalog & gallery verification failed (${errors.length} issue(s)):\n- ${errors.join('\n- ')}`);
  }

  return { itemCount: doc.items.length };
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isCli) {
  try {
    const { itemCount } = verifyCatalogAndDist();
    console.log(
      `Verified Tier 1 catalog, editorial copy, default-hidden Owner Cost HUD, and CSS well guardrails across ${itemCount} items.`
    );
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
