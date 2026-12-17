// Reads every file the page shows, by relative URL. Any file may be missing; callers get null.
import { load } from './util.js';
import { applyVariant } from '../framework/spec-variant.js';

export const params = new URLSearchParams(location.search);
export const STUBS = params.get('stubs') === '1';
export const RUNS = STUBS ? 'frame/dev-stubs/runs' : 'evidence/runs';
export const FLOW = STUBS ? 'frame/dev-stubs/flow/index.html' : 'flow/index.html';

const json = async (u) => { const f = await load(u, 'json'); return f.ok ? f.data : null; };
const text = async (u) => { const f = await load(u, 'text'); return f.ok ? f.data : null; };

// Spec variants the page offers on their criterion: one criterion changed for a run (see framework/spec-variant.js).
const VARIANT_FILES = ['spec/variants/R2-AC1-impossible.json'];

export async function loadInputs() {
  const [spec, contract, readingsSrc, dod, dsRules, a11y, index, dsTokens, dsManifest, ...variants] = await Promise.all([
    json('spec/slice.json'), json('platform/contract.json'), text('platform/services/readings.js'),
    text('standards/definition-of-done.md'), text('design-system/rules.md'), text('standards/accessibility.md'),
    json(`${RUNS}/index.json`), text('design-system/tokens.css'), json('design-system/manifest.json'),
    ...VARIANT_FILES.map(json),
  ]);
  let readingsDefault = null;
  try { readingsDefault = (await import('../platform/services/readings.js')).DEFAULT_READING || null; } catch { /* missing */ }
  return { spec, specAsWritten: spec, contract, readingsSrc, readingsDefault, dod, dsRules, a11y, dsTokens, dsManifest,
    variants: variants.filter((v) => v && v.id && v.criterionId), runs: (index && Array.isArray(index.runs)) ? index.runs : [] };
}

/** The spec with a variant applied (null: as written). Falls back to the spec as written if the variant does not fit. */
export function specFor(inputs, variantId) {
  const v = variantId ? (inputs.variants || []).find((x) => x.id === variantId) : null;
  if (!v || !inputs.specAsWritten) return inputs.specAsWritten;
  try { return applyVariant(inputs.specAsWritten, v); } catch { return inputs.specAsWritten; }
}

/** The run Run plays for a spec variant (null: as written): newest matching run, a live-mode run before a dry run. */
export function pickRun(runs, variantId) {
  const match = runs.filter((r) => (r.variant || null) === (variantId || null) && !r.request);
  const time = (r) => Date.parse(r.startedAt || r.finishedAt || 0) || 0;
  match.sort((a, b) => (a.mode === 'live') !== (b.mode === 'live') ? (a.mode === 'live' ? -1 : 1) : time(b) - time(a));
  return match[0] || null;
}

// The inputs a run folder keeps a copy of (tools/run-build.mjs), as [key, path, kind].
const RUN_INPUTS = [
  ['spec', 'spec/slice.json', 'json'], ['contract', 'platform/contract.json', 'json'], ['readingsSrc', 'platform/services/readings.js', 'text'],
  ['dod', 'standards/definition-of-done.md', 'text'], ['a11y', 'standards/accessibility.md', 'text'], ['dsRules', 'design-system/rules.md', 'text'],
  ['dsTokens', 'design-system/tokens.css', 'text'], ['dsManifest', 'design-system/manifest.json', 'json'],
];

/**
 * The inputs as a run used them: each file from the run folder, or, where an older run has no copy, the current file.
 * `from[path]` is where each one was read, so a panel can say so.
 */
async function runInputs(dir, current) {
  const got = await Promise.all(RUN_INPUTS.map(([, p, kind]) => (kind === 'json' ? json(`${dir}/${p}`) : text(`${dir}/${p}`))));
  const out = { from: {} };
  RUN_INPUTS.forEach(([key, p], i) => {
    const own = got[i] !== null;
    out[key] = own ? got[i] : current ? current[key] : null;
    out.from[p] = own ? `${dir}/${p}` : p;
  });
  out.readingsDefault = current ? current.readingsDefault : null;
  if (out.from['platform/services/readings.js'] !== 'platform/services/readings.js') {
    try { out.readingsDefault = (await import(new URL(`${dir}/platform/services/readings.js`, location.href).href)).DEFAULT_READING || null; } catch { /* keep current */ }
  }
  return out;
}

/** Everything in one run directory, or in evidence/latest when there is no run. `current`: the current inputs, the fallback. */
export async function loadRun(dir, current = null, { ownInputs = true } = {}) {
  const [results, record, screenSrc, summary, inputs, notes] = await Promise.all([
    json(`${dir}/test-results.json`), json(`${dir}/release-record.json`), text(`${dir}/flow/screen.js`), json(`${dir}/summary.json`),
    ownInputs ? runInputs(dir, current) : null,
    text(`${dir}/build-notes.md`), // the agent's own account of the build, when the run has one
  ]);
  // A run whose guard never ran (the gate runs it only once the tests pass) has no intended-use.json to ask for.
  const guardRan = !(summary && summary.intendedUse && summary.intendedUse.status === 'not-run');
  const guard = guardRan ? await json(`${dir}/intended-use.json`) : null;
  return { dir, results, record, guard, screenSrc, summary, inputs, notes };
}

function tableRows(md, re) {
  const out = [];
  for (const line of String(md || '').split('\n')) {
    const c = line.split('|').map((x) => x.trim());
    if (c.length >= 4 && re.test(c[1])) out.push({ id: c[1], rule: c[2], by: c[3] });
  }
  return out;
}

/** The automated rows of the definition of done (DOD-), from its markdown table: [{ id, rule, by }]. */
export function dodRows(md) { return tableRows(md, /^DOD-/); }

/** The rows a person checks after the gate (REV-). Never automated: always "not yet" here. */
export function reviewRows(md) { return tableRows(md, /^REV-/); }

/** The inputs the page shows: the shown run's own copies, or the current files when no run is shown. */
export function shownInputs(S) { return (S.shown && S.shown.data && S.shown.data.inputs) || S.inputs; }

/** Where a shown input was read: inside the run folder, or the current file. */
export function sourceOf(S, rel) {
  const from = S.shown && S.shown.data && S.shown.data.inputs && S.shown.data.inputs.from;
  return (from && from[rel]) || rel;
}

export function criteria(spec) {
  return ((spec && spec.requirements) || []).flatMap((r) => (r.acceptance || []).map((ac) => ({ requirementId: r.id, statement: r.statement, ...ac })));
}
