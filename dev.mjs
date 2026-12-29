#!/usr/bin/env node
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { spawn } from 'node:child_process';
import { ROOT, SRC, DATA_DIR, DIST } from './compiler/utils.mjs';

const PORT = Number(process.env.PORT || process.env.DEV_PORT || 8000);
const HOST = process.env.HOST || '127.0.0.1';
const BUILD_SCRIPT = path.join(ROOT, 'build.mjs');
const COMPILER_DIR = path.join(ROOT, 'compiler');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

let building = false;
let pendingTrigger = '';

function runDevBuild(trigger = 'initial') {
  if (building) {
    pendingTrigger = trigger;
    return Promise.resolve();
  }
  building = true;
  const start = performance.now();
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [BUILD_SCRIPT], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => { stdout += c.toString(); });
    child.stderr.on('data', (c) => { stderr += c.toString(); });
    child.on('close', (code) => {
      const ms = (performance.now() - start).toFixed(1);
      if (code === 0) {
        console.log(`[dev] ${stdout.trim() || 'Build complete'} (${ms}ms · ${trigger})`);
      } else {
        console.error(`[dev] Build failed in ${ms}ms (${trigger}):\n${stderr.trim() || stdout.trim()}`);
      }
      building = false;
      resolvePromise();
      if (pendingTrigger) {
        const next = pendingTrigger;
        pendingTrigger = '';
        runDevBuild(next);
      }
    });
  });
}

await runDevBuild('initial');

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url || '/', `http://${HOST}:${PORT}`);
  let relPath = decodeURIComponent(urlObj.pathname);
  if (relPath.endsWith('/')) relPath += 'index.html';

  const safePath = path.normalize(path.join(DIST, relPath));
  if (!safePath.startsWith(DIST)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.readFile(safePath, (err, buf) => {
    if (err) {
      res.writeHead(err.code === 'ENOENT' ? 404 : 500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(err.code === 'ENOENT' ? 'Not Found' : 'Internal Server Error');
      return;
    }
    const ext = path.extname(safePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(buf);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`[dev] Serving dist/ at http://${HOST}:${PORT}`);
});

let debounceTimer = null;
function watchTree(dir, label) {
  if (!fs.existsSync(dir)) return;
  fs.watch(dir, { recursive: true }, (_event, filename) => {
    if (!filename || filename.endsWith('.DS_Store')) return;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      runDevBuild(`${label}/${filename}`);
    }, 60);
  });
}

watchTree(SRC, 'src');
watchTree(COMPILER_DIR, 'compiler');
watchTree(DATA_DIR, 'data');
