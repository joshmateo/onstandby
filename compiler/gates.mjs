import fs from 'node:fs';
import path from 'node:path';
import { DIST } from './utils.mjs';

export const MAIN_CSS_BUDGET_BYTES = 64 * 1024;
export const TOTAL_JS_BUDGET_BYTES = 64 * 1024;

function findRootScrollbarRules(css) {
  const hits = [];
  const cleaned = (css || '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of cleaned.matchAll(/([^{}@][^{}]*)\{([^{}]*)\}/g)) {
    const selectors = m[1].split(',').map((s) => s.trim());
    const rootSel = selectors.some((s) => /^(?:html|body|:root)(?:::-webkit-scrollbar[\w-]*)?$/i.test(s));
    const hasProp = /(?:^|[;\s])scrollbar-(?:width|color|gutter)\s*:/i.test(m[2]);
    const webkitRoot = selectors.some((s) => /^(?:html|body|:root)?\s*::-webkit-scrollbar/i.test(s));
    if ((rootSel && hasProp) || webkitRoot) hits.push(selectors.join(', '));
  }
  return hits;
}

function findPaddedPackshotWellRules(css) {
  const hits = [];
  const cleaned = (css || '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of cleaned.matchAll(/([^{}@][^{}]*)\{([^{}]*)\}/g)) {
    const selectors = m[1].split(',').map((s) => s.trim());
    const isWell = selectors.some((s) =>
      /\.(?:object-well|inspect-well|related-thumb|search-result-thumb)--packshot\b/.test(s)
    );
    if (!isWell) continue;
    const padMatch = m[2].match(/(?:^|[;\s])padding(?:-[a-z-]+)?\s*:\s*([^;]+)/i);
    if (padMatch && !/^0(?:px|rem|em|%)?(?:\s+0(?:px|rem|em|%)?)*$/i.test(padMatch[1].trim())) {
      hits.push(`${selectors.join(', ')} { padding: ${padMatch[1].trim()} }`);
    }
  }
  return hits;
}

export function checkByteBudgets(cssBytes, jsBundles = {}) {
  const fmtKb = (b) => `${(b / 1024).toFixed(1)} KB`;
  if (cssBytes > MAIN_CSS_BUDGET_BYTES) {
    throw new Error(
      `CSS byte budget exceeded: dist/styles/main.css is ${fmtKb(cssBytes)} (limit ${fmtKb(MAIN_CSS_BUDGET_BYTES)})`
    );
  }
  const totalJsBytes = Object.values(jsBundles).reduce((acc, b) => acc + (b?.bytes || 0), 0);
  if (totalJsBytes > TOTAL_JS_BUDGET_BYTES) {
    throw new Error(
      `JS byte budget exceeded: compiled scripts total ${fmtKb(totalJsBytes)} (limit ${fmtKb(TOTAL_JS_BUDGET_BYTES)})`
    );
  }
  return { cssBytes, totalJsBytes, cssLimit: MAIN_CSS_BUDGET_BYTES, jsLimit: TOTAL_JS_BUDGET_BYTES, fmtKb };
}

function findOpalPreloadIssues(html, opalHashes = null, distDir = DIST) {
  const issues = [];
  const importMapMatch = html.match(/<script\b[^>]*type="importmap"[^>]*>([\s\S]*?)<\/script>/i);
  const hasOpalHashes = Boolean(opalHashes && Object.keys(opalHashes).length > 0);
  if (!hasOpalHashes && !importMapMatch) return issues;

  if (!importMapMatch) {
    issues.push('missing <script type="importmap"> for ./scripts/opal/*.js cache-busting');
    return issues;
  }

  const mapIdx = importMapMatch.index;
  const firstPreload = html.search(/<link\b[^>]*rel="modulepreload"/i);
  const firstModule = html.search(/<script\b[^>]*type="module"/i);
  if (firstPreload !== -1 && mapIdx > firstPreload) {
    issues.push('<script type="importmap"> must appear before every <link rel="modulepreload">');
  }
  if (firstModule !== -1 && mapIdx > firstModule) {
    issues.push('<script type="importmap"> must appear before every <script type="module">');
  }

  let imports = {};
  try {
    const parsed = JSON.parse(importMapMatch[1]);
    imports = (parsed && typeof parsed.imports === 'object' && parsed.imports) || {};
  } catch {
    issues.push('invalid JSON inside <script type="importmap">');
    return issues;
  }

  const knownNames = hasOpalHashes
    ? Object.keys(opalHashes).sort()
    : Object.keys(imports)
      .map((k) => k.match(/^\.\/scripts\/opal\/([a-z0-9-]+)\.js$/)?.[1])
      .filter(Boolean)
      .sort();

  for (const name of knownNames) {
    const key = `./scripts/opal/${name}.js`;
    const mapped = imports[key];
    const expected = opalHashes?.[name] ? `${key}?v=${opalHashes[name]}` : null;
    if (!mapped || (expected ? mapped !== expected : !new RegExp(`^${key.replace(/\./g, '\\.')}\\?v=[a-f0-9]+$`).test(mapped))) {
      issues.push(`importmap missing hashed entry for ${key}${expected ? ` (expected ${expected})` : ''}`);
    }
    if (!fs.existsSync(path.join(distDir, 'scripts', 'opal', `${name}.js`))) {
      issues.push(`missing staged opal module in dist/ for ${key}`);
    }
  }

  const bodyHtml = html.replace(/<head\b[\s\S]*?<\/head>/i, '');
  const used = knownNames.filter((name) => (
    name === 'carousel-rail'
      ? /\bdata-carousel="rail"/.test(bodyHtml)
      : new RegExp(`\\bdata-opal="${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`).test(bodyHtml)
  ));

  for (const name of used) {
    const href = imports[`./scripts/opal/${name}.js`] || `./scripts/opal/${name}.js`;
    const esc = href.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!new RegExp(`<link\\b[^>]*rel="modulepreload"[^>]*href="${esc}"`).test(html)) {
      issues.push(`missing <link rel="modulepreload" href="${href}"> for active opal primitive "${name}"`);
    }
  }

  return issues;
}

export function validateOutput(
  html,
  fileName,
  { cssHash, jsHashes = {}, opalHashes = null, compiledCss = '', distDir = DIST } = {}
) {
  const errors = [];

  // 1. Unresolved <ui-*> tags must never leak into compiled HTML
  const leakedUi = html.match(/<\/?ui-[a-z0-9-]+\b/i);
  if (leakedUi) {
    errors.push(`${fileName}: unresolved component tag "${leakedUi[0]}" in compiled output`);
  }

  // 2. Root scrollbar flicker guard
  for (const sel of findRootScrollbarRules(compiledCss)) {
    errors.push(`${fileName}: root-level custom scrollbar styling (${sel}) flickers in macOS Chrome; scope it to a rail`);
  }

  // 2b. WebKit aspect-ratio + padding downward shift guard on packshot wells
  for (const rule of findPaddedPackshotWellRules(compiledCss)) {
    errors.push(
      `${fileName}: packshot well rule (${rule}) must use --well-pad with an absolutely positioned <img> instead of container padding (prevents WebKit downward shift)`
    );
  }

  // 3. Single <h1> per page in document flow (excluding modal <dialog> scopes)
  const htmlWithoutDialogs = html.replace(/<dialog\b[\s\S]*?<\/dialog>/gi, '');
  const h1Count = (htmlWithoutDialogs.match(/<h1\b/gi) || []).length;
  if (h1Count !== 1) {
    errors.push(`${fileName}: document flow must have exactly one <h1> (found ${h1Count})`);
  }

  // 4. Heading hierarchy check (no skips in document flow)
  const headingLevels = [...htmlWithoutDialogs.matchAll(/<h([1-6])\b/gi)].map((m) => Number(m[1]));
  for (let i = 1; i < headingLevels.length; i++) {
    if (headingLevels[i] > headingLevels[i - 1] + 1) {
      errors.push(`${fileName}: heading level skip h${headingLevels[i - 1]} -> h${headingLevels[i]}`);
    }
  }

  // 5. target="_blank" security check
  for (const m of html.matchAll(/<a\b([^>]*target="_blank"[^>]*)>/gi)) {
    if (!m[1].includes('rel="noopener noreferrer"')) {
      errors.push(`${fileName}: target="_blank" missing rel="noopener noreferrer"`);
    }
  }

  // 6. Required landmarks & Modern Web Guidance contracts
  if (!/<meta\s+name="color-scheme"\s+content="light dark"/i.test(html)) {
    errors.push(`${fileName}: missing <meta name="color-scheme" content="light dark">`);
  }
  if (!/<header\b[^>]*id="site-header"/i.test(html)) {
    errors.push(`${fileName}: missing <header id="site-header"> landmark`);
  }
  if (!/<dialog\b[^>]*id="search-dialog"[^>]*closedby="any"/i.test(html)) {
    errors.push(`${fileName}: missing <dialog id="search-dialog" closedby="any"> modal search surface`);
  }
  if (!/<dialog\b[^>]*id="inspect-dialog"[^>]*closedby="any"/i.test(html)) {
    errors.push(`${fileName}: missing <dialog id="inspect-dialog" closedby="any"> inspection drawer`);
  }
  if (/<dialog\b[^>]*(?:role="dialog"|aria-modal=)/i.test(html)) {
    errors.push(`${fileName}: native <dialog> must not declare redundant role="dialog" or aria-modal`);
  }
  if (!/<footer\b[^>]*id="colophon"/i.test(html)) {
    errors.push(`${fileName}: missing <footer id="colophon"> landmark`);
  }

  // 7. Gallery copy & pre-rendering contracts: zero em-dashes and pre-rendered cards
  const htmlNoScripts = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '');

  if (htmlNoScripts.includes('\u2014')) {
    errors.push(`${fileName}: em-dash (—) detected in rendered HTML copy`);
  }
  if (/\b(?:Source\s+Sheet|Last\s+Synced|Schema\s+Contract)\b/i.test(htmlNoScripts)) {
    errors.push(`${fileName}: pipeline/provenance banner text detected in rendered HTML copy`);
  }
  if (/Loading catalog/i.test(htmlNoScripts)) {
    errors.push(`${fileName}: found "Loading catalog" placeholder; gallery cards must be pre-rendered at build time`);
  }
  if (!htmlNoScripts.includes('class="object-card"')) {
    errors.push(`${fileName}: missing pre-rendered .object-card elements in compiled HTML`);
  }
  const costTagMatch = htmlNoScripts.match(/<dl\b[^>]*\bid="cost-breakdown"[^>]*>/i);
  if (!costTagMatch) {
    errors.push(`${fileName}: missing <dl id="cost-breakdown"> Owner Cost HUD strip`);
  } else if (!/\bhidden\b/i.test(costTagMatch[0]) || !/\baria-hidden="true"/i.test(costTagMatch[0])) {
    errors.push(`${fileName}: #cost-breakdown must render with hidden and aria-hidden="true" by default`);
  }

  // 8. Same-page #fragment anchor integrity
  const pageIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  for (const m of htmlNoScripts.matchAll(/\bhref="#([^"]+)"/g)) {
    if (!pageIds.has(m[1])) {
      errors.push(`${fileName}: broken same-page anchor #${m[1]}`);
    }
  }

  // 9. Local relative asset verification in dist/
  for (const m of htmlNoScripts.matchAll(/\b(?:src|href)="(\.\/[^"?#]+)(?:\?[^"#]*)?"/g)) {
    const relTarget = m[1].slice(2);
    if (!fs.existsSync(path.join(distDir, relTarget))) {
      errors.push(`${fileName}: missing staged asset in dist/ for ${m[1]}`);
    }
  }

  // 10. Compiled CSS & JS cache-busted asset links + Opal importmap/modulepreload order
  if (cssHash && !html.includes(`./styles/main.css?v=${cssHash}`)) {
    errors.push(`${fileName}: missing compiled stylesheet "./styles/main.css?v=${cssHash}"`);
  }
  for (const [bundleName, info] of Object.entries(jsHashes)) {
    const expected = `./scripts/${bundleName}.js?v=${info.hash}`;
    if (!html.includes(expected)) {
      errors.push(`${fileName}: missing script bundle "${expected}"`);
    }
  }
  for (const issue of findOpalPreloadIssues(html, opalHashes, distDir)) {
    errors.push(`${fileName}: ${issue}`);
  }

  if (errors.length > 0) {
    throw new Error(`HTML quality gate failed:\n- ${errors.join('\n- ')}`);
  }
}

export function validateStagedCatalog(distDir = DIST) {
  const catalogPath = path.join(distDir, 'data', 'onstandby.json');
  if (!fs.existsSync(catalogPath)) {
    throw new Error('Missing staged dist/data/onstandby.json');
  }
  const payload = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
  if (!payload || !Array.isArray(payload.items)) {
    throw new Error('Malformed dist/data/onstandby.json payload');
  }
  const disallowedLocalImages = [];
  const focusErrors = [];
  for (const item of payload.items) {
    if (item.image_url !== null && typeof item.image_url === 'string') {
      if (!/^https:\/\//i.test(item.image_url)) {
        disallowedLocalImages.push(`${item.id}: ${item.image_url} (must be remote https:// URL or null)`);
      }
      const focus = item.image_focus;
      if (
        !focus ||
        typeof focus !== 'object' ||
        Array.isArray(focus) ||
        typeof focus.x !== 'number' ||
        !Number.isFinite(focus.x) ||
        focus.x < 0 ||
        focus.x > 100 ||
        typeof focus.y !== 'number' ||
        !Number.isFinite(focus.y) ||
        focus.y < 0 ||
        focus.y > 100
      ) {
        focusErrors.push(
          `${item.id}: missing or invalid required image_focus calibration (run "npm run focus:calibrate")`
        );
      }
    }
  }
  if (disallowedLocalImages.length > 0) {
    throw new Error(`Disallowed non-HTTPS image_url entries in dist/data/onstandby.json:\n- ${disallowedLocalImages.join('\n- ')}`);
  }
  if (focusErrors.length > 0) {
    throw new Error(`Uncalibrated optical focus entries in dist/data/onstandby.json:\n- ${focusErrors.join('\n- ')}`);
  }
  return payload.items.length;
}
