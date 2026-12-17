// A small static server for the demo folder, plus shared helpers for the pipeline scripts (at the end).
// The server serves the demo folder under /demo/ like the published site,
// so a URL that is not relative breaks here as it would there.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PREFIX = '/demo/';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};

function listen(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => { server.off('listening', onListening); reject(err); };
    const onListening = () => { server.off('error', onError); resolve(server.address().port); };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}

/** Start on the first free port in 8111..8119, or any free port. Resolves to { url, close() }. */
export async function startServer(ports = [8111, 8112, 8113, 8114, 8115, 8116, 8117, 8118, 8119, 0]) {
  const server = http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, 'http://localhost');
      if (!u.pathname.startsWith(PREFIX)) { res.writeHead(404); res.end('Not found'); return; }
      let rel = decodeURIComponent(u.pathname.slice(PREFIX.length));
      if (rel === '' || rel.endsWith('/')) rel += 'index.html';
      const file = path.resolve(ROOT, rel);
      if (!file.startsWith(ROOT + path.sep) || file.includes(`${path.sep}.git${path.sep}`)) { res.writeHead(403); res.end('Forbidden'); return; }
      const body = await fs.readFile(file);
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  });
  let port = null;
  for (const p of ports) {
    try { port = await listen(server, p); break; } catch { /* port in use, try the next */ }
  }
  if (port === null) throw new Error('No free port for the test server');
  return {
    url: `http://127.0.0.1:${port}${PREFIX}`,
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Shared helpers for the pipeline scripts (run-tests, intended-use-guard, write-release-record). They keep the demo
// self-contained: everything is found relative to this folder, and nothing is written outside it.

import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fsSync from 'node:fs';

/** Playwright: PLAYWRIGHT_PATH, then playwright-core or playwright from this folder's node_modules, then the sandbox copy. */
export async function loadPlaywright() {
  const req = createRequire(path.join(ROOT, 'package.json'));
  // Only this folder's own node_modules, not an enclosing project's.
  const own = ['playwright-core', 'playwright'].map((n) => path.join(ROOT, 'node_modules', n)).filter((p) => fsSync.existsSync(p));
  const candidates = [process.env.PLAYWRIGHT_PATH, ...own, '/opt/npm-tools/node_modules/playwright'].filter(Boolean);
  for (const c of candidates) {
    try {
      const mod = req(c);
      if (mod && mod.chromium) return mod;
    } catch { /* try the next */ }
  }
  throw new Error('Playwright was not found: run npm install in the demo folder, or set PLAYWRIGHT_PATH to a Playwright install.');
}

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/usr/bin/microsoft-edge', '/snap/bin/chromium',
];

/** Chrome: CHROME_PATH, then the usual macOS and Linux locations. */
export function findChrome() {
  const env = process.env.CHROME_PATH;
  if (env) {
    if (fsSync.existsSync(env)) return env;
    throw new Error(`CHROME_PATH is set to ${env}, but there is no file there.`);
  }
  const found = CHROME_CANDIDATES.find((p) => fsSync.existsSync(p));
  if (found) return found;
  throw new Error('No Chrome was found: install Google Chrome, or set CHROME_PATH to a Chrome, Chromium or Edge executable.');
}

/** Launch headless Chrome with the helpers above. */
export async function launchChrome(extraArgs = []) {
  const { chromium } = await loadPlaywright();
  return chromium.launch({ executablePath: findChrome(), headless: true, args: ['--disable-background-networking', '--no-first-run', '--no-default-browser-check', ...extraArgs] });
}

/**
 * Git facts, only when this folder is itself the root of a git repository. Inside an enclosing repository (or with
 * no git at all) the commits would describe something else, so they are null and gitNote says why.
 */
export function gitFacts() {
  const run = (...a) => { try { return execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };
  const top = run('rev-parse', '--show-toplevel');
  let isRoot = false;
  try { isRoot = !!top && fsSync.realpathSync(top) === fsSync.realpathSync(ROOT); } catch { isRoot = false; }
  if (!isRoot) {
    const gitNote = top
      ? 'The demo folder is inside a larger git repository, not its own, so no commits are recorded here; the sha256 hashes identify the files.'
      : 'The demo folder has no git history here, so no commits are recorded; the sha256 hashes identify the files.';
    return { isRoot: false, gitNote, head: null, lastCommit: () => null, dirty: () => null };
  }
  return {
    isRoot: true,
    gitNote: null,
    head: run('rev-parse', '--short', 'HEAD'),
    /** The last commit touching a path, or null if it has none. */
    lastCommit: (p) => run('log', '-1', '--format=%h', '--', p) || null,
    /** True when the path has uncommitted or untracked changes. */
    dirty: (p) => !!run('status', '--porcelain', '--', p),
  };
}

export function sha256File(file) {
  try { return crypto.createHash('sha256').update(fsSync.readFileSync(file)).digest('hex'); } catch { return null; }
}

/** One hash for a folder: every file's relative path and content hash, in sorted order. */
export function sha256Dir(dir) {
  if (!fsSync.existsSync(dir)) return null;
  const files = [];
  const walk = (d) => {
    for (const e of fsSync.readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else if (e.isFile()) files.push(p);
    }
  };
  walk(dir);
  const h = crypto.createHash('sha256');
  for (const f of files.sort()) h.update(`${path.relative(dir, f).split(path.sep).join('/')}\0${sha256File(f)}\n`);
  return h.digest('hex');
}

/**
 * The hashes that identify what was tested, whatever git says: the spec, the tests, the screen, the readings service's
 * data (platform/services/readings.js) and the whole platform folder the screen runs on (contract, client, mock server,
 * services).
 */
export function demoHashes(screenFile = path.join(ROOT, 'flow', 'screen.js')) {
  return {
    spec: sha256File(path.join(ROOT, 'spec', 'slice.json')),
    tests: sha256Dir(path.join(ROOT, 'tests')),
    screen: sha256File(screenFile),
    service: sha256File(path.join(ROOT, 'platform', 'services', 'readings.js')),
    platform: sha256Dir(path.join(ROOT, 'platform')),
  };
}
