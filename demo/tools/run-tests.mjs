#!/usr/bin/env node
// npm test: serve the repository, run the requirement tests and the definition-of-done checks in headless Chrome,
// save a screenshot of the screen inside each requirement test, write the results, exit non-zero if anything failed.
//
//   node tools/run-tests.mjs [--out <dir>] [--flow <url path>] [--only <id,id>]
//
//   --out    where to write (default evidence/latest): <out>/test-results.json and <out>/snapshots/<name>.png
//   --flow   another copy of the screen to test, as a path from the repository root (default flow/index.html)
//   --only   run only these ids or requirement ids
//
// The browser runs in one time zone per run, picked at random from ZONES (offsets of :30 and :45, one of them negative),
// so a screen with a fixed offset cannot pass run after run. TEST_TZ sets it. Recorded in test-results.json.
//
// Output lines: "PASS  <id>  <message>" or "FAIL  <id>  <message>", then for a failure "      expected: ..." and
// "      observed: ...". The done gate reads the PASS and FAIL lines.
//
// What it needs: Node 18 or later; Playwright (PLAYWRIGHT_PATH, else playwright-core or playwright from this folder's
// node_modules after `npm install`); Chrome, Chromium or Edge (CHROME_PATH, else the usual macOS and Linux places).
// It serves the demo folder under /demo/ on the first free port from 8111 to 8119, and writes only inside the folder
// given by --out (default evidence/latest in the demo folder). It removes any release-record.json and intended-use.json
// already in that folder, so fresh results are never paired with an older record.
// Commits are recorded only when the demo folder is its own git root; otherwise they are null, gitNote says why, and
// `hashes` (sha256 of the spec, the tests folder, the screen, the readings service and the platform folder) identify what was tested.
import fs from 'node:fs';
import path from 'node:path';
import { startServer, ROOT, launchChrome, gitFacts, demoHashes } from './static-server.mjs';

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

const GIT = gitFacts();

/** The last commit that touched the screen, or 'uncommitted', or 'missing'; null when the demo is not its own git root. */
function screenCommit(flowPath) {
  const file = path.join(path.dirname(flowPath), 'screen.js');
  if (!fs.existsSync(path.join(ROOT, file))) return 'missing';
  if (!GIT.isRoot) return null;
  if (GIT.dirty(file)) return 'uncommitted';
  return GIT.lastCommit(file) || 'uncommitted';
}

const args = parseArgs(process.argv.slice(2));
const outDir = path.resolve(ROOT, typeof args.out === 'string' ? args.out : 'evidence/latest');
const flowPath = (typeof args.flow === 'string' ? args.flow : 'flow/index.html').replace(/^\/+/, '');
const snapDir = path.join(outDir, 'snapshots');
fs.mkdirSync(outDir, { recursive: true });
fs.rmSync(snapDir, { recursive: true, force: true });
for (const stale of ['release-record.json', 'intended-use.json']) fs.rmSync(path.join(outDir, stale), { force: true });
fs.mkdirSync(snapDir, { recursive: true });

let spec = null;
try { spec = JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'slice.json'), 'utf8')); } catch { /* recorded as null */ }

const server = await startServer();
let browser;
let exitCode = 1;
try {
  browser = await launchChrome();
  // The viewer's time zone, a different one from run to run, so a time shown in UTC or with a fixed offset cannot pass by
  // luck. TEST_TZ overrides it.
  const ZONES = ['Asia/Kathmandu', 'America/St_Johns', 'Pacific/Chatham', 'Australia/Eucla'];
  const timeZone = process.env.TEST_TZ || ZONES[Math.floor(Math.random() * ZONES.length)];
  console.log(`Viewer time zone for this run: ${timeZone}`);
  const page = await browser.newPage({ viewport: { width: 1000, height: 900 }, timezoneId: timeZone });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e && e.message || e)));
  page.on('response', (r) => { if (r.status() >= 400) pageErrors.push(`HTTP ${r.status()} for ${r.url()}`); });

  // Screenshots are taken while the test is running: the page calls this inside the test, with the screen in place.
  await page.exposeFunction('__snapshot', async (name) => {
    const safe = String(name).replace(/[^A-Za-z0-9_-]/g, '_');
    const file = path.join(snapDir, `${safe}.png`);
    await page.locator('iframe[data-test-flow]').screenshot({ path: file });
    return path.relative(outDir, file).split(path.sep).join('/');
  });

  const q = new URLSearchParams();
  if (typeof args.only === 'string') q.set('only', args.only);
  if (flowPath !== 'flow/index.html') q.set('flow', flowPath);
  q.set('tz', timeZone);
  const runUrl = `${server.url}tests/run.html${q.size ? `?${q}` : ''}`;
  console.log(`Running ${runUrl}`);
  await page.goto(runUrl);
  await page.waitForFunction(() => window.__testRun, null, { timeout: 5 * 60 * 1000, polling: 250 });
  const run = await page.evaluate(() => window.__testRun);

  const width = Math.max(...run.results.map((r) => r.id.length));
  for (const r of run.results) {
    console.log(`${r.status === 'pass' ? 'PASS' : 'FAIL'}  ${r.id.padEnd(width)}  ${r.message}`);
    if (r.status !== 'pass') {
      console.log(`${' '.repeat(width + 8)}expected: ${r.expected}`);
      console.log(`${' '.repeat(width + 8)}observed: ${r.observed}`);
      if (r.variation) console.log(`${' '.repeat(width + 8)}run-time variation ${r.variation.status}: expected ${r.variation.expected}; observed ${r.variation.observed}`);
    }
  }
  const failed = run.results.filter((r) => r.status !== 'pass');
  console.log(`\n${run.results.length - failed.length} of ${run.results.length} passed${failed.length ? `, ${failed.length} failed` : ''} (time zone ${timeZone}).`);
  if (pageErrors.length) console.log(`\nErrors in the page:\n  ${[...new Set(pageErrors)].slice(0, 10).join('\n  ')}`);

  const record = {
    ...run,
    repoHead: GIT.head,
    flowCommit: screenCommit(flowPath),
    gitNote: GIT.gitNote,
    hashes: demoHashes(path.join(ROOT, path.dirname(flowPath), 'screen.js')),
    flowPath,
    specVersion: spec ? spec.version : null,
    browser: `Chrome ${browser.version()}`,
    timeZone,
  };
  fs.writeFileSync(path.join(outDir, 'test-results.json'), JSON.stringify(record, null, 2) + '\n');
  console.log(`\nWrote ${path.relative(ROOT, path.join(outDir, 'test-results.json'))} and ${fs.readdirSync(snapDir).length} snapshots (screen ${record.flowCommit || `sha256 ${(record.hashes.screen || "missing").slice(0, 12)}`}).`);
  exitCode = run.results.length && !failed.length ? 0 : 1;
} catch (err) {
  console.error(`The test run could not complete: ${err && err.message || err}`);
  exitCode = 1;
} finally {
  if (browser) await browser.close();
  await server.close();
}
process.exit(exitCode);
