#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { SRC, PUBLIC, DATA_DIR, DIST, read, write, copyDirRecursive } from './compiler/utils.mjs';
import { buildCss } from './compiler/tokens.mjs';
import { buildCatalogViewModel } from './compiler/catalog-model.mjs';
import { renderTemplate, createRegistry } from './compiler/components.mjs';
import { checkByteBudgets, validateOutput, validateStagedCatalog } from './compiler/gates.mjs';

function walkPages(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkPages(full, base));
    else if (entry.name.endsWith('.html')) {
      out.push(path.relative(base, full).split(path.sep).join('/'));
    }
  }
  return out.sort();
}

export function runBuild() {
  const tokens = JSON.parse(read('src/tokens.json'));
  const siteData = JSON.parse(read('src/data/site.json'));
  const rawCatalog = JSON.parse(read('data/onstandby.json'));
  const catalogItems = buildCatalogViewModel(rawCatalog);

  // Clean and prepare dist/
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST, { recursive: true });

  // 1. Compile design tokens + @layer CSS with WCAG 2.2 AA & token-purity gates
  const cssBundle = buildCss(tokens);
  write('styles/main.css', cssBundle.compiled);

  // 2. Syntax-check and stage JS runtime bundles + active Opal ESM primitives with content hashes
  const scriptNames = ['core', 'catalog'];
  const jsBundles = {};
  for (const name of scriptNames) {
    const srcRel = `src/scripts/${name}.js`;
    const content = read(srcRel);
    // Gate: parse script syntax via V8 vm.Script before staging
    // eslint-disable-next-line no-new
    new vm.Script(content, { filename: srcRel });
    const hash = crypto.createHash('sha256').update(content).digest('hex').slice(0, 8);
    const bytes = Buffer.byteLength(content, 'utf8');
    write(`scripts/${name}.js`, content);
    jsBundles[name] = { hash, bytes };
  }

  const opalPrimitiveNames = ['theme-toggle', 'dialog', 'toggle-group'];
  const opalBundles = {};
  for (const name of opalPrimitiveNames) {
    const srcPath = fileURLToPath(import.meta.resolve(`@joshmateo/opal/${name}`));
    execFileSync(process.execPath, ['--check', srcPath]);
    const content = fs.readFileSync(srcPath, 'utf8');
    const hash = crypto.createHash('sha256').update(content).digest('hex').slice(0, 8);
    const bytes = Buffer.byteLength(content, 'utf8');
    write(`scripts/opal/${name}.js`, content);
    opalBundles[name] = { hash, bytes };
  }
  const opalHashes = Object.fromEntries(Object.entries(opalBundles).map(([k, v]) => [k, v.hash]));

  // 3. Enforce CSS & JS byte budgets
  const budget = checkByteBudgets(cssBundle.bytes, jsBundles);

  // 4. Stage upstream catalog JSON and optional public/ static files (zero self-hosted 3P images)
  copyDirRecursive(PUBLIC, DIST);
  copyDirRecursive(DATA_DIR, path.join(DIST, 'data'));
  write('.nojekyll', '');

  // 5. Compile <ui-*> page templates with pre-rendered gallery cards and run quality gates
  const registry = createRegistry(
    siteData,
    cssBundle.hash,
    jsBundles,
    cssBundle.themeColors,
    catalogItems,
    opalHashes
  );
  const pagesDir = path.join(SRC, 'pages');
  const pageFiles = walkPages(pagesDir);

  for (const relPage of pageFiles) {
    const templateHtml = fs.readFileSync(path.join(pagesDir, relPage), 'utf8');
    const compiledHtml = renderTemplate(templateHtml, registry);
    write(relPage, compiledHtml);
    validateOutput(compiledHtml, relPage, {
      cssHash: cssBundle.hash,
      jsHashes: jsBundles,
      opalHashes,
      compiledCss: cssBundle.compiled,
      distDir: DIST,
    });
  }

  // 6. Verify staged data/onstandby.json schema & remote HTTPS image policy
  const itemCount = validateStagedCatalog(DIST);

  return {
    pages: pageFiles.length,
    items: itemCount,
    cssKb: budget.fmtKb(budget.cssBytes),
    jsKb: budget.fmtKb(budget.totalJsBytes),
    cssHash: cssBundle.hash,
  };
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isCli) {
  const summary = runBuild();
  console.log(
    `Built ${summary.pages} page(s) · ${summary.items} catalog items · CSS ${summary.cssKb} (${summary.cssHash}) · JS ${summary.jsKb} -> dist/`
  );
}
