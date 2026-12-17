// Dummy-data platform. Everything in this file and in services/ is BELOW the API boundary.
// It answers the one call in contract.json from inside the browser. No network is used.

import { latestReading } from './services/readings.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {object} [options]
 * @param {number} [options.latencyMs=250]
 * @param {object} [options.reading] fields to override in the service's answer (test and demo control)
 * @param {boolean} [options.fail=false] answer 503
 * @param {boolean} [options.hold=false] hold every answer until hold is set false again (the loading state)
 */
export function createMockServer(options = {}) {
  const config = { latencyMs: 250, reading: {}, fail: false, hold: false, ...options };
  const listeners = new Set();
  let held = [];
  const emit = (event) => listeners.forEach((fn) => fn(event));
  return {
    configure(patch) {
      Object.assign(config, patch);
      if (!config.hold) { held.forEach((go) => go()); held = []; }
    },
    get holding() { return !!config.hold; },
    onCall(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    async handle(method, path) {
      emit({ phase: 'request', method, path });
      await wait(config.latencyMs);
      if (config.hold) await new Promise((go) => held.push(go));
      let res;
      if (`${method} ${path}` !== 'GET /v1/readings/latest') res = { status: 404, body: { error: `Not in contract: ${method} ${path}` } };
      else if (config.fail) res = { status: 503, body: { error: 'Readings service unavailable' } };
      else res = { status: 200, body: latestReading(config.reading) };
      emit({ phase: 'response', method, path, status: res.status, body: res.body, services: ['readings'] });
      return res;
    },
  };
}
