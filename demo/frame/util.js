// Small helpers for the frame. No library.

/** Create an element. props: attributes (class, data-*, aria-*), on* handlers, text, html. Children may be strings. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'text') el.textContent = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Fetch a local file by relative URL. Never throws: returns { ok, data, error, status }. */
export async function load(url, kind = 'json') {
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return { ok: false, status: res.status, error: `${url} answered ${res.status}` };
    const data = kind === 'json' ? await res.json() : await res.text();
    return { ok: true, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 0, error: `${url} could not be read: ${err.message}` };
  }
}

/** True when a local file exists (HEAD request, relative URL). */
export async function exists(url) {
  try {
    const res = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    return res.ok;
  } catch { return false; }
}

export function shortHash(hash) { return hash ? String(hash).slice(0, 7) : ''; }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');

/** One time format everywhere: 24-hour clock in the visitor's local time, with the date. "17 Dec 2026, 16:31". */
export function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Time of day only, 24-hour: "16:31". */
export function fmtClock(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The kind of a commit: spec, build, tests, evidence or frame. Falls back on the agent trailer when kind is absent. */
export function commitKind(c) {
  if (c && c.kind) return c.kind;
  return { lead: 'spec', build: 'build', guardrails: 'tests', frame: 'frame' }[c && c.agent] || (c && c.agent) || '';
}
export const isBuildCommit = (c) => commitKind(c) === 'build';

export function statusWord(status) {
  return { pass: 'pass', fail: 'fail', running: 'running', pending: 'pending', caught: 'caught', 'not-caught': 'not caught' }[status] || (status || 'not run');
}

/** A pass, fail or other status as words with a restrained colour class. Never colour alone. */
export function statusTag(status, label) {
  const cls = status === 'pass' || status === 'caught' ? 'st st-pass' : status === 'fail' || status === 'not-caught' ? 'st st-fail' : 'st st-other';
  return h('span', { class: cls }, label || statusWord(status));
}

/** Count what a visitor does. A no-op wherever the site's page counter is not loaded (localhost, blockers). */
export function track(name, data) { try { if (window.umami) window.umami.track(name, data); } catch { /* never break the page */ } }

export const bus = new EventTarget();
export function emit(type, detail) { bus.dispatchEvent(new CustomEvent(type, { detail })); }
export function on(type, fn) { bus.addEventListener(type, (e) => fn(e.detail)); }
