// A spec variant changes one acceptance criterion for one run, without changing spec/slice.json. The variant files are
// in spec/variants/<id>.json: { id, criterionId, label, asWrittenLabel, change: { ...fields of the criterion } }.
// Used by tools/run-build.mjs (--spec-variant, inside the temporary workspace only) and by the page. Plain ES module,
// no dependencies, runs in Node and in the browser.

const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
function merge(base, change) {
  if (!isObj(base) || !isObj(change)) return change;
  const out = { ...base };
  for (const [k, v] of Object.entries(change)) out[k] = merge(base[k], v);
  return out;
}

/** A copy of the spec with the variant applied to its criterion, and `variant` set to the variant's id. */
export function applyVariant(spec, variant) {
  if (!spec || !variant) return spec;
  let found = false;
  const requirements = (spec.requirements || []).map((req) => ({
    ...req,
    acceptance: (req.acceptance || []).map((ac) => {
      if (ac.id !== variant.criterionId) return ac;
      found = true;
      return merge(ac, variant.change || {});
    }),
  }));
  if (!found) throw new Error(`Spec variant ${variant.id}: the spec has no criterion ${variant.criterionId}.`);
  return { ...spec, variant: variant.id, requirements };
}
