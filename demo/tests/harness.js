// Test harness. Loads flow/index.html in an off-screen iframe at phone width and gives tests small helpers.
// Written from AGENTS.md (shared interfaces) and spec/slice.json (testHooks), not from the screen's source.

export const DEFAULT_FLOW_URL = new URL('../flow/index.html', import.meta.url).href;
export const PHONE = { width: 390, height: 844 };
const LATENCY_MS = 30;

export class TestFailure extends Error {
  constructor(message, extra = {}) {
    super(message);
    this.name = 'TestFailure';
    Object.assign(this, extra);
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Whitespace-normalised visible text. */
export function visibleText(el) {
  if (!el) return '';
  return (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
}

/** True when the element is rendered. */
export function isShown(el) {
  if (!el || !el.isConnected || el.closest('[hidden]') || el.getClientRects().length === 0) return false;
  return el.ownerDocument.defaultView.getComputedStyle(el).visibility !== 'hidden';
}

/**
 * True when a person can see the element: rendered, not transparent, at least 2 by 2 pixels, and not clipped away by
 * itself or an ancestor (as .ds-visually-hidden does). Text inside a [hidden] or display:none element is never seen.
 */
export function isVisible(el) {
  if (!isShown(el)) return false;
  const win = el.ownerDocument.defaultView;
  const box = el.getBoundingClientRect();
  if (box.width < 2 || box.height < 2) return false;
  for (let a = el; a && a.nodeType === 1; a = a.parentElement) {
    const cs = win.getComputedStyle(a);
    if (Number(cs.opacity) === 0) return false;
    if (cs.clipPath && cs.clipPath !== 'none') return false;
    if (cs.clip && cs.clip !== 'auto' && cs.position !== 'static') return false;
    if (a !== el && cs.overflow !== 'visible') {
      const r = a.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false;
    }
  }
  return true;
}

/**
 * The visible text of root, as separate pieces, leaving out text inside any element matched by skip. Used to find
 * text on the screen that no requirement asks for.
 */
export function visibleTextOutside(root, skip) {
  const out = [];
  if (!root) return out;
  const walker = root.ownerDocument.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n.nodeValue.replace(/\s+/g, ' ').trim();
    if (!t) continue;
    const p = n.parentElement;
    if (!p || (skip && p.closest(skip)) || !isVisible(p)) continue;
    out.push(t);
  }
  return out;
}

/** A short description of an element for messages. */
export function describe(el) {
  if (!el) return '(nothing)';
  const parts = [el.tagName.toLowerCase()];
  for (const a of ['data-screen', 'data-state', 'data-role']) if (el.hasAttribute(a)) parts.push(`${a}="${el.getAttribute(a)}"`);
  const cls = el.getAttribute('class');
  if (cls) parts.push(`class="${cls}"`);
  const t = visibleText(el);
  return `<${parts.join(' ')}>${t ? ` "${t.slice(0, 40)}${t.length > 40 ? '...' : ''}"` : ''}`;
}

// Wrap the dummy-data server's handle once, so the harness sees every request it gets, with or without the client.
const wrapped = new WeakSet();
function watchServer(server, h) {
  if (!server || wrapped.has(server)) return;
  wrapped.add(server);
  const original = server.handle;
  server.handle = async function handleSeenByTests(method, path) {
    h.serverSeen.push({ method, path });
    return original.call(server, method, path);
  };
}

/**
 * @param {{flowUrl?: string, iframe?: HTMLIFrameElement, timeZone?: string}} [options]
 */
export async function createHarness(options = {}) {
  const flowUrl = options.flowUrl || (typeof window !== 'undefined' && window.__flowUrlOverride) || DEFAULT_FLOW_URL;
  let iframe = options.iframe || null;
  const ownsIframe = !iframe;
  if (ownsIframe) {
    iframe = document.createElement('iframe');
    iframe.title = 'Screen under test';
    iframe.setAttribute('aria-hidden', 'true');
    iframe.setAttribute('data-test-flow', '');
    iframe.tabIndex = -1;
    // Off-screen with a real phone-sized box, so layout and computed styles are real. Not display:none.
    Object.assign(iframe.style, { position: 'fixed', left: '-10000px', top: '0', width: `${PHONE.width}px`, height: `${PHONE.height}px`, border: '0', background: '#ffffff' });
    const url = new URL(flowUrl, location.href);
    url.searchParams.set('latency', String(LATENCY_MS));
    iframe.src = url.href;
    document.body.appendChild(iframe);
  }

  const h = {
    iframe,
    flowUrl,
    /** The viewer's time zone for this run: given by the test driver, else the browser's own. */
    timeZone: options.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone,
    serverSeen: [],
    get win() { return iframe.contentWindow; },
    get doc() { return iframe.contentDocument; },
    get app() { return iframe.contentWindow && iframe.contentWindow.flowApp; },

    /** The one element with data-screen="reading", or null. */
    screens() { return [...this.doc.querySelectorAll('[data-screen]')]; },
    screen() {
      const all = this.screens();
      return all.length === 1 && all[0].getAttribute('data-screen') === 'reading' ? all[0] : null;
    },
    state() { const s = this.screen(); return s ? s.getAttribute('data-state') : null; },
    /** Where the screen is now, in words, for observed values. */
    where() {
      const all = this.screens();
      if (all.length === 0) return 'no screen on the page';
      if (all.length > 1) return `${all.length} screens on the page`;
      return `state ${all[0].getAttribute('data-state') || '(none)'}`;
    },
    roles(name) { return [...this.doc.querySelectorAll(`[data-role="${name}"]`)]; },

    /**
     * Mount again with a fresh client and these service settings. Every key the server knows is set,
     * so no test inherits another's set-up. Resolves when the screen has left loading.
     */
    async remount({ reading = {}, fail = false, hold = false } = {}) {
      const app = this.app;
      if (!app || typeof app.remount !== 'function') throw new TestFailure('The flow page has no flowApp.remount.', { observed: 'no flowApp on the page' });
      watchServer(app.server, this);
      this.serverSeen = [];
      await app.remount({ reading: { ...reading }, fail, hold, latencyMs: LATENCY_MS });
      if (app.mountError) throw new TestFailure(`The screen could not be mounted: ${app.mountError}`, { observed: `screen did not mount: ${app.mountError}` });
      // main.js gives up waiting after 5 s; make sure the screen really left loading (or, held, is there at all).
      const start = performance.now();
      while ((!hold && this.state() === 'loading') || !this.screen()) {
        if (performance.now() - start > 3000) break;
        await sleep(20);
      }
      return this.screen();
    },

    /** Put the screen on-screen for a moment and ask the test driver for a picture, if it offers one. */
    async snapshot(name) {
      const take = typeof window !== 'undefined' && window.__snapshot;
      if (typeof take !== 'function') return null;
      const old = iframe.style.cssText;
      Object.assign(iframe.style, { left: '0px', top: '0px', zIndex: '2147483647' });
      await sleep(50);
      try {
        return await take(name);
      } finally {
        iframe.style.cssText = old;
      }
    },

    destroy() { if (ownsIframe && iframe.parentNode) iframe.parentNode.removeChild(iframe); },
  };

  const start = performance.now();
  while (performance.now() - start < 15000) {
    try { if (h.app && (h.app.ready || h.app.mountError)) break; } catch { /* loading */ }
    await sleep(25);
  }
  if (!h.app) { h.destroy(); throw new TestFailure(`The flow page at ${flowUrl} did not load (no flowApp after 15 s).`); }
  if (h.app.mountError) { const e = h.app.mountError; h.destroy(); throw new TestFailure(`The screen could not be mounted: ${e}. Is screen.js there?`); }
  if (!h.app.ready) { h.destroy(); throw new TestFailure(`The flow page at ${flowUrl} did not become ready within 15 s.`); }
  watchServer(h.app.server, h);
  return h;
}
