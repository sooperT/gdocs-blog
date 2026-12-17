// Runs the requirement tests, then the definition-of-done checks, one at a time. A failure is a Result, never a throw.

import { createHarness } from './harness.js';

const url = (p) => new URL(p, import.meta.url).href;

export async function loadInputs() {
  const get = async (p) => {
    const r = await fetch(url(p), { cache: 'no-store' });
    if (!r.ok) throw new Error(`Could not read ${p} (HTTP ${r.status})`);
    return r.json();
  };
  const [spec, contract, manifest] = await Promise.all([get('../spec/slice.json'), get('../platform/contract.json'), get('../design-system/manifest.json')]);
  return { spec, contract, manifest };
}

const TIMEOUT_MS = 60000;

export async function runOne(item, kind, h, inputs) {
  const started = performance.now();
  const base = {
    id: item.id, kind,
    requirementId: kind === 'requirement' ? item.requirementId : null,
    criterionId: kind === 'requirement' ? item.criterionId : null,
    title: item.title,
  };
  const snapshots = [];
  const captures = []; // { snapshot, state }: the screen's data-state as it was when the picture was taken
  const ctx = {
    h, ...inputs,
    // Ask the test driver (tools/run-tests.mjs) for a picture of the screen now, inside the test.
    async snapshot(suffix) {
      const p = await h.snapshot(suffix ? `${item.id}-${suffix}` : item.id);
      const state = h.state(); // read straight after the picture; the screen is not touched in between
      if (p) { snapshots.push(p); captures.push({ snapshot: p, state }); }
      return p;
    },
  };
  let timer;
  try {
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`did not finish within ${TIMEOUT_MS / 1000} s`)), TIMEOUT_MS); });
    const out = await Promise.race([item.run(ctx), timeout]);
    return {
      ...base,
      status: out.pass ? 'pass' : 'fail',
      expected: out.expected, observed: out.observed, message: out.message,
      durationMs: Math.round(performance.now() - started),
      ...(snapshots.length ? { snapshot: snapshots[0] } : {}),
      ...(snapshots.length > 1 ? { snapshots } : {}),
      ...(captures.length ? { captures } : {}),
      ...(out.variation ? { variation: out.variation } : {}),
      ...(out.details ? { details: out.details } : {}),
    };
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    return {
      ...base, status: 'fail',
      expected: 'the test to run',
      observed: (err && err.observed) || `it stopped: ${msg}`,
      message: `The test could not complete: ${msg}`,
      durationMs: Math.round(performance.now() - started),
      ...(snapshots.length ? { snapshot: snapshots[0] } : {}),
      ...(captures.length ? { captures } : {}),
    };
  } finally {
    clearTimeout(timer);
  }
}

/** options = { only?, onResult?, flowUrl?, iframe?, timeZone? } */
export async function runAllWith({ tests, dod }, options = {}) {
  const startedAt = new Date().toISOString();
  const want = (item) => !options.only || options.only.includes(item.id) || (item.requirementId && options.only.includes(item.requirementId));
  const items = [...tests.map((t) => ({ item: t, kind: 'requirement' })), ...dod.map((d) => ({ item: d, kind: 'dod' }))].filter(({ item }) => want(item));
  const results = [];
  const emit = (r) => { results.push(r); if (options.onResult) { try { options.onResult(r); } catch { /* ignore */ } } };

  const previousFocus = document.activeElement;
  let h = null;
  let setupError = null;
  let inputs = null;
  try {
    inputs = await loadInputs();
    h = await createHarness({ flowUrl: options.flowUrl, iframe: options.iframe, timeZone: options.timeZone });
  } catch (err) {
    setupError = err && err.message ? err.message : String(err);
  }
  for (const { item, kind } of items) {
    if (setupError) {
      emit({
        id: item.id, kind, requirementId: kind === 'requirement' ? item.requirementId : null, criterionId: kind === 'requirement' ? item.criterionId : null,
        title: item.title, status: 'fail', expected: 'the screen to load', observed: setupError, message: `Not run: ${setupError}`, durationMs: 0,
      });
      continue;
    }
    emit(await runOne(item, kind, h, inputs));
  }
  if (h) h.destroy();
  try { if (previousFocus && previousFocus.focus) previousFocus.focus({ preventScroll: true }); } catch { /* ignore */ }
  return { startedAt, finishedAt: new Date().toISOString(), timeZone: h ? h.timeZone : (options.timeZone || null), results };
}
