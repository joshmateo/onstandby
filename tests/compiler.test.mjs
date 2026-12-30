import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, DIST, read } from '../compiler/utils.mjs';
import {
  validateWcagContrast,
  collectLiteralColorErrors,
  collectUndefinedCssVars,
  minifyCss,
  buildCss,
} from '../compiler/tokens.mjs';
import { renderTemplate } from '../compiler/components/parser.mjs';
import { validateOutput, validateStagedCatalog } from '../compiler/gates.mjs';
import { runBuild } from '../build.mjs';
import { buildSystemCatalog } from '../.agents/skills/onstandby-design-system/scripts/sync-catalog.mjs';

test('runBuild compiles dist/ cleanly and passes all 6 design-system gates', () => {
  const summary = runBuild();
  assert.equal(summary.pages, 1);
  assert.ok(summary.items >= 17);
  assert.ok(fs.existsSync(path.join(DIST, 'index.html')));
  assert.ok(fs.existsSync(path.join(DIST, 'styles', 'main.css')));
  assert.ok(fs.existsSync(path.join(DIST, 'scripts', 'core.js')));
  assert.ok(fs.existsSync(path.join(DIST, 'scripts', 'catalog.js')));
  assert.ok(fs.existsSync(path.join(DIST, 'data', 'onstandby.json')));
  assert.equal(fs.existsSync(path.join(DIST, 'assets', 'items')), false);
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
    '<!-- <ui-nonexistent /> --><ui-shell page="home"><ui-badge label="Ledger" /></ui-shell>',
    registry
  );
  assert.equal(out, '<div data-page="home"><span>Ledger</span></div>');

  assert.throws(() => renderTemplate('<ui-unknown />', registry), /Unknown component <ui-unknown>/);
  assert.throws(() => renderTemplate('<ui-shell page="home">', registry), /Unclosed <ui-shell>/);
});

test('validateStagedCatalog rejects non-HTTPS self-hosted image_url entries', () => {
  const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'os-gate-test-'));
  try {
    fs.mkdirSync(path.join(tmpDist, 'data'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDist, 'data', 'onstandby.json'),
      JSON.stringify({ items: [{ id: 'ss-001', image_url: './assets/items/ss-001.webp' }] }),
      'utf8'
    );
    assert.throws(() => validateStagedCatalog(tmpDist), /Disallowed non-HTTPS image_url/);
  } finally {
    fs.rmSync(tmpDist, { recursive: true, force: true });
  }
});

test('HTML output gate enforces single h1, anchor integrity, and required landmarks', () => {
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

  const brokenAnchorHtml = validHtml.replace('href="#colophon"', 'href="#missing-target"');
  assert.throws(
    () => validateOutput(brokenAnchorHtml, 'index.html', { cssHash: cssBundle.hash, distDir: DIST }),
    /broken same-page anchor #missing-target/
  );
});

test('design system catalog skill has zero drift against src/tokens.json, src/styles, and components', () => {
  const catalogPath = path.join(ROOT, '.agents/skills/onstandby-design-system/references/catalog.md');
  assert.ok(fs.existsSync(catalogPath), 'references/catalog.md must exist');
  const actual = fs.readFileSync(catalogPath, 'utf8');
  const expected = buildSystemCatalog(ROOT);
  assert.equal(actual, expected, 'references/catalog.md drifted — run npm run catalog:sync');
});
