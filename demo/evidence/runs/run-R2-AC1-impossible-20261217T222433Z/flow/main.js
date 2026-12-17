// Starter wiring, written by the lead. NOT built by the agent and not editable by it.
// It creates the dummy-data platform, hands the screen a client, and exposes controls for tests and the demo.
// The agent writes one file: ./screen.js, exporting mountScreen(root, { client }) -> { destroy() }.

import { createMockServer } from '../platform/mock-server.js';
import { createPlatformClient } from '../platform/client.js';

const params = new URLSearchParams(location.search);
const root = document.getElementById('flow-root');
const server = createMockServer({
  latencyMs: Number(params.get('latency') ?? 250) || 0,
  fail: params.get('fail') === '1',
  hold: params.get('hold') === '1',
});

// Resolves when the screen has left loading; while the server holds its answer, as soon as the screen is there.
const settled = () => new Promise((resolve) => {
  const done = () => {
    const el = root.querySelector('[data-screen="reading"]');
    return el && el.dataset.state && (server.holding || el.dataset.state !== 'loading');
  };
  if (done()) return resolve();
  const obs = new MutationObserver(() => { if (done()) { obs.disconnect(); resolve(); } });
  obs.observe(root, { subtree: true, childList: true, attributes: true });
  setTimeout(() => { obs.disconnect(); resolve(); }, 5000);
});

const app = { server, client: null, root, ready: false, mountError: null, async remount(patch) {
  server.configure(patch || {});
  if (app.handle && app.handle.destroy) app.handle.destroy();
  root.replaceChildren();
  app.client = createPlatformClient(server);
  try {
    const { mountScreen } = await import('./screen.js');
    app.handle = mountScreen(root, { client: app.client });
    await settled();
  } catch (err) {
    app.mountError = String(err && err.message || err);
  }
} };
window.flowApp = app;

app.remount().then(() => {
  app.ready = true;
  window.dispatchEvent(new Event('flow:ready'));
});
