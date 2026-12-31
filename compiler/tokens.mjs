import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { read } from './utils.mjs';

function resolveTokenValue(raw, primitives, keyName, depth = 0) {
  if (depth > 8) {
    throw new Error(`Token reference cycle exceeded max depth while resolving "${keyName}"`);
  }
  if (typeof raw !== 'string') return String(raw);

  const resolved = raw.replace(/\{([a-z0-9_-]+)\.([a-z0-9_-]+)\}/gi, (_match, group, name) => {
    const bucket = primitives?.[group];
    const hit = bucket?.[name];
    if (hit === undefined) {
      throw new Error(`Unresolved primitive reference "{${group}.${name}}" in token "${keyName}"`);
    }
    return hit;
  });

  return /\{[a-z0-9_-]+\.[a-z0-9_-]+\}/i.test(resolved)
    ? resolveTokenValue(resolved, primitives, keyName, depth + 1)
    : resolved;
}

function resolveThemeValue(key, theme, primitives, seen = new Set()) {
  if (seen.has(key)) throw new Error(`Token var() cycle: ${[...seen, key].join(' -> ')}`);
  seen.add(key);
  if (!(key in theme)) throw new Error(`Unknown theme token "--${key}"`);
  const value = resolveTokenValue(theme[key], primitives, key);
  const m = typeof value === 'string' && value.trim().match(/^var\(\s*--([a-z0-9_-]+)\s*(?:,\s*(.+))?\)$/i);
  if (!m) return value;
  if (m[1] in theme) return resolveThemeValue(m[1], theme, primitives, seen);
  if (m[2] !== undefined) return m[2].trim();
  throw new Error(`"--${key}" references undefined token "--${m[1]}"`);
}

function parseCssColor(str, backdrop, label = str) {
  const s = String(str).trim();
  let rgba = null;
  const hex = s.match(/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (hex) {
    let h = hex[1];
    if (h.length <= 4) h = [...h].map((c) => c + c).join('');
    rgba = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
    rgba.push(h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1);
  } else {
    const fn = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*(?:[,/]\s*([\d.]+%?))?\s*\)$/i);
    if (fn) {
      const alphaRaw = fn[4];
      const alpha = alphaRaw === undefined ? 1 : alphaRaw.endsWith('%') ? Number(alphaRaw.slice(0, -1)) / 100 : Number(alphaRaw);
      rgba = [Number(fn[1]), Number(fn[2]), Number(fn[3]), alpha];
    }
  }
  if (!rgba || rgba.some((n) => !Number.isFinite(n)) || rgba.slice(0, 3).some((n) => n < 0 || n > 255) || rgba[3] < 0 || rgba[3] > 1) {
    throw new Error(`Contrast check cannot parse color "${s}" (${label}). Use hex or rgb()/rgba().`);
  }
  const [r, g, b, a] = rgba;
  if (a === 1) return [r, g, b];
  if (!backdrop) throw new Error(`Translucent color "${s}" (${label}) needs a backdrop to check contrast`);
  return [r, g, b].map((c, i) => Math.round(c * a + backdrop[i] * (1 - a)));
}

function relativeLuminance([r, g, b]) {
  const [rs, gs, bs] = [r, g, b].map((c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}

function contrastRatio(c1, c2) {
  const l1 = relativeLuminance(c1);
  const l2 = relativeLuminance(c2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function validateWcagContrast(tokens) {
  const { primitives = {}, themes = {}, contrast } = tokens;
  if (!contrast || !Array.isArray(contrast.text) || !contrast.focus || !Array.isArray(contrast.fills)) {
    throw new Error('src/tokens.json must define contrast.text, contrast.focus, and contrast.fills');
  }
  const failures = [];
  const fmt = (n) => n.toFixed(2);

  for (const themeName of ['paper', 'ink']) {
    const theme = { ...themes.paper, ...themes[themeName] };
    const color = (key, backdrop) =>
      parseCssColor(resolveThemeValue(key, theme, primitives), backdrop, `${themeName} --${key}`);
    const surfaces = { bg: color('bg'), 'surface-card': color('surface-card') };

    for (const key of contrast.text) {
      for (const [name, rgb] of Object.entries(surfaces)) {
        const r = contrastRatio(color(key, rgb), rgb);
        if (r < 4.5) failures.push(`${themeName}: --${key} on --${name} is ${fmt(r)}:1 (text requires >= 4.5:1)`);
      }
    }

    for (const [name, rgb] of Object.entries(surfaces)) {
      const r = contrastRatio(color(contrast.focus, rgb), rgb);
      if (r < 3) failures.push(`${themeName}: focus ring --${contrast.focus} on --${name} is ${fmt(r)}:1 (requires >= 3:1)`);
    }

    for (const [fillKey, inkKey] of contrast.fills) {
      const fill = color(fillKey, surfaces.bg);
      const r = contrastRatio(color(inkKey, fill), fill);
      if (r < 4.5) failures.push(`${themeName}: --${inkKey} on --${fillKey} is ${fmt(r)}:1 (requires >= 4.5:1)`);
    }
  }

  if (failures.length > 0) {
    throw new Error(`WCAG 2.2 AA contrast validation failed:\n- ${failures.join('\n- ')}`);
  }
}

function stripCommentsAndStrings(rawCss) {
  return rawCss.replace(/\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, (m) =>
    m.replace(/[^\n]/g, ' ')
  );
}

function minifyCss(raw) {
  const placeholders = [];
  const stash = (m) => {
    placeholders.push(m);
    return `__STR${placeholders.length - 1}__`;
  };
  const masked = raw.replace(
    /\/\*[\s\S]*?\*\/|url\(\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:[^)"']|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')+)\s*\)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/gi,
    (m) => {
      if (m.startsWith('/*')) return '';
      return stash(m);
    }
  );

  const compacted = masked
    .replace(/\s+/g, ' ')
    .replace(/\s*([{};,])\s*/g, '$1')
    .replace(/:\s+/g, ':')
    .replace(/;}/g, '}')
    .trim();

  let braceDepth = 0;
  let parenDepth = 0;
  for (let i = 0; i < compacted.length; i++) {
    const ch = compacted[i];
    if (ch === '{') braceDepth++;
    else if (ch === '}') {
      braceDepth--;
      if (braceDepth < 0) throw new Error('Compiled CSS has unbalanced braces (unexpected "}")');
    } else if (ch === '(') parenDepth++;
    else if (ch === ')') {
      parenDepth--;
      if (parenDepth < 0) throw new Error('Compiled CSS has unbalanced parentheses (unexpected ")")');
    }
  }
  if (braceDepth !== 0) {
    throw new Error(`Compiled CSS has unbalanced braces (${braceDepth} unclosed "{")`);
  }
  if (parenDepth !== 0) {
    throw new Error(`Compiled CSS has unbalanced parentheses (${parenDepth} unclosed "(")`);
  }

  return compacted.replace(/__STR(\d+)__/g, (_, i) => placeholders[Number(i)]);
}

function collectUndefinedCssVars(rawCss, fileLabel, knownTokens, extraLocalDefs = new Set()) {
  const errors = [];
  if (!rawCss || !rawCss.trim()) return errors;

  const cleaned = stripCommentsAndStrings(rawCss);
  const localDefs = new Set();
  for (const m of cleaned.matchAll(/--([a-zA-Z0-9_-]+)\s*:/g)) {
    localDefs.add(m[1]);
  }

  const varRe = /\bvar\(\s*--([a-zA-Z0-9_-]+)\s*([,)])/g;
  let match;
  while ((match = varRe.exec(cleaned)) !== null) {
    const [, name, delim] = match;
    if (delim === ',') continue;
    if (!knownTokens?.has(name) && !localDefs.has(name) && !extraLocalDefs?.has(name)) {
      const line = cleaned.slice(0, match.index).split('\n').length;
      errors.push(
        `${fileLabel}:${line}: undefined CSS custom property "--${name}" (define in src/tokens.json, declare locally, or provide a var(--${name}, fallback) default)`
      );
    }
  }
  return errors;
}

function validateCssCustomProperties(rawCss, fileLabel, knownTokens, extraLocalDefs = new Set()) {
  const errors = collectUndefinedCssVars(rawCss, fileLabel, knownTokens, extraLocalDefs);
  if (errors.length > 0) {
    throw new Error(`Undefined CSS custom property lint failed:\n- ${errors.join('\n- ')}`);
  }
}

function collectLiteralColorErrors(css, fileLabel) {
  const errors = [];
  const reported = new Set();
  const literalColor =
    /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\s*\(|\b(?:white|black|red|green|blue|gray|grey|orange|yellow|purple|pink)\b/i;

  const cleaned = css.replace(/\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, (m) => {
    if (m.startsWith('/*')) return m.replace(/[^\n]/g, ' ');
    if (/^['"]\s*data:/i.test(m)) return m;
    return `${m[0]}${m.slice(1, -1).replace(/[^\n]/g, ' ')}${m[m.length - 1]}`;
  });

  const declRe = /(?:^|[;{])\s*(-{0,2}[a-z][a-z0-9-]*)\s*:\s*([^;{}]+)(?=[;}])/gi;
  let decl;
  while ((decl = declRe.exec(cleaned)) !== null) {
    const [, prop, value] = decl;
    if (/^(?:-webkit-)?mask(?:-image)?$/i.test(prop)) continue;
    if (literalColor.test(value)) {
      const line = cleaned.slice(0, decl.index).split('\n').length;
      const key = `${line}:${prop}`;
      if (!reported.has(key)) {
        reported.add(key);
        errors.push(`${fileLabel}:${line}: hardcoded color in "${prop}: ${value.trim()}" (use a token from src/tokens.json)`);
      }
    }
  }

  return errors;
}

function buildCss(tokens) {
  const { primitives = {}, themes = {} } = tokens;
  if (!themes.ink || !themes.paper) {
    throw new Error('src/tokens.json must define themes.ink and themes.paper');
  }

  // Guard against leading/trailing whitespace in token keys
  for (const [themeName, bucket] of Object.entries(themes)) {
    for (const key of Object.keys(bucket)) {
      if (key !== key.trim()) {
        throw new Error(`Token key "${key}" in themes.${themeName} contains leading or trailing whitespace`);
      }
    }
  }

  validateWcagContrast(tokens);

  const sharedVars = {
    ...Object.fromEntries(Object.entries(primitives.font || {}).map(([k, v]) => [`font-${k}`, v])),
    ...(primitives.layout || {}),
    ...Object.fromEntries(Object.entries(primitives.type || {}).map(([k, v]) => [`type-${k}`, v])),
    ...(primitives.space || {}),
    ...(primitives.motion || {}),
  };

  const toVars = (obj, indent = '  ') =>
    Object.entries(obj)
      .map(([k, v]) => `${indent}--${k}: ${resolveTokenValue(v, primitives, k)};`)
      .join('\n');

  const paperVars = { ...sharedVars, ...themes.paper };
  const inkMerged = { ...themes.paper, ...themes.ink };
  const tokenNames = new Set([...Object.keys(paperVars), ...Object.keys(themes.ink)]);

  const themeColors = {
    ink: resolveThemeValue('bg', inkMerged, primitives),
    paper: resolveThemeValue('bg', themes.paper, primitives),
  };

  const tokenCss = [
    `:root {\n  color-scheme: light dark;\n${toVars(paperVars)}\n}`,
    `@media (prefers-color-scheme: dark) {\n  :root:not([data-theme="paper"]):not(:has(> head > meta[name="color-scheme"][content="light"])) {\n${toVars(inkMerged, '    ')}\n  }\n}`,
    `:root[data-theme="ink"],\n:root:has(> head > meta[name="color-scheme"][content="dark"]) {\n  color-scheme: dark;\n${toVars(inkMerged)}\n}`,
    `:root[data-theme="paper"],\n:root:has(> head > meta[name="color-scheme"][content="light"]) {\n  color-scheme: light;\n${toVars(themes.paper)}\n}`,
  ].join('\n\n');

  const layerNames = ['base', 'layout', 'components', 'utilities'];
  const layerSources = layerNames.map((name) => ({ name, css: read(`src/styles/${name}.css`).trim() }));

  const coreLocalDefs = new Set();
  for (const { css } of layerSources) {
    const cleaned = stripCommentsAndStrings(css);
    for (const m of cleaned.matchAll(/--([a-zA-Z0-9_-]+)\s*:/g)) {
      coreLocalDefs.add(m[1]);
    }
  }

  const styleErrors = [];
  // Opal structural CSS ships in its own lowest-precedence layer (already wrapped in `@layer opal`).
  const opalStructuralPath = fileURLToPath(import.meta.resolve('@joshmateo/opal/structural.css'));
  const opalCss = fs.readFileSync(opalStructuralPath, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').trim();
  styleErrors.push(...collectLiteralColorErrors(opalCss, '@joshmateo/opal/structural.css'));
  styleErrors.push(...collectUndefinedCssVars(opalCss, '@joshmateo/opal/structural.css', tokenNames, coreLocalDefs));

  const layerCss = layerSources.map(({ name, css }) => {
    const fileLabel = `src/styles/${name}.css`;
    styleErrors.push(...collectLiteralColorErrors(css, fileLabel));
    styleErrors.push(...collectUndefinedCssVars(css, fileLabel, tokenNames, coreLocalDefs));

    const indented = css
      .split('\n')
      .map((line) => (line ? `  ${line}` : ''))
      .join('\n');
    return `@layer ${name} {\n${indented}\n}`;
  });

  if (styleErrors.length > 0) {
    throw new Error(`Design token lint failed:\n- ${styleErrors.join('\n- ')}`);
  }

  const layerOrderDecl = '@layer opal, tokens, base, layout, components, utilities;';
  const banner = '/* GENERATED BY build.mjs — edit src/tokens.json or src/styles/ instead */\n';
  const rawCompiled = [layerOrderDecl, `@layer tokens {\n${tokenCss}\n}`, opalCss, ...layerCss].join('\n\n');
  const compiled = `${banner}${minifyCss(rawCompiled)}\n`;
  const hash = crypto.createHash('sha256').update(compiled).digest('hex').slice(0, 8);

  return {
    compiled,
    hash,
    tokenNames,
    themeColors,
    coreLocalDefs,
    bytes: Buffer.byteLength(compiled, 'utf8'),
  };
}

export {
  resolveTokenValue,
  resolveThemeValue,
  parseCssColor,
  contrastRatio,
  validateWcagContrast,
  collectLiteralColorErrors,
  collectUndefinedCssVars,
  validateCssCustomProperties,
  minifyCss,
  buildCss,
};
