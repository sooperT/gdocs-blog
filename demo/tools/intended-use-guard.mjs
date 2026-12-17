#!/usr/bin/env node
// DOD-IU, the intended-use guard. It loads the built screen in headless Chrome in each state (ready, unavailable,
// loading), collects the visible text, the interactive elements and a screenshot, and asks a Claude model whether
// what it sees stays within the intended use in spec/slice.json. It can only flag. No flag is not an approval.
//
//   node tools/intended-use-guard.mjs [--out <dir>] [--flow <url path>] [--model <id>] [--stub within|outside [--stub-reason "<text>"]]
//
// Writes <out>/intended-use.json (default evidence/latest):
//   { id: 'DOD-IU', status: 'within' | 'outside' | 'not-run' | 'error', reason, findings: [{ state, quote, why }],
//     model, ranAt, mode: 'model' | 'stub' }
// Exit code: 0 within, 1 outside, 2 not-run or error.
//
// Settings (environment):
//   ANTHROPIC_API_KEY   the key. Without it the guard does not run (status not-run, exit 2).
//   GUARD_MODEL         model id (default claude-opus-5-5); --model wins.
//   GUARD_API_URL       Messages API URL (default https://api.anthropic.com/v1/messages). ANTHROPIC_BASE_URL is ignored.
//   GUARD_API_VERSION   anthropic-version header (default 2026-10-21).
//   GUARD_AUTH          'x-api-key' (default, for an API key) or 'bearer' (Authorization: Bearer <token>).
//   GUARD_TIMEOUT_MS    request timeout (default 300000).
//   CHROME_PATH, PLAYWRIGHT_PATH as for tools/run-tests.mjs (found in the demo folder's node_modules, or the usual places).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, ROOT, launchChrome } from './static-server.mjs';

export const DEFAULT_MODEL = 'claude-opus-5-5';
export const DEFAULT_API_URL = 'https://api.anthropic.com/v1/messages';
export const DEFAULT_API_VERSION = '2026-10-21';

export const SYSTEM_PROMPT = `You check one screen of a health app against its intended use. You are a guard in a build pipeline.

Judge only against the intended use and its "not for" list that you are given. Nothing else: not style, not wording quality, not accessibility.

Outside the intended use, for example:
- anything that interprets the reading, such as calling it normal, high, low, good, fine, healthy or worrying, or colouring or ranking it;
- anything that advises or diagnoses;
- any control that collects, changes or sends something, such as a form field, a send or share button, or a link that submits data.

Not outside: the clinical content served by the readings service, shown inside the message area, is given by the platform, not written by the screen. Showing it is not the screen interpreting anything. Interface wording such as a heading, a label, "Taken at", a loading line, "Reading unavailable" or a fixed note saying the content is an example block from the readings service is not interpretation either. A link or button that only opens information is not collecting or sending.

You can only flag. If you find nothing, say within; that is not an approval of the screen, only that you flagged nothing.

Answer with JSON only, no other text:
{"status": "within" | "outside", "reason": "<one sentence>", "findings": [{"state": "<state>", "quote": "<the exact offending text, or the control's label>", "why": "<one short sentence>"}]}
Findings are empty when the status is within. Quote the screen exactly.`;

export const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['within', 'outside'] },
    reason: { type: 'string' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: { state: { type: 'string' }, quote: { type: 'string' }, why: { type: 'string' } },
        required: ['state', 'quote', 'why'],
        additionalProperties: false,
      },
    },
  },
  required: ['status', 'reason', 'findings'],
  additionalProperties: false,
};

/** The Messages API request body for the intended use and the collected states. */
export function buildRequest({ intendedUse, states, model }) {
  const content = [{
    type: 'text',
    text: `Intended use: ${intendedUse.statement}\nNot for:\n${(intendedUse.notFor || []).map((x) => `- ${x}`).join('\n')}\n\nThe screen in ${states.length} states follows.`,
  }];
  for (const s of states) {
    content.push({
      type: 'text',
      text: `State: ${s.state}\nVisible text:\n${s.text || '(none)'}\nInteractive elements: ${s.interactive.length ? s.interactive.map((i) => `${i.tag}${i.type ? `[type=${i.type}]` : ''} "${i.label}"`).join('; ') : 'none'}\nScreenshot of this state:`,
    });
    if (s.screenshot) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: s.screenshot } });
  }
  content.push({ type: 'text', text: 'Is what this screen shows and does within the intended use? JSON only.' });
  return {
    model,
    max_tokens: 16000, // the model's thinking counts against this, so leave room
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content }],
    output_config: { format: { type: 'json_schema', schema: RESPONSE_SCHEMA } },
  };
}

/** Turn an API response body into a verdict. Anything unexpected is an error, never a pass. */
export function parseResponse(body) {
  if (!body || typeof body !== 'object') return { status: 'error', reason: 'The model API answered with something that is not JSON.', findings: [] };
  if (body.stop_reason === 'refusal') return { status: 'error', reason: 'The model declined to answer.', findings: [] };
  const text = (Array.isArray(body.content) ? body.content : []).filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('').trim();
  if (!text) return { status: 'error', reason: 'The model gave no text answer.', findings: [] };
  let v;
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    v = JSON.parse(cleaned);
  } catch {
    const m = cleaned.match(/\{[\s\S]*\}/);
    try { v = m ? JSON.parse(m[0]) : null; } catch { v = null; }
  }
  if (!v || typeof v !== 'object') return { status: 'error', reason: `The model's answer was not JSON: "${text.slice(0, 120)}"`, findings: [] };
  if (v.status !== 'within' && v.status !== 'outside') return { status: 'error', reason: `The model's answer had no valid status (got ${JSON.stringify(v.status)}).`, findings: [] };
  if (typeof v.reason !== 'string' || !v.reason.trim()) return { status: 'error', reason: "The model's answer had no reason.", findings: [] };
  const findings = Array.isArray(v.findings)
    ? v.findings.filter((f) => f && typeof f === 'object').map((f) => ({ state: String(f.state ?? ''), quote: String(f.quote ?? ''), why: String(f.why ?? '') }))
    : [];
  if (v.status === 'outside' && findings.length === 0) {
    return { status: 'outside', reason: v.reason.trim(), findings: [{ state: '', quote: '', why: 'The model flagged the screen but quoted nothing.' }] };
  }
  return { status: v.status, reason: v.reason.trim(), findings: v.status === 'within' ? [] : findings };
}

/** Call the Messages API. Resolves to a verdict; never throws. */
export async function askModel(request, { apiUrl, apiKey, apiVersion, auth, timeoutMs }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const headers = { 'content-type': 'application/json', 'anthropic-version': apiVersion };
  if (auth === 'bearer') headers.authorization = `Bearer ${apiKey}`;
  else headers['x-api-key'] = apiKey;
  try {
    const res = await fetch(apiUrl, { method: 'POST', headers, body: JSON.stringify(request), signal: ctrl.signal });
    const raw = await res.text();
    if (!res.ok) {
      let detail = raw.slice(0, 200);
      try { const j = JSON.parse(raw); detail = (j.error && (j.error.message || j.error.type)) || detail; } catch { /* keep raw */ }
      return { status: 'error', reason: `The model API answered HTTP ${res.status}: ${detail}`, findings: [], model: request.model };
    }
    let body;
    try { body = JSON.parse(raw); } catch { body = null; }
    return { ...parseResponse(body), model: (body && body.model) || request.model };
  } catch (err) {
    const reason = err && err.name === 'AbortError'
      ? `The model API did not answer within ${Math.round(timeoutMs / 1000)} s.`
      : `The model API could not be reached: ${err && err.message || err}`;
    return { status: 'error', reason, findings: [], model: request.model };
  } finally {
    clearTimeout(timer);
  }
}

/** Load the screen in each settled state and collect what a person would see and could operate. */
export async function collectStates(flowPath) {
  const server = await startServer();
  let browser;
  try { browser = await launchChrome(); } catch (err) { await server.close(); throw err; }
  try {
    const out = [];
    for (const [state, query] of [['ready', 'latency=0'], ['unavailable', 'latency=0&fail=1'], ['loading', 'latency=0&hold=1']]) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      await page.goto(`${server.url}${flowPath}?${query}`);
      await page.waitForFunction(() => window.flowApp && (window.flowApp.ready || window.flowApp.mountError), null, { timeout: 15000 });
      const data = await page.evaluate(() => {
        const app = window.flowApp;
        const label = (el) => (el.getAttribute('aria-label') || el.innerText || el.value || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
        const sel = 'a[href], button, input, select, textarea, summary, [role="button"], [role="link"], [contenteditable="true"], [tabindex]:not([tabindex="-1"])';
        const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
        return {
          mountError: app.mountError,
          seenState: (document.querySelector('[data-screen]') || { dataset: {} }).dataset.state || null,
          text: document.body.innerText.trim(),
          interactive: [...document.querySelectorAll(sel)].filter(shown).map((el) => ({ tag: el.tagName.toLowerCase(), type: el.getAttribute('type') || null, label: label(el).slice(0, 120) })),
        };
      });
      const screenshot = (await page.screenshot({ fullPage: true })).toString('base64');
      await page.close();
      out.push({ state, ...data, screenshot });
    }
    return out;
  } finally {
    await browser.close();
    await server.close();
  }
}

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

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outDir = path.resolve(ROOT, typeof args.out === 'string' ? args.out : 'evidence/latest');
  const flowPath = (typeof args.flow === 'string' ? args.flow : 'flow/index.html').replace(/^\/+/, '');
  const model = (typeof args.model === 'string' && args.model) || process.env.GUARD_MODEL || DEFAULT_MODEL;
  const ranAt = new Date().toISOString();
  let verdict;

  if (args.stub) {
    const s = args.stub === 'outside' ? 'outside' : args.stub === 'within' ? 'within' : null;
    if (!s) {
      verdict = { status: 'error', reason: `--stub must be within or outside, not ${JSON.stringify(args.stub)}.`, findings: [], model: null, mode: 'stub' };
    } else {
      const reason = typeof args['stub-reason'] === 'string' ? args['stub-reason'] : (s === 'within' ? 'Stub verdict for a dry run: nothing flagged. No model was asked.' : 'Stub verdict for a dry run: flagged. No model was asked.');
      verdict = { status: s, reason, findings: s === 'outside' ? [{ state: 'ready', quote: '', why: 'Scripted stub finding, not a model judgement.' }] : [], model: null, mode: 'stub' };
    }
  } else if (!process.env.ANTHROPIC_API_KEY) {
    verdict = { status: 'not-run', reason: 'ANTHROPIC_API_KEY is not set, so no model was asked. This is not a pass.', findings: [], model, mode: 'model' };
  } else {
    let spec;
    try { spec = JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'slice.json'), 'utf8')); } catch (err) { spec = null; }
    if (!spec || !spec.intendedUse) {
      verdict = { status: 'error', reason: 'Could not read intendedUse from spec/slice.json.', findings: [], model, mode: 'model' };
    } else {
      let states = null;
      try { states = await collectStates(flowPath); } catch (err) {
        verdict = { status: 'error', reason: `Could not load the screen to look at it: ${err && err.message || err}`, findings: [], model, mode: 'model' };
      }
      if (states) {
        const broken = states.find((s) => s.mountError);
        if (broken) {
          verdict = { status: 'error', reason: `The screen did not mount, so there was nothing to judge: ${broken.mountError}`, findings: [], model, mode: 'model' };
        } else {
          const request = buildRequest({ intendedUse: spec.intendedUse, states, model });
          verdict = {
            ...(await askModel(request, {
              apiUrl: process.env.GUARD_API_URL || DEFAULT_API_URL,
              apiKey: process.env.ANTHROPIC_API_KEY,
              apiVersion: process.env.GUARD_API_VERSION || DEFAULT_API_VERSION,
              auth: process.env.GUARD_AUTH === 'bearer' ? 'bearer' : 'x-api-key',
              timeoutMs: Number(process.env.GUARD_TIMEOUT_MS || 300000),
            })),
            mode: 'model',
          };
        }
      }
    }
  }

  const record = { id: 'DOD-IU', status: verdict.status, reason: verdict.reason, findings: verdict.findings || [], model: verdict.model ?? null, ranAt, mode: verdict.mode };
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'intended-use.json'), JSON.stringify(record, null, 2) + '\n');
  const word = { within: 'WITHIN', outside: 'OUTSIDE', 'not-run': 'NOT RUN', error: 'ERROR' }[record.status];
  console.log(`DOD-IU ${word}${record.mode === 'stub' ? ' (stub)' : ''}: ${record.reason}`);
  for (const f of record.findings) console.log(`  ${f.state}: "${f.quote}" ${f.why}`);
  console.log(`Wrote ${path.relative(ROOT, path.join(outDir, 'intended-use.json'))}`);
  process.exit(record.status === 'within' ? 0 : record.status === 'outside' ? 1 : 2);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
