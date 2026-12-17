// Helpers shared by tools/run-build.mjs and tools/test-hooks.mjs. Plain Node, no dependencies, macOS and Linux.
//
// The demo directory may be its own git repository, or a plain folder inside someone else's repository. These
// helpers never depend on which, and never read or write anything outside the demo directory except the temporary
// workspace they create.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

// Never copied into a workspace: other repositories' metadata, earlier runs, local test output, dependencies, and
// any dotenv file (credentials stay where they are).
const SKIP_TOP = new Set(['evidence/runs', 'evidence/latest', 'node_modules', 'tmp']);
const isSkipped = (rel) => {
  const parts = rel.split('/');
  if (parts.includes('.git')) return true;
  if (/^\.env(\..*)?$/.test(parts[parts.length - 1])) return true;
  return [...SKIP_TOP].some((s) => rel === s || rel.startsWith(s + '/'));
};

/** Copy the demo directory to dest, leaving out what isSkipped names. Symlinks are copied as links. */
export function copyDemo(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(src, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (isSkipped(r)) continue;
      const from = path.join(src, r);
      const to = path.join(dest, r);
      if (e.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(from), to);
      else if (e.isDirectory()) { fs.mkdirSync(to, { recursive: true }); walk(r); }
      else if (e.isFile()) fs.copyFileSync(from, to);
    }
  };
  walk('');
}

/** A fresh, real directory in the system temp folder (realpath, so /var and /private/var on macOS agree). */
export function makeTempDir(prefix) {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

const NEUTRAL = ['-c', 'user.name=Build runner (framework)', '-c', 'user.email=agents@example.invalid', '-c', 'commit.gpgsign=false'];

/**
 * git init in dir and commit everything as the baseline, under a neutral identity, with no hooks and no signing,
 * whatever the person's global git settings are. Afterwards the repository's own hooks/git is set as its hooks path
 * (if present), so later commits in it go through change control. Returns the baseline commit id.
 */
export function initRepo(dir, message) {
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  g('init', '-q');
  g('config', 'commit.gpgsign', 'false');
  g('config', 'tag.gpgsign', 'false');
  const empty = path.join(dir, '.git', 'no-hooks');
  fs.mkdirSync(empty, { recursive: true });
  g('config', 'core.hooksPath', empty);
  g('add', '-A');
  g(...NEUTRAL, 'commit', '-q', '--allow-empty', '-m', message);
  if (fs.existsSync(path.join(dir, 'hooks', 'git'))) g('config', 'core.hooksPath', path.join(dir, 'hooks', 'git'));
  return g('rev-parse', 'HEAD');
}

export function commitAll(dir, message) {
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  g('add', '-A');
  g(...NEUTRAL, '-c', `core.hooksPath=${path.join(dir, '.git', 'no-hooks')}`, 'commit', '-q', '--allow-empty', '-m', message);
  return g('rev-parse', 'HEAD');
}

/** Is dir the root of its own git repository? Looks only at dir itself, never at a parent. */
export const isOwnGitRoot = (dir) => fs.existsSync(path.join(dir, '.git'));

export const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** Every file under the given repository-relative paths (files or folders), sorted, with its sha256. */
export function hashPaths(root, rels) {
  const out = [];
  const walk = (rel) => {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) return;
    const st = fs.lstatSync(abs);
    if (st.isDirectory()) for (const n of fs.readdirSync(abs).sort()) walk(`${rel.replace(/\/$/, '')}/${n}`);
    else if (st.isFile()) out.push({ path: rel, sha256: sha256(abs) });
  };
  for (const r of rels) walk(r.replace(/\/$/, ''));
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

// ---------------------------------------------------------------- credentials

/**
 * Read only the named keys from a dotenv-style file. Supports KEY=value, export KEY=value, quotes, comments.
 * Returns { values, found: [names] }. Never throws with a value in the message.
 */
export function readEnvFile(file, names) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { throw new Error(`Could not read the env file ${file} (${e.code || 'error'}).`); }
  const values = {};
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m || !names.includes(m[1])) continue;
    let v = m[2];
    if (/^"(.*)"$/.test(v)) v = v.slice(1, -1).replace(/\\n/g, '\n').replace(/\\"/g, '"');
    else if (/^'(.*)'$/.test(v)) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    if (v) values[m[1]] = v;
  }
  return { values, found: Object.keys(values) };
}

/** A function that replaces each secret, and anything shaped like an Anthropic key, with [REDACTED]. */
export function makeRedactor(secrets) {
  const list = [...new Set(secrets.filter((s) => typeof s === 'string' && s.length >= 8))].sort((a, b) => b.length - a.length);
  return (text) => {
    if (typeof text !== 'string' || !text) return text;
    let out = text;
    for (const s of list) out = out.split(s).join('[REDACTED]');
    return out.replace(/sk-ant-[A-Za-z0-9_-]{8,}/g, '[REDACTED]');
  };
}

const TEXT = /\.(json|jsonl|md|txt|js|mjs|html|css|log)$/i;
/** Rewrite every text file under dir through redact. Returns the number of files changed. */
export function redactTree(dir, redact) {
  let changed = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && TEXT.test(e.name)) {
        const t = fs.readFileSync(p, 'utf8');
        const r = redact(t);
        if (r !== t) { fs.writeFileSync(p, r); changed++; }
      }
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return changed;
}
