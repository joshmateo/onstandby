import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, DIST, read } from '../compiler/utils.mjs';
import {
  validateWcagContrast,
  collectLiteralColorErrors,
  collectUndefinedCssVars,
  minifyCss,
  buildCss,
} from '../compiler/tokens.mjs';
import { buildCatalogViewModel, computeCostBreakdown } from '../compiler/catalog-model.mjs';
import { renderTemplate } from '../compiler/components/parser.mjs';
import { validateOutput, validateStagedCatalog } from '../compiler/gates.mjs';
import {
  extractImageUrlAndFrame,
  parseOsImageFragment,
  validateImageFrameObject,
} from '../compiler/image-frame.mjs';
import { computeImageFocus } from '../scripts/calibrate-focus.mjs';
import {
  assertNotHtmlSignInPayload,
  createServiceAccountJwt,
  extractRawObjects,
  normalizeItems,
  parseServiceAccountCredentials,
} from '../scripts/sync-from-sheet.mjs';
import {
  verifyCatalogAndDist,
  inspectProductUrlHygiene,
  findCssWellGuardrailViolations,
} from '../scripts/verify-catalog.mjs';
import { runBuild } from '../build.mjs';
import { buildSystemCatalog } from '../.agents/skills/onstandby-design-system/scripts/sync-catalog.mjs';

test('runBuild compiles dist/ cleanly with pre-rendered gallery cards and passes all gates', () => {
  const summary = runBuild();
  assert.equal(summary.pages, 1);
  assert.ok(summary.items >= 17);
  assert.ok(fs.existsSync(path.join(DIST, 'index.html')));
  assert.ok(fs.existsSync(path.join(DIST, 'styles', 'main.css')));
  assert.ok(fs.existsSync(path.join(DIST, 'scripts', 'core.js')));
  assert.ok(fs.existsSync(path.join(DIST, 'scripts', 'catalog.js')));
  assert.ok(fs.existsSync(path.join(DIST, 'data', 'onstandby.json')));
  assert.equal(fs.existsSync(path.join(DIST, 'assets', 'items')), false);

  const raw = JSON.parse(read('data/onstandby.json'));
  const viewModel = buildCatalogViewModel(raw);
  const initialCells = computeCostBreakdown(viewModel, { category: 'all', status: 'all', showAccessories: false });

  const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  assert.ok(html.includes('<title>OnStandby · Josh Mateo</title>'));
  assert.equal(html.includes('\u2014'), false, 'compiled HTML must contain zero em-dashes');
  assert.ok(html.includes('id="cost-breakdown"'), 'filter-reactive cost breakdown strip must be pre-rendered');
  assert.ok(html.includes(initialCells[0].value), 'pre-rendered Standby cost total must appear in initial HTML');
  assert.ok(html.includes(initialCells[1].value), 'pre-rendered In Rotation cost total must appear in initial HTML');
  assert.ok((html.match(/class="object-card"/g) || []).length >= 27, 'all catalog cards must be pre-rendered');
  assert.equal(html.includes('object-img--lifestyle') && /object-fit:\s*cover/.test(fs.readFileSync(path.join(DIST, 'index.html'), 'utf8')), false, 'no full-bleed cover rendering');
  assert.ok(html.includes('--img-shift-y:4.6%'), 'off-center packshots must emit calibrated --img-shift-y');
});

test('computeImageFocus centers off-center cover and packshot subjects without floating cropped edges', () => {
  // Non-packshot (transparent cutout) subjects use the same padded contain math: shift only, never pan
  const lowCutout = computeImageFocus({ width: 1000, height: 1000, x0: 0.15, x1: 0.85, y0: 0.49, y1: 0.86 }, false);
  assert.equal(lowCutout.position, undefined);
  assert.ok(lowCutout.shift && lowCutout.shift[1] < 0, 'low-sitting cutout shifts up');

  // High-sitting padded packshot (like Audiolab 6000CDT) -> shifts down cleanly
  const highPackshot = computeImageFocus({ width: 1400, height: 1400, x0: 0.05, x1: 0.95, y0: 0.28, y1: 0.63 }, true);
  assert.deepEqual(highPackshot.shift, [0, 4.5]);

  // Bottom-bleeding packshot (like SVS cable) -> shifts X only, never pulls bottom edge into frame
  const bottomBleed = computeImageFocus({ width: 1400, height: 1400, x0: 0.15, x1: 0.80, y0: 0.15, y1: 1.0 }, true);
  assert.deepEqual(bottomBleed.shift, [2.5, 0]);
});

test('catalog-model normalizes IDs, titles, notes, links, accessories, cross-links, and cost breakdowns', () => {
  const raw = JSON.parse(read('data/onstandby.json'));
  const items = buildCatalogViewModel(raw);
  const byId = new Map(items.map((it) => [it.osId, it]));

  assert.equal(JSON.stringify(items).includes('\u2014'), false, 'normalized view-model must have zero em-dashes');
  assert.equal(byId.get('os-001').legacyId, 'ss-001');
  assert.equal(byId.get('os-001').displayPrice, '$232');

  // Undecided multi-brand comparisons suppress outbound links and flag as accessories
  assert.equal(byId.get('os-003').outboundUrl, 'https://mechcables.com/products/22awg-black-silver-cnc-push-pull-cable');
  assert.equal(byId.get('os-003').isAccessory, true);
  assert.equal(byId.get('os-003').displayPrice, '~$90');
  assert.ok(byId.get('os-003').relatedIds.includes('os-006'));
  assert.ok(byId.get('os-006').relatedIds.includes('os-003'));

  assert.equal(byId.get('os-008').isAccessory, true);
  assert.equal(byId.get('os-009').isAccessory, true);
  assert.equal(byId.get('os-009').outboundDomain, 'silversonic.com');

  assert.equal(byId.get('os-010').brand, 'SVS');
  assert.equal(byId.get('os-010').isAccessory, true);
  assert.ok(byId.get('os-010').relatedIds.includes('os-011'));
  assert.ok(byId.get('os-011').relatedIds.includes('os-010'));

  // Clean canonical pricing, URLs, and cross-links from optimized Sheet
  const r3 = byId.get('os-012');
  assert.equal(r3.displayTitle, 'R3 Meta (Walnut)');
  assert.equal(r3.outboundUrl, 'https://us.kef.com/products/r3-meta');
  assert.equal(r3.outboundDomain, 'us.kef.com');
  assert.equal(r3.displayPrice, '$2,499.99');
  assert.equal(r3.sanitizedNotes, '');
  assert.ok(r3.relatedIds.includes('os-007'));
  assert.ok(r3.relatedIds.includes('os-008'));

  assert.equal(
    byId.get('os-015').outboundUrl,
    'https://www.benq.com/en-us/lighting/monitor-light/screenbar-halo-2.html'
  );
  assert.equal(byId.get('os-015').sanitizedNotes, '');
  assert.equal(byId.get('os-016').outboundUrl, 'https://www.apple.com/apple-homeview/');
  assert.equal(byId.get('os-016').displayPrice, '$299');
  assert.equal(byId.get('os-017').sanitizedNotes, 'Pre-ordered; ships Summer 2027.');

  // Studio Display VESA mounting chain cross-links (CM-15 <-> Titan Arm 2 <-> CAMVATE Cheese Plate)
  assert.equal(byId.get('os-018').brand, 'Bright Tangerine');
  assert.ok(byId.get('os-018').relatedIds.includes('os-013'));
  assert.ok(byId.get('os-018').relatedIds.includes('os-019'));
  assert.equal(byId.get('os-019').brand, 'CAMVATE');
  assert.ok(byId.get('os-019').relatedIds.includes('os-018'));

  // Filter-reactive cost breakdown across All / Standby / In Rotation / Accessories
  const allCells = computeCostBreakdown(items, { category: 'all', status: 'all', showAccessories: false });
  assert.equal(allCells[0].value, '$8,804.90');
  assert.equal(allCells[1].value, '$13,268.99');
  assert.equal(allCells[2].value, '$22,073.89');

  const standbyCells = computeCostBreakdown(items, { category: 'all', status: 'standby', showAccessories: false });
  assert.equal(standbyCells[0].value, '$8,804.90');
  assert.equal(standbyCells[1].value, '$0');
  assert.equal(standbyCells[2].value, '$8,804.90');

  const standbyWithAcc = computeCostBreakdown(items, { category: 'all', status: 'standby', showAccessories: true });
  assert.equal(standbyWithAcc[1].value, '$0');

  const rotationCells = computeCostBreakdown(items, { category: 'all', status: 'rotation', showAccessories: false });
  assert.equal(rotationCells[0].value, '$13,268.99');
  assert.equal(rotationCells[1].value, '60.1%');
  assert.equal(rotationCells[2].value, '9 of 9');
});

test('WCAG 2.2 AA contrast gate passes current tokens (including plate-bg fills) and rejects insufficient contrast', () => {
  const tokens = JSON.parse(read('src/tokens.json'));
  assert.doesNotThrow(() => validateWcagContrast(tokens));

  const badTokens = structuredClone(tokens);
  badTokens.themes.paper['ink-muted'] = '#c8c6be';
  assert.throws(() => validateWcagContrast(badTokens), /WCAG 2\.2 AA contrast validation failed/);
});

test('token-purity CSS lint catches hardcoded colors and undefined custom properties', () => {
  const tokens = JSON.parse(read('src/tokens.json'));
  const bundle = buildCss(tokens);

  const colorViolations = collectLiteralColorErrors('.card { color: #ff0000; background: rgba(0,0,0,0.5); }', 'test.css');
  assert.equal(colorViolations.length, 2);

  const cleanColors = collectLiteralColorErrors('.card { color: var(--ink); background: transparent; border-color: currentColor; }', 'test.css');
  assert.equal(cleanColors.length, 0);

  const varViolations = collectUndefinedCssVars('.card { color: var(--nonexistent-token); }', 'test.css', bundle.tokenNames);
  assert.equal(varViolations.length, 1);

  const fallbackAllowed = collectUndefinedCssVars('.card { color: var(--optional-hook, var(--ink)); }', 'test.css', bundle.tokenNames);
  assert.equal(fallbackAllowed.length, 0);
});

test('minifyCss preserves descendant combinator spaces before pseudo-classes and pseudo-elements', () => {
  const minified = minifyCss('.card :focus-visible, .shell ::before { color: var(--ink); }');
  assert.equal(minified, '.card :focus-visible,.shell ::before{color:var(--ink)}');
});

test('<ui-*> balanced parser expands nested components, ignores HTML comments, and rejects mismatches', () => {
  const registry = {
    shell: (attrs, slot) => `<div data-page="${attrs.page}">${slot.trim()}</div>`,
    badge: (attrs) => `<span>${attrs.label}</span>`,
  };

  const out = renderTemplate(
    '<!-- <ui-nonexistent /> --><ui-shell page="home"><ui-badge label="Gallery" /></ui-shell>',
    registry
  );
  assert.equal(out, '<div data-page="home"><span>Gallery</span></div>');

  assert.throws(() => renderTemplate('<ui-unknown />', registry), /Unknown component <ui-unknown>/);
  assert.throws(() => renderTemplate('<ui-shell page="home">', registry), /Unclosed <ui-shell>/);
});

test('validateStagedCatalog rejects non-HTTPS self-hosted image_url entries and missing image_focus', () => {
  const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'os-gate-test-'));
  try {
    fs.mkdirSync(path.join(tmpDist, 'data'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDist, 'data', 'onstandby.json'),
      JSON.stringify({ items: [{ id: 'ss-001', image_url: './assets/items/ss-001.webp' }] }),
      'utf8'
    );
    assert.throws(() => validateStagedCatalog(tmpDist), /Disallowed non-HTTPS image_url/);

    fs.writeFileSync(
      path.join(tmpDist, 'data', 'onstandby.json'),
      JSON.stringify({ items: [{ id: 'ss-001', image_url: 'https://example.com/item.png' }] }),
      'utf8'
    );
    assert.throws(() => validateStagedCatalog(tmpDist), /Uncalibrated optical focus entries/);
  } finally {
    fs.rmSync(tmpDist, { recursive: true, force: true });
  }
});

test('HTML output gate enforces single h1, zero em-dashes, anchor integrity, and required landmarks', () => {
  const validHtml = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  const tokens = JSON.parse(read('src/tokens.json'));
  const cssBundle = buildCss(tokens);

  assert.doesNotThrow(() =>
    validateOutput(validHtml, 'index.html', {
      cssHash: cssBundle.hash,
      compiledCss: cssBundle.compiled,
      distDir: DIST,
    })
  );

  const brokenAnchorHtml = validHtml.replace('href="#top"', 'href="#missing-target"');
  assert.throws(
    () => validateOutput(brokenAnchorHtml, 'index.html', { cssHash: cssBundle.hash, distDir: DIST }),
    /broken same-page anchor #missing-target/
  );

  const emDashHtml = validHtml.replace('Unsponsored.', 'Unsponsored \u2014 personal.');
  assert.throws(
    () => validateOutput(emDashHtml, 'index.html', { cssHash: cssBundle.hash, distDir: DIST }),
    /em-dash/
  );

  assert.throws(
    () =>
      validateOutput(validHtml, 'index.html', {
        cssHash: cssBundle.hash,
        compiledCss: '.object-well--packshot { padding: 1rem; }',
        distDir: DIST,
      }),
    /packshot well rule/
  );
});

test('image_frame and #os-* URL fragments parse from JSON and Sheet Column J while protecting K:L scorecard', () => {
  const frag = parseOsImageFragment('#os-mode=cutout&inset=0,0,25,0&zoom=1.18&ty=8&levels=1.08,1.04');
  assert.deepEqual(frag, {
    mode: 'cutout',
    inset: '0,0,25,0',
    zoom: '1.18',
    ty: '8',
    contrast: 1.08,
    brightness: 1.04,
  });

  const { imageUrl, imageFrame } = extractImageUrlAndFrame(
    'https://cdn.example.com/x36.png?v=1#os-mode=cutout&inset=0,0,13.7,0&zoom=1.44&tx=-3&ty=-5.6&levels=1.06,1.06&feather_bottom=2.5'
  );
  assert.equal(imageUrl, 'https://cdn.example.com/x36.png?v=1');
  assert.deepEqual(imageFrame, {
    mode: 'cutout',
    inset: '0% 0% 13.7% 0%',
    zoom: 1.44,
    tx: -3,
    ty: -5.6,
    contrast: 1.06,
    brightness: 1.06,
    feather_bottom: 2.5,
  });
  assert.deepEqual(validateImageFrameObject(imageFrame, 'os-005'), []);

  // Full-tab CSV export with optional Column J (index 9) image_url#os-* and protected K:L (indices 10..11) scorecard
  const csv = [
    'id,title,category,status,price_usd,specs,url,added_date,notes,image_url,Summary Scorecard,',
    'os-005,KUXIU X36 Stand,Desk & Peripherals,open,$79.99,Aluminum arm,https://kuxiu.co/products/x36-stand,2026-12-29,,https://cdn.shopify.com/x36.png#os-mode=cutout&inset=0%2C0%2C14%2C0&zoom=1.4,Total Items,27',
  ].join('\n');
  const rawObjs = extractRawObjects(csv, 'csv');
  assert.equal(rawObjs.length, 1);
  const normalized = normalizeItems(rawObjs);
  assert.equal(normalized[0].image_url, 'https://cdn.shopify.com/x36.png');
  assert.deepEqual(normalized[0].image_frame, {
    mode: 'cutout',
    inset: '0% 0% 14% 0%',
    zoom: 1.4,
  });

  // Compiled HTML renders universal .object-media-stage wrappers and separates levels filter from stage multiply
  const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  assert.ok(html.includes('object-media-stage--blend-multiply'), 'packshot/cutout levels must blend on stage wrapper');
  assert.ok(html.includes('object-img--cutout'), 'os-005 and os-017 must render with .object-img--cutout');
  assert.ok(html.includes('--os-inset:15.58% 7.14% 39.66% 6.7%'), 'os-017 cutout inset must be pre-rendered');
});

test('Tier 1 verify-catalog gate enforces link hygiene, 3+ specs, default-hidden Owner Cost HUD, and CSS well guardrails', () => {
  const result = verifyCatalogAndDist();
  assert.ok(result.itemCount >= 28);

  // URL hygiene checks
  assert.equal(inspectProductUrlHygiene('https://us.kef.com/products/r3-meta'), null);
  assert.equal(inspectProductUrlHygiene('https://mogamicable.com/category/products/gold-RCA-RCA_6_12.php'), null);
  assert.match(inspectProductUrlHygiene('http://us.kef.com/products/r3-meta'), /https:\/\//);
  assert.match(inspectProductUrlHygiene('https://kuxiu.co/collections/ipad-stands'), /collection/);
  assert.match(inspectProductUrlHygiene('https://www.apple.com/shop/buy-home/apple-homeview'), /checkout\/buy funnel/);
  assert.match(inspectProductUrlHygiene('https://us.kef.com/products/r3-meta?variant=12345'), /variant/);
  assert.match(inspectProductUrlHygiene('https://us.kef.com/products/r3-meta?utm_source=ig'), /utm_source/);

  // Outer well CSS guardrail checks
  assert.ok(findCssWellGuardrailViolations('.object-well { padding: 0; }').length > 0);
  assert.ok(findCssWellGuardrailViolations('.object-well--fallback { --well-pad: 0px; }').length > 0);
  assert.ok(findCssWellGuardrailViolations('.object-img--lifestyle { object-fit: cover; }').length > 0);
  assert.deepEqual(findCssWellGuardrailViolations('.object-img--mat { object-fit: cover; }'), []);

  // Static HTML renders #cost-breakdown hidden and aria-hidden="true" by default
  const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  assert.match(html, /<dl class="cost-strip" id="cost-breakdown"[^>]*\bhidden\b[^>]*aria-hidden="true">/);
});

test('design system catalog skill has zero drift against src/tokens.json, src/styles, and components', () => {
  const catalogPath = path.join(ROOT, '.agents/skills/onstandby-design-system/references/catalog.md');
  assert.ok(fs.existsSync(catalogPath), 'references/catalog.md must exist');
  const actual = fs.readFileSync(catalogPath, 'utf8');
  const expected = buildSystemCatalog(ROOT);
  assert.equal(actual, expected, 'references/catalog.md drifted: run npm run catalog:sync');
});

test('headless Sheet sync guards reject HTML sign-in redirects, sign RS256 service-account JWTs, and honor --if-changed', () => {
  // 1. Reject HTTP 200 HTML login redirect payloads from private Google Sheets CSV URLs
  assert.throws(
    () =>
      assertNotHtmlSignInPayload(
        '<!DOCTYPE html><html lang="en"><head><title>Sign in - Google Accounts</title></head></html>',
        'ONSTANDBY_CSV_URL',
        'https://accounts.google.com/v3/signin/identifier'
      ),
    /HTML sign-in page/
  );
  assert.throws(
    () => extractRawObjects('<!doctype html><html><body>Google Sheets Sign in</body></html>', 'csv'),
    /HTML sign-in page/
  );

  // 2. Sign valid RS256 JWT assertions from raw or base64-encoded service account JSON (zero external deps)
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const escapedJson = JSON.stringify({
    client_email: 'onstandby-sync@example.iam.gserviceaccount.com',
    private_key: privateKey.replace(/\n/g, '\\n'),
    token_uri: 'https://oauth2.googleapis.com/token',
  });
  const base64Creds = Buffer.from(escapedJson, 'utf8').toString('base64');
  const parsedCreds = parseServiceAccountCredentials(base64Creds);
  assert.equal(parsedCreds.clientEmail, 'onstandby-sync@example.iam.gserviceaccount.com');

  const { jwt } = createServiceAccountJwt(base64Creds, { nowSeconds: 1767000000 });
  const parts = jwt.split('.');
  assert.equal(parts.length, 3);
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  assert.equal(claims.iss, 'onstandby-sync@example.iam.gserviceaccount.com');
  assert.equal(claims.scope, 'https://www.googleapis.com/auth/spreadsheets.readonly');
  assert.equal(claims.exp - claims.iat, 3600);

  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  assert.equal(verifier.verify(publicKey, parts[2], 'base64url'), true);

  // 3. --if-changed skips touching output file when items are unchanged
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'os-if-changed-'));
  try {
    const outPath = path.join(tmpDir, 'onstandby.json');
    const existing = JSON.parse(read('data/onstandby.json'));
    const fixtureDoc = {
      ...existing,
      items: existing.items.slice(0, 2),
    };
    fs.writeFileSync(outPath, `${JSON.stringify(fixtureDoc, null, 2)}\n`, 'utf8');
    const payloadPath = path.join(tmpDir, 'payload.json');
    fs.writeFileSync(
      payloadPath,
      JSON.stringify({
        values: [
          ['id', 'title', 'category', 'status', 'price_usd', 'specs', 'url', 'added_date', 'notes'],
          ...fixtureDoc.items.map((it) => [
            it.id,
            it.title,
            it.category,
            it.status,
            it.price_usd ?? '',
            it.specs,
            it.url,
            it.added_date,
            it.notes,
          ]),
        ],
      }),
      'utf8'
    );
    const fixedTime = new Date('2026-01-15T12:00:00Z');
    fs.utimesSync(outPath, fixedTime, fixedTime);

    const stdout = execFileSync(
      process.execPath,
      [
        path.join(ROOT, 'scripts/sync-from-sheet.mjs'),
        '--input',
        payloadPath,
        '--output',
        outPath,
        '--no-fetch-images',
        '--if-changed',
      ],
      { encoding: 'utf8' }
    );
    assert.match(stdout, /No catalog changes detected/);
    assert.equal(Math.round(fs.statSync(outPath).mtimeMs), fixedTime.getTime());
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 4. Verify 8-hour scheduled workflow contract (.github/workflows/sync-sheet.yml)
  const workflowPath = path.join(ROOT, '.github/workflows/sync-sheet.yml');
  assert.ok(fs.existsSync(workflowPath), 'sync-sheet.yml workflow must exist');
  const workflow = fs.readFileSync(workflowPath, 'utf8');
  assert.match(workflow, /cron:\s*"0 \*\/8 \* \* \*"/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /--if-changed/);
  assert.match(workflow, /actions\/deploy-pages@/);
});

test('Opal v0.1.0 adoption: @layer opal first, importmap before modulepreload, data-opal hooks, and Opal CLI checks pass', () => {
  const mainCss = fs.readFileSync(path.join(DIST, 'styles', 'main.css'), 'utf8');
  assert.ok(
    mainCss.includes('@layer opal,tokens,base,layout,components,utilities;'),
    'main.css must declare @layer opal first in layer order'
  );
  const tokensLayerIdx = mainCss.indexOf('@layer tokens{');
  const opalLayerIdx = mainCss.indexOf('@layer opal{');
  const baseLayerIdx = mainCss.indexOf('@layer base{');
  assert.ok(tokensLayerIdx > 0 && opalLayerIdx > tokensLayerIdx && baseLayerIdx > opalLayerIdx, 'main.css must emit @layer opal after @layer tokens and before @layer base');

  const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  const importMapIdx = html.indexOf('<script type="importmap">');
  const firstPreloadIdx = html.indexOf('<link rel="modulepreload"');
  assert.ok(importMapIdx > 0 && firstPreloadIdx > importMapIdx, '<script type="importmap"> must precede <link rel="modulepreload">');

  for (const name of ['theme-toggle', 'dialog', 'toggle-group']) {
    assert.ok(fs.existsSync(path.join(DIST, 'scripts', 'opal', `${name}.js`)), `dist/scripts/opal/${name}.js must be staged`);
    assert.ok(html.includes(`data-opal="${name}"`), `dist/index.html must include data-opal="${name}"`);
    assert.ok(html.includes(`"./scripts/opal/${name}.js"`), `importmap must register ./scripts/opal/${name}.js`);
    assert.ok(html.includes(`rel="modulepreload" href="./scripts/opal/${name}.js?v=`), `head must modulepreload ./scripts/opal/${name}.js`);
  }
  assert.ok(html.includes('data-opal-open="search-dialog"'), '#search-trigger must declare data-opal-open="search-dialog"');
  assert.ok(html.includes('id="category-tabs" data-opal="toggle-group" data-mode="pressed"'), '#category-tabs must declare Opal toggle-group hooks');
  assert.ok(html.includes('id="status-tabs" data-opal="toggle-group" data-mode="pressed"'), '#status-tabs must declare Opal toggle-group hooks');

  // validateOutput rejects missing importmap when opalHashes are provided
  assert.throws(
    () =>
      validateOutput(html.replace(/<script type="importmap">[\s\S]*?<\/script>/, ''), 'index.html', {
        opalHashes: { 'theme-toggle': 'deadbeef' },
        distDir: DIST,
      }),
    /missing <script type="importmap">/
  );

  // No vendored opal/ directory; @joshmateo/opal resolves from node_modules and CLI checks pass cleanly
  assert.equal(fs.existsSync(path.join(ROOT, 'opal')), false, 'vendored opal/ directory must be removed');
  const opalStructuralPath = fileURLToPath(import.meta.resolve('@joshmateo/opal/structural.css'));
  assert.ok(
    opalStructuralPath.includes(`${path.sep}node_modules${path.sep}@joshmateo${path.sep}opal${path.sep}`),
    '@joshmateo/opal/structural.css must resolve from node_modules/@joshmateo/opal'
  );
  assert.ok(fs.existsSync(opalStructuralPath), '@joshmateo/opal/structural.css must exist');

  const lintOut = execFileSync(
    process.execPath,
    [path.join(ROOT, 'node_modules/@joshmateo/opal/tools/headless-lint.mjs')],
    { encoding: 'utf8' }
  );
  assert.match(lintOut, /clean/);
  const contractOut = execFileSync(
    process.execPath,
    [path.join(ROOT, 'node_modules/@joshmateo/opal/tools/contract-check.mjs'), '--strict', path.join(DIST, 'styles/main.css')],
    { encoding: 'utf8' }
  );
  assert.match(contractOut, /all required tokens present/);
});


