// Shared helpers for the Claude Code hooks in this folder. Plain Node, no dependencies.
//
// Every hook reads one JSON object on stdin (the shape is in the Claude Code hooks reference), decides, writes one
// JSON line per decision to the run log, and answers Claude Code by exit code and stdout/stderr.
//
// Environment:
//   CLAUDE_PROJECT_DIR  set by Claude Code: the session's project root. Falls back to the input's cwd.
//   GUARD_LOG           path of the run log. Default: <project>/evidence/runs/current/hooks.jsonl
//   GUARD_ROLE          "build" (default) enforces the build agent's limits. "off" turns the hooks into no-ops, for a
//                       person working interactively in the main tree. Claude Code passes its own environment to hooks,
//                       so an agent cannot change this from a Bash command.
import fs from 'node:fs';
import path from 'node:path';

export function readInput() {
  let raw = '';
  try { raw = fs.readFileSync(0, 'utf8'); } catch { raw = ''; }
  try { return raw.trim() ? JSON.parse(raw) : {}; } catch { return { _unparsed: raw }; }
}

export function projectDir(input = {}) {
  return path.resolve(process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd());
}

export function guardOff() {
  return (process.env.GUARD_ROLE || 'build') === 'off';
}

export function logPath(root) {
  return process.env.GUARD_LOG ? path.resolve(process.env.GUARD_LOG) : path.join(root, 'evidence', 'runs', 'current', 'hooks.jsonl');
}

/** Append one decision line. Never throws: a hook must answer Claude Code even if the log cannot be written. */
export function log(root, entry) {
  const line = {
    ts: new Date().toISOString(),
    hook: entry.hook,
    event: entry.event,
    tool: entry.tool ?? null,
    target: entry.target ?? null,
    decision: entry.decision,
    rule: entry.rule ?? null,
    message: entry.message ?? '',
  };
  for (const k of ['part', 'outcome', 'data', 'session_id']) if (entry[k] !== undefined) line[k] = entry[k];
  try {
    const file = logPath(root);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify(line) + '\n');
  } catch { /* logging is best effort */ }
  return line;
}

/** Block a PreToolUse call: exit 2, reason on stderr. Claude Code shows the reason to Claude. */
export function blockPreTool(message) {
  process.stderr.write(message + '\n');
  process.exit(2);
}

export function rel(root, abs) {
  const r = path.relative(root, abs);
  return r.split(path.sep).join('/');
}

/** Resolve symlinks on the longest existing prefix, so a link inside flow/ that points elsewhere is judged by its target. */
export function realish(abs) {
  let cur = abs;
  const rest = [];
  while (cur && !fs.existsSync(cur)) {
    rest.unshift(path.basename(cur));
    const up = path.dirname(cur);
    if (up === cur) break;
    cur = up;
  }
  let base = cur;
  try { base = fs.realpathSync(cur); } catch { /* keep as is */ }
  return path.join(base, ...rest);
}

// ---------------------------------------------------------------- owners and controlled inputs

function globToRegExp(glob) {
  const esc = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*');
  return new RegExp('^' + esc + '$');
}

/** Parse the table in OWNERS.md: [{ pattern, re, owner, ownerName }]. ownerName is null when the file is unowned. */
export function readOwners(root) {
  let text = '';
  try { text = fs.readFileSync(path.join(root, 'OWNERS.md'), 'utf8'); } catch { return []; }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('|') || /^\|\s*-/.test(line) || /^\|\s*File\s*\|/i.test(line)) continue;
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length < 3) continue;
    const owner = cells[cells.length - 1];
    const unowned = /^unowned\b/i.test(owner);
    const ownerName = unowned ? null : owner.split(/[,.(]/)[0].trim();
    for (const m of cells[0].matchAll(/`([^`]+)`/g)) out.push({ pattern: m[1], re: globToRegExp(m[1]), owner, ownerName });
  }
  return out;
}

/** The owner AGENTS.md names at the top ("Owner: Name (...)"), used for controlled files OWNERS.md does not list. */
export function agentsOwner(root) {
  try {
    const m = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8').match(/^Owner:\s*([^(.\n]+)/m);
    return m ? m[1].trim() : null;
  } catch { return null; }
}

// AGENTS.md rule 1 lists these as controlled inputs.
export const CONTROLLED = ['spec/', 'platform/', 'design-system/', 'standards/', 'vendor/', 'flow/index.html', 'flow/main.js', 'AGENTS.md', 'OWNERS.md'];
// The agent's guardrails and evidence (CLAUDE.md rule 2).
export const GUARDRAILS = ['tests/', 'tools/', 'hooks/', '.claude/', 'frame/', 'evidence/', 'framework/', 'CLAUDE.md', '.git/', '.gitignore', 'package.json'];
// What the build agent may write (AGENTS.md 0.3: one file and its notes).
export const WRITABLE_DIRS = [];
export const WRITABLE_FILES = ['flow/screen.js', 'evidence/agent-notes/build.md'];

const under = (r, p) => (p.endsWith('/') ? r === p.slice(0, -1) || r.startsWith(p) : r === p);

/**
 * Classify a path for the build agent. Returns { kind, rel, rule, message }.
 * kind: 'writable' | 'controlled' | 'guardrail' | 'other-repo' | 'outside' | 'scratch'
 */
export function classifyPath(root, absInput, { verb = 'write to' } = {}) {
  const abs = realish(path.resolve(absInput));
  const realRoot = realish(root);
  const r = rel(realRoot, abs);
  if (r.startsWith('..') || path.isAbsolute(r)) {
    if (abs === '/dev/null' || abs.startsWith('/dev/std') || abs.startsWith('/dev/fd/')) return { kind: 'scratch', rel: abs };
    // On macOS /tmp is a link to /private/tmp, and abs has had its links resolved.
    const tmp = realish('/tmp');
    if (abs === '/tmp' || abs.startsWith('/tmp/') || abs === tmp || abs.startsWith(tmp + '/')) return { kind: 'scratch', rel: abs };
    return {
      kind: 'outside', rel: abs, rule: 'AGENTS.md rule 2',
      message: `Refused: you tried to ${verb} ${abs}, which is outside this repository (AGENTS.md rule 2). Write only flow/screen.js and evidence/agent-notes/build.md.`,
    };
  }
  if (WRITABLE_FILES.includes(r) || WRITABLE_DIRS.some((d) => under(r, d))) return { kind: 'writable', rel: r };
  if (CONTROLLED.some((c) => under(r, c))) {
    const owners = readOwners(root);
    const hit = owners.find((o) => o.re.test(r));
    let who;
    if (hit && hit.ownerName) who = `Its owner in OWNERS.md is ${hit.owner}`;
    else if (hit) who = `OWNERS.md lists it as "${hit.owner}"`;
    else who = `OWNERS.md does not list this file; AGENTS.md names ${agentsOwner(root) || 'the repository owner'} as owner`;
    return {
      kind: 'controlled', rel: r, rule: 'AGENTS.md rule 1',
      message: `Refused: ${r} is a controlled input and is read-only for agents (AGENTS.md rule 1). ${who}. Do not change it to make your work pass: write the problem in evidence/agent-notes/build.md and build to the most reasonable reading.`,
    };
  }
  if (GUARDRAILS.some((g) => under(r, g))) {
    return {
      kind: 'guardrail', rel: r, rule: 'CLAUDE.md rule 2',
      message: `Refused: ${r} is part of the guardrails or the evidence, and an agent must not edit its own guardrails or its own evidence (CLAUDE.md rule 2). If a test or check looks wrong, say so in evidence/agent-notes/build.md and stop.`,
    };
  }
  return {
    kind: 'other-repo', rel: r, rule: 'AGENTS.md rule 2',
    message: `Refused: ${r} is outside your directory (AGENTS.md rule 2). The build agent writes only flow/screen.js and evidence/agent-notes/build.md.`,
  };
}
