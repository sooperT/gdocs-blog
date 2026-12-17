// Tests for the latest-reading screen. See AGENTS.md, "Tests and the definition of done".
//   tests  one per acceptance criterion, built from spec/slice.json: ids, titles, examples and expectations come from
//          the spec; the checking logic is in requirements.js. A criterion without a test fails as "no test".
//   dod    the automated definition-of-done checks: DOD-DS, DOD-API, DOD-A11Y (DOD-AC is derived from `tests`;
//          DOD-IU is tools/intended-use-guard.mjs)
//   runAll runs tests then dod, one at a time, in an off-screen iframe of flow/index.html

import spec from '../spec/slice.json' with { type: 'json' };
import { testsFromSpec } from './requirements.js';
import { dod } from './dod.js';
import { runAllWith } from './runner.js';

export const tests = testsFromSpec(spec);
export { dod, spec };

/**
 * @param {{only?: string[], onResult?: (r: object) => void, flowUrl?: string, iframe?: HTMLIFrameElement}} [options]
 * @returns {Promise<{startedAt: string, finishedAt: string, results: object[]}>}
 */
export async function runAll(options = {}) {
  return runAllWith({ tests, dod }, options);
}
