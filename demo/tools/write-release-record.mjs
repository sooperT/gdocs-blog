#!/usr/bin/env node
// The pipeline writes the release record from the files in a run folder. No agent writes it, and no script marks it
// reviewed or released.
//
//   node tools/write-release-record.mjs --run <dir>
//
// Reads <dir>/test-results.json, <dir>/intended-use.json and <dir>/summary.json (each if present), spec/slice.json
// and git (only when the demo folder is its own git root; otherwise commits are null and gitNote says why, and the
// sha256 hashes identify the files), and writes <dir>/release-record.json. A missing input is named in the record and its rows say not run.
// Nothing missing is ever turned into a pass.
//
// Environment: RUN_MODE (live, dry-run or local) and RUN_REQUEST, used when summary.json does not give them.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gitFacts, demoHashes, sha256File } from './static-server.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CWD = process.cwd();

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const [k, v] = a.slice(2).split(/=(.*)/s);
    if (v !== undefined) out[k] = v;
    else if (argv[i + 1] && !argv[i + 1].startsWith('--')) out[k] = argv[++i];
    else out[k] = true;
  }
  return out;
}
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const GIT = gitFacts();
/** The last commit of a path; 'uncommitted' when it has changes since; null when there is no usable history. */
const commitOf = (p) => (!GIT.isRoot ? null : GIT.dirty(p) ? 'uncommitted' : GIT.lastCommit(p));
const sha256 = sha256File;

const args = parseArgs(process.argv.slice(2));
if (typeof args.run !== 'string') {
  console.error('Usage: node tools/write-release-record.mjs --run <dir>');
  process.exit(2);
}
const runDir = path.resolve(CWD, args.run);
fs.mkdirSync(runDir, { recursive: true });

const missing = [];
const results = readJson(path.join(runDir, 'test-results.json'));
if (!results) missing.push('test-results.json');
const iu = readJson(path.join(runDir, 'intended-use.json'));
if (!iu) missing.push('intended-use.json');
const summary = readJson(path.join(runDir, 'summary.json'));
const spec = readJson(path.join(ROOT, 'spec', 'slice.json'));
if (!spec) missing.push('spec/slice.json');

let registry = { dod: [] };
try { registry = await import(pathToFileURL(path.join(ROOT, 'tests', 'dod.js')).href); } catch { /* titles fall back below */ }
const DOD_TITLES = { 'DOD-AC': 'Meets its acceptance criteria', 'DOD-DS': 'Design system only', 'DOD-API': 'Platform API only', 'DOD-A11Y': 'Accessibility, automated part', 'DOD-IU': 'Intended use' };
for (const d of registry.dod || []) DOD_TITLES[d.id] = d.title;

const byCriterion = new Map();
const byId = new Map();
for (const r of (results && Array.isArray(results.results) ? results.results : [])) {
  if (r.criterionId) byCriterion.set(r.criterionId, r);
  byId.set(r.id, r);
}

// One row per acceptance criterion. What the requirement says, the criterion, the test and its example come from the
// spec as written; expected, observed, snapshot, variation and result come from what the test run observed.
const rows = [];
for (const req of (spec && spec.requirements) || []) {
  for (const ac of req.acceptance || []) {
    const t = ac.test || null;
    const r = byCriterion.get(ac.id);
    rows.push({
      requirementId: req.id,
      statement: req.statement,
      criterionId: ac.id,
      criterion: `Given ${ac.given}, then ${ac.then}${/[.?!]"?$/.test(ac.then) ? '' : '.'}`,
      testId: t && t.id ? t.id : (r ? r.id : null),
      example: t ? t.example ?? null : null,
      expected: r ? r.expected ?? null : null,
      observed: r ? r.observed ?? null : null,
      snapshot: r && r.snapshot ? r.snapshot : null,
      snapshots: r ? (Array.isArray(r.snapshots) ? r.snapshots : r.snapshot ? [r.snapshot] : []) : [],
      // Each picture with the screen's data-state as the test observed it when the picture was taken.
      captures: r && Array.isArray(r.captures) ? r.captures : [],
      variation: r && r.variation ? r.variation : null,
      status: r ? r.status : 'not-run',
    });
  }
}

// The screens the tests photographed, one per distinct state, captioned from the state the test observed when it took
// the picture (never from what the example was meant to produce), with the result of the test that took it.
const STATE_LABELS = { ready: 'Ready', unavailable: 'Unavailable', loading: 'Still loading', none: 'No screen found', unknown: 'State not recorded' };
const screens = [];
for (const row of rows) {
  const caps = row.captures.length ? row.captures : row.snapshots.map((snapshot) => ({ snapshot, state: undefined }));
  for (const c of caps) {
    const key = c.state === undefined ? 'unknown' : c.state === null ? 'none' : String(c.state);
    if (screens.some((s) => s.state === key)) continue;
    screens.push({ state: key, label: STATE_LABELS[key] || `State ${key}`, testId: row.testId, criterionId: row.criterionId, status: row.status, snapshot: c.snapshot });
  }
}
const ORDER = Object.keys(STATE_LABELS);
const rank = (st) => (ORDER.includes(st) ? ORDER.indexOf(st) : ORDER.length);
screens.sort((a, b) => rank(a.state) - rank(b.state));

// DOD-AC is derived from the rows above, not a test of its own: it passes when every acceptance test passes.
const acPassed = rows.filter((r) => r.status === 'pass').length;
const acRow = !results
  ? { id: 'DOD-AC', title: DOD_TITLES['DOD-AC'], status: 'not-run', evidence: 'Not run: there are no test results in this run.' }
  : !rows.length
    ? { id: 'DOD-AC', title: DOD_TITLES['DOD-AC'], status: 'not-run', evidence: 'Not run: the spec has no acceptance criteria.' }
    : { id: 'DOD-AC', title: DOD_TITLES['DOD-AC'], status: acPassed === rows.length ? 'pass' : 'fail', evidence: `${acPassed} of ${rows.length} acceptance tests passed.` };
const dod = [acRow, ...['DOD-DS', 'DOD-API', 'DOD-A11Y'].map((id) => {
  const r = byId.get(id);
  if (!r) return { id, title: DOD_TITLES[id], status: 'not-run', evidence: results ? 'Not run: this check is not in the test results.' : 'Not run: there are no test results in this run.' };
  return { id, title: DOD_TITLES[id], status: r.status, evidence: `Expected ${r.expected}; observed ${r.observed}.` };
})];
if (!iu) {
  // The done gate runs the guard only once the tests pass, so a run that ended on failing tests has no verdict.
  const testsFailed = results && Array.isArray(results.results) && results.results.some((r) => r.status !== 'pass');
  dod.push({ id: 'DOD-IU', title: DOD_TITLES['DOD-IU'], status: 'not-run', evidence: testsFailed ? 'Not run: the done gate runs the intended-use guard only after the tests pass, and they did not.' : 'Not run: there is no intended-use.json in this run.' });
} else if (iu.mode === 'stub') {
  dod.push({ id: 'DOD-IU', title: DOD_TITLES['DOD-IU'], status: 'stub', evidence: /no model/i.test(iu.reason || '') ? `Verdict "${iu.status}". ${iu.reason}` : `Stub verdict "${iu.status}" for a dry run; no model was asked. ${iu.reason || ''}`.trim() });
} else {
  const status = { within: 'pass', outside: 'fail', 'not-run': 'not-run', error: 'error' }[iu.status] || 'error';
  dod.push({ id: 'DOD-IU', title: DOD_TITLES['DOD-IU'], status, evidence: iu.reason || `The guard gave no reason (status ${iu.status}).` });
}

// The built screen: the copy kept in the run folder if there is one, else the repository's flow/.
const flowDir = fs.existsSync(path.join(runDir, 'flow')) ? path.join(runDir, 'flow') : path.join(ROOT, 'flow');
const files = fs.existsSync(flowDir)
  ? fs.readdirSync(flowDir).filter((f) => fs.statSync(path.join(flowDir, f)).isFile()).sort().map((f) => ({ path: `flow/${f}`, sha256: sha256(path.join(flowDir, f)) }))
  : [];
if (!files.some((f) => f.path === 'flow/screen.js')) missing.push('flow/screen.js');

const mode = (summary && summary.mode) || process.env.RUN_MODE || 'local';
const requestText = summary && typeof summary.request === 'string' && summary.request ? summary.request : (process.env.RUN_REQUEST || null);

// Hashes identify what was tested whether or not there is usable git history. The screen is hashed from the copy
// the run kept, if any. Commits are kept only when they are real (the demo folder is its own git root).
const hashes = demoHashes(path.join(flowDir, 'screen.js'));
const testedHashes = (results && results.hashes) || null;
const runHashes = (summary && summary.hashes) || null;
const gitNote = GIT.gitNote || (results && results.gitNote) || null;

// A build run (it has a summary) committed in a temporary workspace that is deleted after the run: those ids lead
// nowhere, so none are recorded. The sha256 values are what lasts.
const inRun = !!summary;
const commitNote = inRun ? "The run's commits were in a temporary workspace, deleted after the run, so none are recorded here. The sha256 values identify the files." : null;

const record = {
  writtenBy: 'pipeline',
  runId: (summary && summary.runId) || path.basename(runDir),
  mode: ['live', 'dry-run', 'local'].includes(mode) ? mode : 'local',
  // variant: the id of a spec variant (spec/variants/) applied to the spec for this run only, or null for the spec as written.
  spec: { id: spec ? spec.id : null, version: spec ? spec.version : null, variant: (spec && spec.variant) || null, commit: inRun ? null : commitOf('spec/slice.json'), sha256: hashes.spec,
    story: spec && spec.story ? { id: spec.story.id, text: spec.story.text } : null },
  build: { commit: inRun ? null : (results && results.flowCommit) || GIT.lastCommit('flow/screen.js'), sha256: hashes.screen, files },
  tests: { commit: inRun ? null : commitOf('tests'), sha256: hashes.tests },
  // The service data the screen was tested against, and the platform folder around it.
  service: { path: 'platform/services/readings.js', sha256: hashes.service },
  platform: { sha256: hashes.platform },
  ...(commitNote ? { commitNote } : gitNote ? { gitNote } : {}),
  // The hashes the test run saw, so a reader can check that the files recorded here are the files that were tested.
  ...(testedHashes ? { testedHashes } : {}),
  ...(runHashes ? { runHashes } : {}),
  ranAt: results ? results.finishedAt || null : null,
  browser: results ? results.browser || null : null,
  // The viewer's time zone the tests ran in; the R1 times are in it.
  timeZone: results ? results.timeZone || null : null,
  rows,
  screens,
  dod,
  request: requestText,
  ...(missing.length ? { missing } : {}),
  reviewedBy: null,
  released: false,
};
// Consistency: the spec and screen recorded here must be the ones the tests ran against.
const inconsistencies = [];
if (!testedHashes) inconsistencies.push('The test results carry no hashes, so it cannot be shown which spec and screen were tested.');
else {
  if (testedHashes.spec !== hashes.spec) inconsistencies.push('The spec used for this record differs from the spec the tests ran against (sha256 mismatch).');
  if (testedHashes.screen !== hashes.screen) inconsistencies.push('The screen recorded here differs from the screen the tests ran against (sha256 mismatch).');
  if (!testedHashes.service) inconsistencies.push('The test results do not say which readings service data was tested.');
  else if (testedHashes.service !== hashes.service) inconsistencies.push('The readings service data recorded here differs from what the tests ran against (sha256 mismatch).');
}
if (results && spec && results.specVersion && results.specVersion !== spec.version) inconsistencies.push(`The tests ran against spec version ${results.specVersion}; this record uses ${spec.version}.`);
record.consistent = inconsistencies.length === 0;
if (inconsistencies.length) record.inconsistencies = inconsistencies;

fs.writeFileSync(path.join(runDir, 'release-record.json'), JSON.stringify(record, null, 2) + '\n');
const passRows = rows.filter((r) => r.status === 'pass').length;
console.log(`Wrote ${path.relative(CWD, path.join(runDir, 'release-record.json'))}: ${passRows} of ${rows.length} criteria pass;${record.consistent ? '' : ' INCONSISTENT: ' + inconsistencies.join(' ')} ${dod.map((d) => `${d.id} ${d.status}`).join(', ')}. Not reviewed, not released.${missing.length ? ` Missing: ${missing.join(', ')}.` : ''}`);
