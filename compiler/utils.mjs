import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SRC = path.join(ROOT, 'src');
export const PUBLIC = path.join(ROOT, 'public');
export const DATA_DIR = path.join(ROOT, 'data');
export const ASSETS_DIR = path.join(ROOT, 'assets');
export const DIST = path.join(ROOT, 'dist');

export const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

export const write = (rel, content, rootDir = DIST) => {
  const outPath = path.join(rootDir, rel);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, content, 'utf8');
};

export const copyDirRecursive = (srcDir, destDir) => {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name === '.DS_Store') continue;
    const srcFull = path.join(srcDir, entry.name);
    const destFull = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcFull, destFull);
    } else {
      fs.copyFileSync(srcFull, destFull);
    }
  }
};

export const escapeHtml = (str = '') =>
  String(str)
    .replace(/&(?!amp;|lt;|gt;|quot;|#)/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
