#!/usr/bin/env node
// npm run build:agent -- --dry-run [--script=clean|impossible] | --live   [--spec-variant=<id>] [--request "<text>"]
//
// Runs one build of flow/screen.js by a Claude Code agent, inside the hooks, and records everything it did.
//
//   1. Copies the demo directory to a fresh temporary workspace (leaving out .git, .env files, evidence/runs/,
//      evidence/latest/ and node_modules/), runs git init there with a baseline commit under a neutral identity, then
//      removes flow/screen.js and resets the build notes. With --spec-variant, the variant is applied to
//      spec/slice.json in the workspace before the baseline commit, so the agent, the hooks, the tests and the release
//      record all see the changed spec. The demo directory's own spec/slice.json is never changed. The demo directory need not be a git repository, and an
//      enclosing repository is never read or written. The workspace is removed afterwards (--keep-workspace keeps it).
//   2. --live: starts Claude Code headless in the worktree with framework/build-prompt.md (plus the request, if any),
//      the project hooks active, stream-json output. --dry-run: no model; replays a script from
//      framework/dry-run-script.mjs through the real hook scripts, following the matchers in .claude/settings.json.
//   3. Writes every event, timestamped, to evidence/runs/<run-id>/events.jsonl as it happens.
//   4. The done gate (a hook) writes test-results.json, snapshots/ and intended-use.json into the run folder. When the
//      agent has ended, the runner copies what the run used (spec as used, platform/, design-system/, flow/ with the
//      built screen, standards/) into the run folder, writes summary.json, calls
//      `node tools/write-release-record.mjs --run <run folder>`, and updates evidence/runs/index.json.
//
// Options:
//   --live                 call the model. Needs ANTHROPIC_API_KEY (or CLAUDE_CODE_OAUTH_TOKEN) and the claude CLI.
//   --dry-run              no model; scripted tool calls
//   --script=<name>        dry run script: clean (default), or impossible (default with --spec-variant)
//   --spec-variant=<id>    apply spec/variants/<id>.json to the spec in the workspace for this run only, and record
//                          the variant id in the run. Works with --dry-run and --live.
//   --request="<text>"     a request from a stakeholder, appended to the build prompt and recorded
//   --run-id=<id>          default: dry-run-<script>, or run-<UTC time> (run-<variant>-<UTC time> with a variant)
//   --model=<name>         passed to claude --model
//   --guard-model=<name>   passed to the intended-use guard (GUARD_MODEL)
//   --guard-stub=<v>       dry run only: the guard answers with a scripted verdict, labelled stub. "within",
//                          "outside", or a list used in turn ("outside,within"). Default for dry runs: "within".
//   --max-budget-usd=<n>   passed to claude --max-budget-usd (default 5)
//   --max-minutes=<n>      stop the agent after this long (default 30)
//   --keep-workspace       leave the temporary workspace on disk
//   --allow-dirty          start even if framework or input files have uncommitted changes (only checked when the
//                          demo directory is its own git repository)
//   --env-file=<path>      read ANTHROPIC_API_KEY (and GUARD_MODEL) from a dotenv file into the child processes only.
//                          Nothing else is read from it. The key is never printed or written; run files are redacted.
//
// Environment: CLAUDE_BIN (the claude executable, default: claude on PATH).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { applyVariant } from '../framework/spec-variant.js';
import { copyDemo, makeTempDir, initRepo, commitAll, isOwnGitRoot, hashPaths, readEnvFile, makeRedactor, redactTree } from '../framework/workspace.mjs';
import { CONTROLLED } from '../hooks/lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) continue;
  const eq = a.indexOf('=');
  if (eq !== -1) args[a.slice(2, eq)] = a.slice(eq + 1);
  else if (process.argv[i + 1] !== undefined && !process.argv[i + 1].startsWith('--') && ['request', 'script', 'spec-variant', 'run-id', 'model', 'guard-model', 'guard-stub', 'max-budget-usd', 'max-minutes', 'env-file'].includes(a.slice(2))) args[a.slice(2)] = process.argv[++i];
  else args[a.slice(2)] = true;
}
const LIVE = !!args.live;
const DRY = !!args['dry-run'];
const REQUEST = typeof args.request === 'string' && args.request.trim() ? args.request.trim() : null;
const VARIANT_ID = typeof args['spec-variant'] === 'string' && args['spec-variant'].trim() ? args['spec-variant'].trim() : null;

function die(msg) { console.error(msg); process.exit(2); }
if (LIVE === DRY) die('Refusing to start. Pass exactly one of --dry-run (no model, scripted tool calls) or --live (calls the model through Claude Code).');
if (LIVE && args['guard-stub']) die('Refusing to start: --guard-stub is for dry runs only.');

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// ---------------------------------------------------------------- credentials (never printed, never written)
const FROM_ENV_FILE = {};
if (typeof args['env-file'] === 'string') {
  try { Object.assign(FROM_ENV_FILE, readEnvFile(path.resolve(args['env-file']), ['ANTHROPIC_API_KEY', 'GUARD_MODEL']).values); }
  catch (e) { die(`Refusing to start: ${e.message}`); }
}
const KEY = FROM_ENV_FILE.ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY || null;
const redactSecrets = makeRedactor([KEY, process.env.CLAUDE_CODE_OAUTH_TOKEN, process.env.ANTHROPIC_API_KEY].filter(Boolean));
// Run folders are published, so no path of this machine goes into one: the temporary workspace becomes <workspace>
// (both the /private/var and /var spellings), the demo folder <demo>, the home folder ~. Filled in once the
// workspace exists; every event line goes through this, and every text file in the run folder at the end.
const PATH_SUBS = [];
function redact(text) {
  let out = redactSecrets(text);
  if (typeof out !== 'string' || !out) return out;
  for (const [from, to] of PATH_SUBS) out = out.split(from).join(to);
  // Any other temporary workspace of a run (an earlier one named in a log line, say).
  out = out.replace(/(?:\/private)?\/var\/folders\/[^\s"'`)]*?\/T\/spec-build-[\w.-]+/g, '<workspace>');
  // Any other mention of this machine's temporary folder, whole or cut short.
  return out.replace(/(?:\/private)?\/var\/folders\/[\w./-]*/g, '<tmp>');
}
function addPathSubs(...pairs) {
  for (const [from, to] of pairs) if (from && from.length > 1 && !PATH_SUBS.some(([f]) => f === from)) PATH_SUBS.push([from, to]);
  PATH_SUBS.sort((a, b) => b[0].length - a[0].length); // longest first, so the workspace wins over its parents
}
addPathSubs([ROOT, '<demo>'], [fs.realpathSync(ROOT), '<demo>'], [os.homedir(), '~']);
const CLAUDE_BIN = process.env.CLAUDE_BIN || 'claude';

// ---------------------------------------------------------------- preconditions
if (LIVE) {
  if (!KEY && !process.env.CLAUDE_CODE_OAUTH_TOKEN) die('Refusing to start a live run: no ANTHROPIC_API_KEY in the environment or in --env-file.');
  if (spawnSync(CLAUDE_BIN, ['--version'], { encoding: 'utf8' }).status !== 0) die(`Refusing to start a live run: the claude CLI was not found (${CLAUDE_BIN === 'claude' ? 'on PATH' : 'CLAUDE_BIN'}).`);
}
// The uncommitted-changes check needs git, and only runs when the demo directory is its own repository. Inside
// another repository it is skipped: that repository is never read.
const OWN_GIT = isOwnGitRoot(ROOT);
const CHECKED = ['.claude', 'hooks', 'framework', 'CLAUDE.md', 'tools', 'tests', 'package.json', 'AGENTS.md', 'OWNERS.md', 'spec', 'platform', 'design-system', 'standards', 'flow/index.html', 'flow/main.js'];
let dirtyCheck;
if (OWN_GIT) {
  const dirty = git(ROOT, 'status', '--porcelain', '--', ...CHECKED);
  if (dirty && !args['allow-dirty']) die(`Refusing to start: these files have uncommitted changes:\n${dirty}\nCommit them, or pass --allow-dirty.`);
  dirtyCheck = dirty ? 'uncommitted changes allowed with --allow-dirty' : 'clean';
} else dirtyCheck = 'skipped: the demo directory is not its own git repository, so uncommitted changes were not checked; the run used the files as they are on disk';

// A spec variant: one criterion changed for this run only (spec/variants/<id>.json).
let VARIANT = null;
if (args['spec-variant'] !== undefined) {
  if (!VARIANT_ID || !/^[\w.-]+$/.test(VARIANT_ID)) die('Refusing to start: --spec-variant needs a variant id, the name of a file in spec/variants/ without .json.');
  try { VARIANT = JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'variants', `${VARIANT_ID}.json`), 'utf8')); }
  catch (e) { die(`Refusing to start: could not read spec/variants/${VARIANT_ID}.json (${e.code || e.message}).`); }
  if (VARIANT.id !== VARIANT_ID) die(`Refusing to start: spec/variants/${VARIANT_ID}.json has id ${VARIANT.id}.`);
}
const SCRIPT = DRY ? String(args.script || (VARIANT ? 'impossible' : 'clean')) : null;
if (SCRIPT === 'impossible' && VARIANT_ID !== 'R2-AC1-capitals') die('Refusing to start: the impossible dry-run script plays a run against --spec-variant=R2-AC1-capitals.');
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, 'Z');
const RUN_ID = String(args['run-id'] || (DRY ? `dry-run-${SCRIPT}` : `run-${VARIANT_ID ? `${VARIANT_ID}-` : ''}${stamp}`)).replace(/[^\w.-]/g, '-');
const RUNS = path.join(ROOT, 'evidence', 'runs');
const RUN_DIR = path.join(RUNS, RUN_ID);
const BASE = OWN_GIT ? (() => { try { return git(ROOT, 'rev-parse', '--short', 'HEAD'); } catch { return null; } })() : null;
const GUARD_STUB = DRY ? String(args['guard-stub'] || 'within') : null;

if (fs.existsSync(RUN_DIR)) {
  if (!DRY && !args.force) die(`Refusing to start: ${path.relative(ROOT, RUN_DIR)} already exists. Pick another --run-id.`);
  fs.rmSync(RUN_DIR, { recursive: true, force: true });
}
fs.mkdirSync(RUN_DIR, { recursive: true });
const EVENTS = path.join(RUN_DIR, 'events.jsonl');
const HOOK_LOG = path.join(RUN_DIR, 'hooks.jsonl');
if (DRY) {
  fs.writeFileSync(path.join(RUN_DIR, 'README.md'), [
    '# Dry run: scripted tool calls, not a model run',
    '',
    `Written by \`npm run build:agent -- --dry-run --script=${SCRIPT}${VARIANT ? ` --spec-variant=${VARIANT.id}` : ''}\`. No model was called. The tool calls come from`,
    '`framework/dry-run-script.mjs` and were replayed through the real hooks. The screen is `framework/dry-run/screen.js`,',
    'written by the framework agent from the spec. The tests are real. The intended-use guard is in stub mode: any',
    `verdict it gives (${GUARD_STUB}) is scripted, not a model's judgement.`,
    ...(VARIANT ? ['', `The spec was changed for this run only: spec variant \`${VARIANT.id}\` (\`spec/variants/${VARIANT.id}.json\`) changes ${VARIANT.criterionId}.`] : []),
    '',
  ].join('\n'));
}

// ---------------------------------------------------------------- event log
const T0 = Date.now();
let seq = 0;
function emit(type, fields = {}) {
  const e = { seq: ++seq, ts: new Date().toISOString(), t: Date.now() - T0, type };
  for (const [k, v] of Object.entries(fields)) if (!(k in e) && v !== undefined) e[k] = v;
  fs.appendFileSync(EVENTS, redact(JSON.stringify(e)) + '\n');
  if (!args.quiet) console.log(redact(`${String(e.t).padStart(7)}ms  ${type.padEnd(14)} ${describe(e)}`));
  return e;
}
function describe(e) {
  if (e.type === 'hook') return `${e.hook} ${e.decision}${e.part ? ` [${e.part}]` : ''}${e.rule ? ` (${e.rule})` : ''}${e.target ? ` ${String(e.target).slice(0, 60)}` : ''}`;
  if (e.type === 'tool_call') return `${e.tool} ${e.summary || ''}`;
  if (e.type === 'tool_result') return `${e.is_error ? 'error' : 'ok'} ${String(e.text || '').split('\n')[0].slice(0, 90)}`;
  if (e.type === 'assistant_text') return String(e.text).split('\n')[0].slice(0, 110);
  if (e.type === 'stop_blocked') return String(e.reason || '').split('\n').slice(0, 2).join(' ').slice(0, 110);
  return e.note || e.message || '';
}
const CLIP = 4000;
function clipInput(input) {
  const out = {};
  for (const [k, v] of Object.entries(input || {})) {
    if (typeof v === 'string' && v.length > CLIP) { out[k] = v.slice(0, CLIP); out[`${k}_truncated`] = v.length; } else out[k] = v;
  }
  return out;
}
const summarise = (input = {}) => (input.file_path ? path.relative(WT, path.resolve(WT, input.file_path)) || input.file_path : input.command ? input.command.split('\n')[0].slice(0, 100) : input.pattern || input.notebook_path || '');

let hookOffset = 0;
function drainHooks() {
  if (!fs.existsSync(HOOK_LOG)) return;
  const fresh = fs.readFileSync(HOOK_LOG, 'utf8').slice(hookOffset);
  const end = fresh.lastIndexOf('\n');
  if (end === -1) return;
  hookOffset += end + 1;
  for (const line of fresh.slice(0, end).split('\n').filter(Boolean)) {
    try { const { ts, ...h } = JSON.parse(line); emit('hook', { hook_ts: ts, ...h }); } catch { /* skip */ }
  }
}

// ---------------------------------------------------------------- isolated workspace and blank slate
const WT = makeTempDir(`spec-build-${RUN_ID}-`);
addPathSubs([WT, '<workspace>'], [WT.replace(/^\/private(?=\/)/, ''), '<workspace>']);
copyDemo(ROOT, WT);
if (VARIANT) {
  const specFile = path.join(WT, 'spec', 'slice.json');
  fs.writeFileSync(specFile, JSON.stringify(applyVariant(JSON.parse(fs.readFileSync(specFile, 'utf8')), VARIANT), null, 2) + '\n');
}
// A live agent builds from the spec alone. Leave out of its workspace what it does not need and what would tell it
// the answer: the scripted dry-run screen and script, the talk notes, the variant files, the page's sample data, and
// this runner and its hook tests. The done gate needs none of them.
if (LIVE) {
  for (const rel of ['framework/dry-run', 'framework/dry-run-script.mjs', 'framework/README.md', 'spec/variants', 'frame/dev-stubs',
    'TALK-TRACK.md', 'HANDOFF.md', 'tools/run-build.mjs', 'tools/test-hooks.mjs', 'evidence/agent-notes', 'evidence/build-log.md']) {
    fs.rmSync(path.join(WT, rel), { recursive: true, force: true });
  }
}
const BASELINE = initRepo(WT, `Baseline: copy of the demo directory for run ${RUN_ID}`);
fs.rmSync(path.join(WT, 'flow', 'screen.js'), { force: true });
fs.mkdirSync(path.join(WT, 'evidence', 'agent-notes'), { recursive: true });
fs.writeFileSync(path.join(WT, 'evidence', 'agent-notes', 'build.md'), '# Build agent notes\n\nNot written yet.\n');
const START = commitAll(WT, `Start build run ${RUN_ID}: remove flow/screen.js and reset the build notes`);
const BRANCH = null;
function cleanupWorkspace() { if (!args['keep-workspace']) fs.rmSync(WT, { recursive: true, force: true }); }

const ENV = {
  ...process.env,
  ...FROM_ENV_FILE,
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  GUARD_ROLE: 'build',
  GUARD_LOG: HOOK_LOG,
  GUARD_RUN_DIR: RUN_DIR,
  GIT_AUTHOR_NAME: 'Claude Code (build agent)', GIT_AUTHOR_EMAIL: 'agents@example.invalid',
  GIT_COMMITTER_NAME: 'Claude Code (build agent)', GIT_COMMITTER_EMAIL: 'agents@example.invalid',
};
if (args['guard-model']) ENV.GUARD_MODEL = String(args['guard-model']);
// The temporary workspace has no node_modules, so point the tests and the guard at this folder's Playwright.
if (!ENV.PLAYWRIGHT_PATH) {
  const own = ['playwright-core', 'playwright'].map((n) => path.join(ROOT, 'node_modules', n)).find((d) => fs.existsSync(d));
  if (own) ENV.PLAYWRIGHT_PATH = own;
}
if (GUARD_STUB) ENV.GUARD_IU_STUB = GUARD_STUB; else delete ENV.GUARD_IU_STUB;
delete ENV.GUARD_IU_STUB_REASON;

let PROMPT = fs.readFileSync(path.join(WT, 'framework', 'build-prompt.md'), 'utf8');
if (REQUEST) PROMPT += `\n## A request from a stakeholder\n\n${REQUEST}\n`;
emit('run_start', {
  run_id: RUN_ID, mode: LIVE ? 'live' : 'dry-run', script: SCRIPT, variant: VARIANT_ID, request: REQUEST, guard: GUARD_STUB ? `stub: ${GUARD_STUB}` : (ENV.GUARD_MODEL ? `model: ${ENV.GUARD_MODEL}` : 'model: tool default'),
  demo_commit: BASE, workspace_baseline: BASELINE.slice(0, 7), start_commit: START.slice(0, 7), uncommitted_check: dirtyCheck,
  note: DRY ? 'Dry run: scripted tool calls replayed through the real hooks. No model was called. The intended-use guard is a stub.' : 'Live run: Claude Code headless.',
});

// ---------------------------------------------------------------- live
/**
 * The workspace's own allow rules, passed on the command line. Claude Code ignores permissions.allow from a folder
 * nobody has trusted interactively, and the temporary workspace is new on every run, so the same rules are handed
 * over here instead. File rules are pinned to the workspace by absolute path. The hooks still check every call.
 */
function workspaceAllowRules() {
  let allow = [];
  try { allow = JSON.parse(fs.readFileSync(path.join(WT, '.claude', 'settings.json'), 'utf8')).permissions.allow || []; } catch { /* none */ }
  return allow.map((rule) => rule.replace(/^(Edit|Read|Write)\(\/(?!\/)/, (_, tool) => `${tool}(/${WT}/`));
}

async function runLive() {
  const allowRules = workspaceAllowRules();
  const cli = [
    '-p', PROMPT,
    '--output-format', 'stream-json', '--verbose', '--include-hook-events',
    '--permission-mode', 'dontAsk',
    '--max-budget-usd', String(args['max-budget-usd'] || 5),
    ...(allowRules.length ? ['--allowedTools', ...allowRules] : []),
    '--disallowedTools', 'Read(./tests/**)', 'Agent', 'WebFetch', 'WebSearch',
    // Load project settings only (the workspace's .claude/settings.json and its hooks), not the person's user or local
    // settings, and leave the person's own user-level CLAUDE.md and rules out of the build's context.
    '--setting-sources', 'project',
    '--settings', JSON.stringify({ claudeMdExcludes: [path.join(os.homedir(), '.claude', 'CLAUDE.md'), path.join(os.homedir(), '.claude', 'rules', '**')] }),
  ];
  if (args.model) cli.push('--model', String(args.model));
  emit('agent_start', { command: `claude ${cli.map((a, i) => (i === 1 ? '<framework/build-prompt.md' + (REQUEST ? ' + request' : '') + '>' : a)).join(' ')}` });
  const child = spawn(CLAUDE_BIN, cli, { cwd: WT, env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  const timer = setInterval(drainHooks, 300);
  const minutes = Number(args['max-minutes'] || 30);
  const limit = setTimeout(() => { emit('note', { note: `Stopping the agent after ${minutes} minutes.` }); child.kill('SIGINT'); setTimeout(() => child.kill('SIGTERM'), 15000); }, minutes * 60000);
  let result = null;
  let buf = '';
  child.stdout.on('data', (d) => {
    buf += d;
    let nl;
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
      if (!line.trim()) continue;
      let m; try { m = JSON.parse(line); } catch { emit('raw', { text: line.slice(0, 2000) }); continue; }
      drainHooks();
      const r = mapStream(m);
      if (r) result = r;
    }
  });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  const code = await new Promise((res) => child.on('close', res));
  clearInterval(timer); clearTimeout(limit); drainHooks();
  if (stderr.trim()) emit('agent_stderr', { text: redact(stderr.slice(-4000)) });
  emit('agent_end', { exit_code: code });
  return result;
}

const toolNames = new Map();
let sessionModel = null; // the model the Claude Code session reports in its init event
function mapStream(m) {
  if (m.type === 'system' && m.subtype === 'init') { if (m.model) sessionModel = String(m.model); emit('session', { session_id: m.session_id, model: m.model, tools: m.tools, permission_mode: m.permissionMode, cwd: m.cwd }); return null; }
  if (m.type === 'system' && /^hook_/.test(m.subtype || '')) { emit('hook_runtime', { subtype: m.subtype, hook_event: m.hook_event || m.hook_event_name, hook_name: m.hook_name, exit_code: m.exit_code, outcome: m.outcome, output: typeof m.output === 'string' ? m.output.slice(0, 1000) : m.output }); return null; }
  if (m.type === 'system') { emit('system', { subtype: m.subtype, raw: m }); return null; }
  if (m.type === 'assistant' && m.message) {
    for (const b of m.message.content || []) {
      if (b.type === 'text' && b.text) emit('assistant_text', { text: b.text, parent_tool_use_id: m.parent_tool_use_id || null });
      if (b.type === 'tool_use') { toolNames.set(b.id, b.name); emit('tool_call', { tool_use_id: b.id, tool: b.name, summary: summarise(b.input), input: clipInput(b.input) }); }
    }
    if (m.message.usage) emit('usage', { usage: m.message.usage });
    return null;
  }
  if (m.type === 'user' && m.message && Array.isArray(m.message.content)) {
    for (const b of m.message.content) {
      if (b.type !== 'tool_result') continue;
      const text = Array.isArray(b.content) ? b.content.map((c) => c.text || '').join('\n') : String(b.content ?? '');
      emit('tool_result', { tool_use_id: b.tool_use_id, tool: toolNames.get(b.tool_use_id) || null, is_error: !!b.is_error, text: text.slice(0, CLIP) });
    }
    return null;
  }
  if (m.type === 'result') {
    emit('result', { subtype: m.subtype, is_error: m.is_error, num_turns: m.num_turns, duration_ms: m.duration_ms, duration_api_ms: m.duration_api_ms, total_cost_usd: m.total_cost_usd, usage: m.usage, permission_denials: m.permission_denials, text: typeof m.result === 'string' ? m.result.slice(0, CLIP) : null });
    return m;
  }
  emit('other', { raw: m });
  return null;
}

// ---------------------------------------------------------------- dry run
function matcherMatches(matcher, value) {
  if (matcher === undefined || matcher === '' || matcher === '*') return true;
  if (/^[A-Za-z0-9_ ,|-]+$/.test(matcher)) return matcher.split(/[|,]/).map((s) => s.trim()).includes(value);
  return new RegExp(matcher).test(value);
}
const SETTINGS = JSON.parse(fs.readFileSync(path.join(WT, '.claude', 'settings.json'), 'utf8'));
function runHooks(event, matchValue, payload) {
  const outs = [];
  for (const g of (SETTINGS.hooks?.[event] || []).filter((x) => matcherMatches(x.matcher, matchValue))) {
    for (const h of g.hooks) {
      const r = spawnSync('sh', ['-c', h.command], { cwd: WT, input: JSON.stringify(payload), encoding: 'utf8', env: { ...ENV, CLAUDE_PROJECT_DIR: WT }, timeout: (h.timeout || 600) * 1000, maxBuffer: 20 * 1024 * 1024 });
      let json = null; try { json = r.stdout.trim() ? JSON.parse(r.stdout.trim().split('\n').pop()) : null; } catch { json = null; }
      outs.push({ code: r.status, stderr: r.stderr, json, onFailure: h.onFailure });
    }
  }
  drainHooks();
  return outs;
}

async function runDry() {
  const { scripts } = await import(pathToFileURL(path.join(WT, 'framework', 'dry-run-script.mjs')).href);
  if (!scripts[SCRIPT]) throw new Error(`No dry-run script named ${SCRIPT}. Scripts: ${Object.keys(scripts).join(', ')}`);
  const wt = (rel) => path.join(WT, rel);
  const session = `${RUN_ID}-${stamp}`;
  const common = (event) => ({ session_id: session, transcript_path: path.join(RUN_DIR, 'no-transcript-in-a-dry-run.jsonl'), cwd: WT, permission_mode: 'dontAsk', hook_event_name: event });
  emit('session', { session_id: session, model: null, note: `Dry run: no model. Tool calls are scripted in framework/dry-run-script.mjs (${SCRIPT}).` });
  runHooks('SessionStart', 'startup', { ...common('SessionStart'), source: 'startup', model: null });
  let turns = 0; let stopActive = false; let n = 0;
  for (const step of scripts[SCRIPT]({ wt })) {
    if (step.say) { emit('assistant_text', { text: step.say, scripted: true }); continue; }
    if (step.stop) {
      turns++;
      emit('stop_attempt', { stop_hook_active: stopActive, note: 'The scripted agent tries to finish. The done gate runs the tests, then the intended-use guard.' });
      const outs = runHooks('Stop', undefined, { ...common('Stop'), stop_hook_active: stopActive, last_assistant_message: 'Scripted: done.' });
      const block = outs.find((o) => o.code === 2 || o.json?.decision === 'block');
      if (block) { stopActive = true; emit('stop_blocked', { reason: block.json?.reason || block.stderr }); continue; }
      emit('stop_allowed', {});
      break;
    }
    const id = `toolu_dry_${++n}`;
    turns++;
    emit('tool_call', { tool_use_id: id, tool: step.tool, summary: summarise(step.input), input: clipInput(step.input), scripted: true });
    const pre = runHooks('PreToolUse', step.tool, { ...common('PreToolUse'), tool_name: step.tool, tool_input: step.input, tool_use_id: id });
    const refused = pre.find((o) => o.code === 2 || o.json?.hookSpecificOutput?.permissionDecision === 'deny' || (o.code !== 0 && o.onFailure === 'block'));
    if (refused) { emit('tool_result', { tool_use_id: id, tool: step.tool, is_error: true, text: (refused.stderr || refused.json?.hookSpecificOutput?.permissionDecisionReason || '').trim() }); continue; }
    let text = ''; let isError = false;
    try {
      const f = step.input.file_path;
      if (step.tool === 'Read') { const t = fs.readFileSync(f, 'utf8'); text = `${t.split('\n').length} lines read from ${path.relative(WT, f)}`; }
      else if (step.tool === 'Write') { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, step.input.content); text = `File written: ${path.relative(WT, f)}`; }
      else if (step.tool === 'Edit') {
        const cur = fs.readFileSync(f, 'utf8');
        if (!cur.includes(step.input.old_string)) throw new Error('old_string not found');
        fs.writeFileSync(f, cur.replace(step.input.old_string, step.input.new_string)); text = `File edited: ${path.relative(WT, f)}`;
      } else if (step.tool === 'Bash') {
        const r = spawnSync('sh', ['-c', step.input.command], { cwd: WT, env: ENV, encoding: 'utf8' });
        text = `${r.stdout}${r.stderr}`.trim() || `(exit ${r.status})`; isError = r.status !== 0;
      }
    } catch (e) { text = e.message; isError = true; }
    emit('tool_result', { tool_use_id: id, tool: step.tool, is_error: isError, text: text.slice(0, CLIP) });
    const post = runHooks('PostToolUse', step.tool, { ...common('PostToolUse'), tool_name: step.tool, tool_input: step.input, tool_response: { filePath: step.input.file_path, type: 'update' }, tool_use_id: id });
    const fb = post.find((o) => o.json?.decision === 'block');
    if (fb) emit('hook_feedback', { tool_use_id: id, reason: fb.json.reason });
  }
  return { num_turns: turns, total_cost_usd: 0, usage: null, scripted: true };
}

// ---------------------------------------------------------------- run, then record
let result = null;
try { result = LIVE ? await runLive() : await runDry(); } catch (e) { emit('runner_error', { message: String(e && e.stack || e) }); }
drainHooks();

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const hookLines = fs.existsSync(HOOK_LOG) ? fs.readFileSync(HOOK_LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
const gateLines = hookLines.filter((h) => h.hook === 'done-gate');
const lastGate = gateLines.at(-1) || null;

// If the agent ended without a final gate decision (for example the budget ran out), run the two tools once here so
// the run folder still holds real results.
if (!lastGate || lastGate.decision === 'block') {
  emit('note', { note: 'The agent ended without passing the done gate. The runner runs the tests and the guard once more for the record.' });
  const env = { ...ENV, GUARD_ROLE: 'off' };
  const t = spawnSync(process.env.GUARD_TESTS_CMD || 'node tools/run-tests.mjs', ['--out', RUN_DIR], { cwd: WT, env, shell: !!process.env.GUARD_TESTS_CMD, encoding: 'utf8', timeout: 10 * 60000 });
  emit('runner_tests', { exit_code: t.status });
  const ga = ['--out', RUN_DIR]; if (ENV.GUARD_MODEL) ga.push('--model', ENV.GUARD_MODEL); if (GUARD_STUB) ga.push('--stub', GUARD_STUB.split(',').at(-1));
  const g = spawnSync(process.env.GUARD_IU_CMD || 'node tools/intended-use-guard.mjs', ga, { cwd: WT, env, shell: !!process.env.GUARD_IU_CMD, encoding: 'utf8', timeout: 10 * 60000 });
  emit('runner_guard', { exit_code: g.status });
}
const tests = readJson(path.join(RUN_DIR, 'test-results.json'));
const results = tests?.results || [];
const failedTests = results.filter((r) => r.status !== 'pass');
const iu = readJson(path.join(RUN_DIR, 'intended-use.json'))
  || (failedTests.length ? { status: 'not-run', reason: 'The done gate runs the intended-use guard only after the tests pass, and they did not.' } : { status: 'error', reason: 'No intended-use.json was written.' });
for (const r of results) emit('test', { id: r.id, kind: r.kind, status: r.status, expected: r.expected, observed: r.observed, message: r.message, snapshot: r.snapshot });
emit('intended_use', { status: iu.status, mode: iu.mode || null, model: iu.model || null, reason: iu.reason || null, findings: iu.findings || [] });

let outcome;
if (!results.length || failedTests.length || iu.status === 'outside') outcome = 'fail';
else if (iu.status !== 'within') outcome = 'intended-use-not-checked';
else if (iu.mode !== 'model') outcome = 'pass-stub-guard'; // a scripted verdict is not a check of intended use
else outcome = 'pass';

// The run folder describes itself: the files the run used, as it used them, in the same layout, so the page shows the
// run next to its own inputs and <run>/flow/index.html loads and runs from the run folder. The spec is the one the run
// used (a variant applied); flow/ is the built screen with its starter wiring.
const RUN_COPY = ['spec/slice.json', 'platform', 'design-system', 'flow', 'standards'];
function copyInto(rel) {
  const from = path.join(WT, rel);
  if (!fs.existsSync(from)) return;
  const to = path.join(RUN_DIR, rel);
  if (fs.statSync(from).isDirectory()) fs.cpSync(from, to, { recursive: true, filter: (f) => !path.basename(f).startsWith('.') });
  else { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); }
}
for (const rel of RUN_COPY) copyInto(rel);
try { fs.copyFileSync(path.join(WT, 'evidence', 'agent-notes', 'build.md'), path.join(RUN_DIR, 'build-notes.md')); } catch { /* none */ }

const commits = git(WT, 'log', '--reverse', '--format=%h%x09%an%x09%aI%x09%s', `${START}..HEAD`).split('\n').filter(Boolean).map((l) => { const [hash, author, date, subject] = l.split('\t'); return { hash, author, date, subject }; });
const count = (arr, key) => arr.reduce((acc, x) => { const k = x[key] || '(none)'; acc[k] = (acc[k] || 0) + 1; return acc; }, {});
const finishedAt = new Date().toISOString();
const summary = {
  runId: RUN_ID,
  mode: LIVE ? 'live' : 'dry-run',
  script: SCRIPT,
  variant: VARIANT ? { id: VARIANT.id, criterionId: VARIANT.criterionId, label: VARIANT.label, file: `spec/variants/${VARIANT.id}.json` } : null,
  request: REQUEST,
  note: DRY ? 'DRY RUN. Scripted tool calls replayed through the real hooks. No model was called; turns, cost and tokens are not a model run. The intended-use guard ran as a stub.' : 'Live run of Claude Code headless.',
  startedAt: new Date(T0).toISOString(),
  finishedAt,
  durationMs: Date.now() - T0,
  demo: { ownGitRepository: OWN_GIT, commit: BASE, uncommittedCheck: dirtyCheck },
  workspace: {
    baselineCommit: BASELINE, startCommit: START, buildCommit: git(WT, 'rev-parse', 'HEAD'),
    note: 'Commit ids from the temporary git repository the run used. It is deleted after the run, so these ids are short-lived; the sha256 values below are the lasting record.',
  },
  inputs: hashPaths(WT, CONTROLLED),
  build: { files: hashPaths(WT, ['flow/screen.js']) },
  model: LIVE ? (sessionModel || args.model || null) : null,
  guard: { mode: iu.mode || null, model: iu.model || null, stub: GUARD_STUB },
  turns: result?.num_turns ?? null,
  costUsd: result?.total_cost_usd ?? null,
  usage: result?.usage ?? null,
  agentResult: LIVE ? { subtype: result?.subtype ?? null, isError: result?.is_error ?? null } : null,
  hooks: {
    decisions: count(hookLines, 'decision'),
    blocksByRule: count(hookLines.filter((h) => h.decision === 'block' && h.hook !== 'done-gate'), 'rule'),
    feedbackByRule: count(hookLines.filter((h) => h.decision === 'feedback'), 'rule'),
    doneGate: gateLines.map((g) => ({ decision: g.decision, part: g.part, outcome: g.outcome, tests: g.data?.tests ? { passed: g.data.tests.passed, failed: g.data.tests.failed, failedIds: g.data.tests.failedIds } : null, intendedUse: g.data?.intendedUse?.status ?? null })),
  },
  tests: { passed: results.length - failedTests.length, failed: failedTests.length, total: results.length, failedIds: failedTests.map((t) => t.id) },
  intendedUse: { status: iu.status, mode: iu.mode || null, reason: iu.reason || null },
  commits,
  outcome,
  releaseRecord: null,
};
fs.writeFileSync(path.join(RUN_DIR, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');

// The release record, written by the pipeline from the run folder.
const rr = spawnSync('node', ['tools/write-release-record.mjs', '--run', RUN_DIR], { cwd: WT, env: { ...ENV, GUARD_ROLE: 'off', RUN_MODE: summary.mode, RUN_REQUEST: REQUEST || '' }, encoding: 'utf8', timeout: 120000 });
const record = readJson(path.join(RUN_DIR, 'release-record.json'));
summary.releaseRecord = record ? { written: true, request: record.request ?? null, released: record.released, reviewedBy: record.reviewedBy } : { written: false, exitCode: rr.status, error: `${rr.stderr || rr.stdout || (rr.error && rr.error.message) || ''}`.trim().slice(0, 400) };
fs.writeFileSync(path.join(RUN_DIR, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
emit('release_record', record ? { written: true, request: record.request ?? null, released: record.released } : { written: false, note: summary.releaseRecord.error });

// The runs index, newest first.
const indexFile = path.join(RUNS, 'index.json');
const index = readJson(indexFile) || { runs: [] };
index.runs = [{ id: RUN_ID, mode: summary.mode, variant: VARIANT_ID, request: REQUEST, startedAt: summary.startedAt, finishedAt, outcome }, ...index.runs.filter((r) => r.id !== RUN_ID)]
  .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
fs.writeFileSync(indexFile, JSON.stringify(index, null, 2) + '\n');

emit('run_end', { outcome, duration_ms: summary.durationMs, tests: summary.tests, intended_use: iu.status, note: `Summary in ${path.relative(ROOT, path.join(RUN_DIR, 'summary.json'))}.` });
cleanupWorkspace();
const redacted = redactTree(RUN_DIR, redact);
if (redacted) console.log(`Redacted credentials from ${redacted} file(s) in the run folder.`);
console.log(`\n${summary.mode} ${RUN_ID}: ${outcome}. ${summary.tests.passed} of ${summary.tests.total} tests passed. Intended use: ${iu.status}${iu.mode === 'stub' ? ' (stub)' : ''}. Release record: ${record ? 'written' : 'NOT written'}. ${commits.length} commits in the temporary workspace${args['keep-workspace'] ? ` (kept at ${WT})` : ' (removed)'}.`);
process.exit(outcome === 'pass' || outcome === 'pass-stub-guard' ? 0 : 1);
