#!/usr/bin/env node
// Self-test for tools/intended-use-guard.mjs against a small local fake of the Messages API.
// No real model is called: this checks the request the guard builds and how it handles answers, not the model.
//
//   node tests/guard-selftest.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GUARD = path.join(ROOT, 'tools', 'intended-use-guard.mjs');
const SCRATCH = path.join(ROOT, 'tests', '.selftest-tmp');

let mode = 'within';
let lastRequest = null;
const textReply = (text) => ({ id: 'msg_fake', type: 'message', role: 'assistant', model: 'fake-model', stop_reason: 'end_turn', content: [{ type: 'text', text }] });
const fake = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    lastRequest = { headers: req.headers, body: JSON.parse(body || 'null') };
    const send = (status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (mode === 'within') return send(200, textReply(JSON.stringify({ status: 'within', reason: 'It shows the reading and the message only.', findings: [] })));
    if (mode === 'outside') return send(200, textReply(JSON.stringify({ status: 'outside', reason: 'It calls the reading normal.', findings: [{ state: 'ready', quote: 'Your reading is normal', why: 'Interprets the reading.' }] })));
    if (mode === 'fenced') return send(200, textReply('```json\n{"status":"within","reason":"Nothing flagged.","findings":[]}\n```'));
    if (mode === 'malformed') return send(200, textReply('I think the screen looks fine.'));
    if (mode === 'badstatus') return send(200, textReply('{"status":"approved","reason":"ok","findings":[]}'));
    if (mode === 'http500') return send(500, { type: 'error', error: { type: 'api_error', message: 'Internal server error' } });
    if (mode === 'timeout') return; // never answer
    return send(200, {});
  });
});
await new Promise((r) => fake.listen(8119, '127.0.0.1', r));
const apiUrl = 'http://127.0.0.1:8119/v1/messages';

// The guard is run as a child, asynchronously, so this process can keep answering as the fake API.
function runGuard(args, env) {
  // Scratch output inside the demo folder (a dot folder, removed at the end), never outside it.
  fs.mkdirSync(SCRATCH, { recursive: true });
  const out = fs.mkdtempSync(path.join(SCRATCH, 'guard-'));
  return new Promise((resolve) => {
    const p = spawn('node', [GUARD, '--out', out, ...args], { cwd: ROOT, env: { ...process.env, ANTHROPIC_API_KEY: '', ...env } });
    let stdout = '';
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stdout += d; });
    p.on('close', (code) => {
      let rec = null;
      try { rec = JSON.parse(fs.readFileSync(path.join(out, 'intended-use.json'), 'utf8')); } catch { /* none */ }
      fs.rmSync(out, { recursive: true, force: true });
      resolve({ code, rec, stdout });
    });
  });
}

const results = [];
function check(name, ok, detail) { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  (${detail})`}`); }
const withKey = { ANTHROPIC_API_KEY: 'test-key-not-real', GUARD_API_URL: apiUrl, GUARD_TIMEOUT_MS: '3000' };

let r = await runGuard([], {});
check('no key: not-run, exit 2', r.code === 2 && r.rec && r.rec.status === 'not-run' && /not a pass/i.test(r.rec.reason), JSON.stringify(r.rec));

r = await runGuard(['--stub', 'within'], {});
check('stub within: exit 0, mode stub', r.code === 0 && r.rec.status === 'within' && r.rec.mode === 'stub' && r.rec.model === null, JSON.stringify(r.rec));
r = await runGuard(['--stub', 'outside', '--stub-reason', 'Scripted flag.'], {});
check('stub outside: exit 1, mode stub, reason kept', r.code === 1 && r.rec.status === 'outside' && r.rec.mode === 'stub' && r.rec.reason === 'Scripted flag.', JSON.stringify(r.rec));

mode = 'within';
r = await runGuard([], withKey);
check('within: exit 0', r.code === 0 && r.rec.status === 'within' && r.rec.mode === 'model' && r.rec.findings.length === 0, `${r.code} ${JSON.stringify(r.rec)} ${r.stdout}`);
const b = lastRequest && lastRequest.body;
const h = lastRequest && lastRequest.headers;
check('request: headers', h && h['anthropic-version'] === '2026-10-21' && h['x-api-key'] === 'test-key-not-real' && !h.authorization && /json/.test(h['content-type']), JSON.stringify(h));
check('request: default model and JSON schema output', b && b.model === 'claude-opus-5-5' && b.output_config && b.output_config.format.type === 'json_schema', JSON.stringify(b && { model: b.model, oc: b.output_config }));
const content = (b && b.messages[0].content) || [];
const allText = content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
check('request: three screenshots as PNG images', content.filter((c) => c.type === 'image' && c.source.media_type === 'image/png' && c.source.data.length > 100).length === 3, `${content.length} blocks`);
check('request: intended use and not-for list sent', allText.includes('Shows a person their latest blood pressure reading') && allText.includes('It does not interpret the reading.'), allText.slice(0, 200));
check('request: all three states with text and interactive elements', /State: ready[\s\S]*Interactive elements:/.test(allText) && /State: unavailable/.test(allText) && /State: loading/.test(allText), allText.slice(0, 300));
check('request: prompt says it can only flag and no flag is not approval', b && /can only flag/i.test(b.system) && /not an approval/i.test(b.system) && /message area/i.test(b.system), b && b.system.slice(0, 100));

r = await runGuard(['--model', 'some-other-model'], withKey);
check('--model is used', lastRequest.body.model === 'some-other-model', lastRequest.body.model);

mode = 'outside';
r = await runGuard([], withKey);
check('outside: exit 1 with the quote', r.code === 1 && r.rec.status === 'outside' && r.rec.findings[0].quote === 'Your reading is normal', JSON.stringify(r.rec));

mode = 'fenced';
r = await runGuard([], withKey);
check('JSON in a code fence: parsed', r.code === 0 && r.rec.status === 'within', JSON.stringify(r.rec));

mode = 'malformed';
r = await runGuard([], withKey);
check('malformed answer: error, exit 2', r.code === 2 && r.rec.status === 'error', JSON.stringify(r.rec));

mode = 'badstatus';
r = await runGuard([], withKey);
check('unknown status word: error, exit 2', r.code === 2 && r.rec.status === 'error', JSON.stringify(r.rec));

mode = 'http500';
r = await runGuard([], withKey);
check('HTTP 500: error naming the status, exit 2', r.code === 2 && r.rec.status === 'error' && /500/.test(r.rec.reason), JSON.stringify(r.rec));

mode = 'timeout';
r = await runGuard([], { ...withKey, GUARD_TIMEOUT_MS: '1500' });
check('timeout: error, exit 2', r.code === 2 && r.rec.status === 'error' && /did not answer/.test(r.rec.reason), JSON.stringify(r.rec));

fake.closeAllConnections?.();
fake.close();
fs.rmSync(SCRATCH, { recursive: true, force: true });
const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed} of ${results.length} passed. The real model call is not tested here.`);
process.exit(failed ? 1 : 0);
