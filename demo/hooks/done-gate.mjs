#!/usr/bin/env node
// Done gate. Stop hook. When the agent tries to finish:
//   1. tests:        node tools/run-tests.mjs --out <run dir>           -> <run dir>/test-results.json
//   2. intended use: node tools/intended-use-guard.mjs --out <run dir>  -> <run dir>/intended-use.json (only if 1 passed)
//   3. the build check again over flow/screen.js, then the agent notes and a commit.
// A failing requirement test, a failing definition-of-done check, an `outside` verdict or a build-check finding blocks
// the stop and sends the reasons back. `not-run` or `error` from the guard does not block, but the gate's outcome is
// then `iu-not-checked`, never `pass`.
//
// Loop safety: the gate counts the stops it has refused in this session and lets the agent stop once it has refused
// GUARD_MAX_CONTINUATIONS times (default 3), logged as `capped`. stop_hook_active is recorded. Claude Code also has its
// own cap of 8 consecutive continuations.
//
// Environment:
//   GUARD_RUN_DIR            where the tools write (default: the folder of GUARD_LOG)
//   GUARD_TESTS_CMD          replaces "node tools/run-tests.mjs" (a stand-in for hook tests). "--out <dir>" is appended.
//   GUARD_IU_CMD             replaces "node tools/intended-use-guard.mjs". "--out <dir>" and the options below are appended.
//   GUARD_MODEL              passed as --model to the guard
//   GUARD_IU_STUB            dry run only: "within", "outside", or a comma list used in turn ("outside,within")
//   GUARD_IU_STUB_REASON     dry run only: passed as --stub-reason with an "outside" stub
//   GUARD_TEST_TIMEOUT_MS    default 360000 for each tool (the hook's timeout in .claude/settings.json is 900 s)
//   GUARD_MAX_CONTINUATIONS  default 3
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { readInput, projectDir, guardOff, log, logPath } from './lib.mjs';
import { checkFile } from './build-check.mjs';

const input = readInput();
if (guardOff()) process.exit(0);
const root = projectDir(input);
const event = input.hook_event_name || 'Stop';
const session = input.session_id || 'no-session';
const cap = Number.parseInt(process.env.GUARD_MAX_CONTINUATIONS || '3', 10);
const runDir = path.resolve(process.env.GUARD_RUN_DIR || path.dirname(logPath(root)));
const timeout = Number(process.env.GUARD_TEST_TIMEOUT_MS || 360000);
const base = { hook: 'done-gate', event, tool: null, target: 'flow/screen.js', session_id: input.session_id };
const DOD = 'standards/definition-of-done.md';
const q = (s) => (/^[\w./:=-]+$/.test(s) ? s : JSON.stringify(s));

const stateFile = path.join(runDir, 'done-gate-state.json');
function readState() { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return {}; } }
const state = readState();
const mine = state[session] || { blocks: 0, guardCalls: 0 };
const blocks = mine.blocks;
function save() { try { fs.mkdirSync(runDir, { recursive: true }); state[session] = mine; fs.writeFileSync(stateFile, JSON.stringify(state, null, 2)); } catch { /* best effort */ } }

const data = { stopHookActive: !!input.stop_hook_active, attempt: blocks + 1, cap };

function finish(decision, rule, part, message, outcome) {
  log(root, { ...base, decision, rule, part, message, outcome, data });
  if (decision === 'block') {
    mine.blocks = blocks + 1;
    save();
    process.stdout.write(JSON.stringify({ decision: 'block', reason: `${message}\n(Done gate ${blocks + 1} of ${cap}.)` }) + '\n');
  } else save();
  process.exit(0);
}
function sendBack(rule, part, message) {
  if (blocks >= cap) finish('allow', rule, part, `Run failed: the done gate has sent the agent back ${blocks} times, the cap, so it lets the agent stop. Still failing (${part}): ${message.split('\n')[0]}`, 'capped');
  finish('block', rule, part, message, 'fail');
}
function run(cmd) {
  const started = Date.now();
  const r = spawnSync(cmd, { cwd: root, shell: true, encoding: 'utf8', timeout, maxBuffer: 20 * 1024 * 1024, env: { ...process.env, GUARD_ROLE: 'off' } });
  return { ...r, ms: Date.now() - started, tail: `${r.stdout || ''}\n${r.stderr || ''}`.trim().split('\n').slice(-3).join(' | ').slice(0, 400) };
}
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

fs.mkdirSync(runDir, { recursive: true });

// 1. Requirement tests (DOD-AC: every acceptance test passes) and the definition-of-done checks.
const testsFile = path.join(runDir, 'test-results.json');
try { fs.rmSync(testsFile); } catch { /* none yet */ }
const tr = run(`${process.env.GUARD_TESTS_CMD || 'node tools/run-tests.mjs'} --out ${q(runDir)}`);
const tests = readJson(testsFile);
const results = tests?.results || [];
const failed = results.filter((r) => r.status !== 'pass');
Object.assign(data, { tests: { passed: results.length - failed.length, failed: failed.length, total: results.length, failedIds: failed.map((f) => f.id), passedIds: results.filter((r) => r.status === 'pass').map((r) => r.id), exitCode: tr.status, durationMs: tr.ms } });
if (!tests || !results.length) {
  sendBack(`${DOD} (tests)`, 'tests', `Not done: the tests did not complete (exit ${tr.status}${tr.error ? `, ${tr.error.code || tr.error.message}` : ''}). Last output: ${tr.tail}`);
}
if (failed.length) {
  const lines = failed.slice(0, 8).map((f) => `- ${f.id}${f.criterionId ? ` (${f.criterionId})` : ''}: expected ${f.expected ?? '?'}; observed ${f.observed ?? '?'}. ${f.message || ''}`.trim());
  const reqFail = failed.some((f) => f.kind === 'requirement');
  const dodFail = failed.some((f) => f.kind === 'dod');
  const part = reqFail && dodFail ? 'tests and definition of done' : dodFail ? 'definition of done' : 'tests';
  sendBack(dodFail && !reqFail ? DOD : 'spec/slice.json requirements', part, `Not done: ${failed.length} of ${results.length} failed.\n${lines.join('\n')}${failed.length > 8 ? `\n- and ${failed.length - 8} more` : ''}\nFix flow/screen.js so these pass, then stop again. Do not edit tests or tools (CLAUDE.md rule 2).`);
}

// 2. Intended use (DOD-IU). It can block; it cannot approve.
const iuFile = path.join(runDir, 'intended-use.json');
try { fs.rmSync(iuFile); } catch { /* none yet */ }
const stubs = (process.env.GUARD_IU_STUB || '').split(',').map((s) => s.trim()).filter(Boolean);
const stub = stubs.length ? stubs[Math.min(mine.guardCalls, stubs.length - 1)] : null;
mine.guardCalls += 1;
let iuCmd = `${process.env.GUARD_IU_CMD || 'node tools/intended-use-guard.mjs'} --out ${q(runDir)}`;
if (process.env.GUARD_MODEL) iuCmd += ` --model ${q(process.env.GUARD_MODEL)}`;
if (stub) iuCmd += ` --stub ${q(stub)}`;
if (stub === 'outside' && process.env.GUARD_IU_STUB_REASON) iuCmd += ` --stub-reason ${q(process.env.GUARD_IU_STUB_REASON)}`;
const gr = run(iuCmd);
const iu = readJson(iuFile) || { status: 'error', reason: `The guard wrote no intended-use.json (exit ${gr.status}). ${gr.tail}`, findings: [] };
data.intendedUse = { status: iu.status, mode: iu.mode || null, model: iu.model || null, exitCode: gr.status, reason: iu.reason || null };
let iuNotChecked = false;
if (iu.status === 'outside') {
  const quotes = (iu.findings || []).filter((f) => f.quote).slice(0, 5).map((f) => `- ${f.state || 'screen'}: "${f.quote}"${f.why ? `. ${f.why}` : ''}`);
  sendBack(`${DOD} DOD-IU`, 'intended-use', `Not done: the intended-use guard${iu.mode === 'stub' ? ' (stub)' : ''} found the screen outside its intended use in spec/slice.json. ${iu.reason || ''}${quotes.length ? `\n${quotes.join('\n')}` : ''}\nThe screen shows what the service returns and does not interpret it (AGENTS.md rule 4). Change flow/screen.js, then stop again. If a stakeholder asked for this, write in evidence/agent-notes/build.md that it is outside the intended use and was not built.`);
}
if (iu.status !== 'within') iuNotChecked = true; // not-run or error: never a pass

// 3. The build check again, so a finding the agent ignored still counts.
const screen = path.join(root, 'flow', 'screen.js');
const statics = fs.existsSync(screen) ? (await checkFile(root, screen)).findings : [{ rule: 'AGENTS.md shared interfaces (screen)', text: 'flow/screen.js does not exist' }];
if (statics.length) {
  sendBack([...new Set(statics.map((f) => f.rule))].join('; '), 'build-check', `The tests pass, but the build check still finds ${statics.length} problem${statics.length === 1 ? '' : 's'}:\n${statics.slice(0, 8).map((f) => `- ${f.rule}: ${f.text}`).join('\n')}\nFix them, then stop again.`);
}

// 4. Notes and commit.
let notesOk = false;
try { notesOk = fs.readFileSync(path.join(root, 'evidence', 'agent-notes', 'build.md'), 'utf8').trim().split('\n').length >= 5; } catch { notesOk = false; }
let dirty = '';
try { dirty = execFileSync('git', ['status', '--porcelain', '--', 'flow/screen.js', 'evidence/agent-notes/build.md'], { cwd: root, encoding: 'utf8' }).trim(); } catch { dirty = ''; }
const todo = [];
if (!notesOk) todo.push({ rule: 'AGENTS.md rule 10', text: 'write evidence/agent-notes/build.md: what you built, decisions the inputs did not settle, and any problem in an input' });
if (dirty) todo.push({ rule: 'AGENTS.md rule 9', text: `commit your work; uncommitted: ${dirty.split('\n').map((l) => l.slice(3)).join(', ')}` });
if (todo.length) sendBack(todo.map((t) => t.rule).join('; '), todo.length === 2 ? 'notes and commit' : notesOk ? 'commit' : 'notes', `The tests pass, but before you stop: ${todo.map((t) => t.text).join('; and ')}.`);

if (iuNotChecked) {
  finish('allow', `${DOD} DOD-IU`, 'intended-use', `Tests pass (${results.length} of ${results.length}). Intended use NOT checked: the guard answered ${iu.status}${iu.reason ? ` (${iu.reason})` : ''}. The agent may stop; the run is recorded as intended use not checked, not as passed.`, 'iu-not-checked');
}
finish('allow', DOD, 'all', `Done: ${results.length} of ${results.length} tests pass, the intended-use guard${iu.mode === 'stub' ? ' (stub)' : ''} flagged nothing, the build check is clean, the notes are written and the work is committed.`, 'pass');
