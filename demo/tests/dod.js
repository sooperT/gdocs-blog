// Definition of done: DOD-DS, DOD-API, DOD-A11Y (standards/definition-of-done.md). DOD-AC is derived from the requirement
// tests, not a check here. DOD-IU is the guard in tools/. The REV- rows are checked by people, never here.
// Each check returns expected and observed as short plain strings, and one plain sentence.
// They run over every state the screen has: ready, unavailable, and loading (the service holds its answer).

import { describe, sleep, TestFailure } from './harness.js';

const AXE_URL = new URL('../vendor/axe.min.js', import.meta.url).href;
export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']; // standards/accessibility.md
const fail = (message) => { throw new TestFailure(message); };

// ---------------------------------------------------------------- design system
function toHex(computed) {
  const m = String(computed).match(/rgba?\(([^)]+)\)/);
  if (!m) return { hex: null, alpha: 1, raw: computed };
  const p = m[1].split(/[\s,\/]+/).filter(Boolean).map(Number);
  const [r, g, b] = p;
  const alpha = p.length > 3 ? p[3] : 1;
  const hex = '#' + [r, g, b].map((n) => Math.round(n).toString(16).padStart(2, '0')).join('');
  return { hex, alpha, raw: computed };
}

/**
 * Inspect the flow document as it is now. Returns a list of offences: { element, offence }.
 * Exported so scenario S1 can run it against a deliberately broken DOM.
 */
export function inspectDesignSystem(doc, manifest) {
  const offences = [];
  const add = (el, offence) => offences.push({ element: el ? describe(el) : '(document)', offence });
  const allowedClasses = new Set(manifest.classes);
  const palette = new Set(manifest.colors.map((c) => c.toLowerCase()));
  const allowedSheets = manifest.forbidden.stylesheetsOtherThan;
  const root = doc.querySelector('.' + manifest.root);
  if (!root) {
    add(null, `no element with class ${manifest.root} found`);
    return offences;
  }

  // Stylesheets: only the two design-system files, no inline <style>, no constructed sheets.
  for (const sheet of doc.styleSheets) {
    const href = sheet.href ? new URL(sheet.href).pathname : null;
    const owner = sheet.ownerNode;
    if (!href) add(owner, 'a <style> element or inline stylesheet is present');
    else if (!allowedSheets.some((f) => href.endsWith('/' + f))) add(owner, `stylesheet ${href} is not one of ${allowedSheets.join(', ')}`);
  }
  if (doc.adoptedStyleSheets && doc.adoptedStyleSheets.length) add(null, 'constructed stylesheets (adoptedStyleSheets) are present');

  const win = doc.defaultView;
  const elements = [root, ...root.querySelectorAll('*')];
  for (const el of elements) {
    if (el.tagName === 'STYLE') add(el, 'a <style> element is inside the flow root');
    const cls = el.getAttribute('class');
    if (cls) {
      for (const c of cls.split(/\s+/).filter(Boolean)) {
        if (!allowedClasses.has(c)) add(el, `class "${c}" is not in the design system manifest`);
      }
    }
    if (el.hasAttribute('style')) add(el, `inline style attribute "${el.getAttribute('style')}"`);

    const cs = win.getComputedStyle(el);
    const colourProps = [['color', 'color'], ['background-color', 'background colour']];
    for (const side of ['top', 'right', 'bottom', 'left']) {
      // A border colour only counts when the border is drawn.
      const style = cs.getPropertyValue(`border-${side}-style`);
      const width = parseFloat(cs.getPropertyValue(`border-${side}-width`)) || 0;
      if (style !== 'none' && style !== 'hidden' && width > 0) colourProps.push([`border-${side}-color`, `border ${side} colour`]);
    }
    for (const [prop, label] of colourProps) {
      const { hex, alpha, raw } = toHex(cs.getPropertyValue(prop));
      if (alpha === 0 && manifest.allowTransparent) continue;
      if (!hex) add(el, `${label} ${raw} could not be read as a colour`);
      else if (alpha !== 1) add(el, `${label} ${raw} is partly transparent, which is not a token colour`);
      else if (!palette.has(hex)) add(el, `${label} ${hex} is not in the palette`);
    }
    const family = cs.getPropertyValue('font-family').trim().replace(/^["']/, '');
    if (!family.startsWith(manifest.fontFamilyStartsWith)) add(el, `font family "${cs.getPropertyValue('font-family')}" does not start with ${manifest.fontFamilyStartsWith}`);
  }
  return offences;
}

// Styling from script breaks design-system rule 3. These patterns are looked for in the flow's own source,
// with comments removed.
const STYLE_FROM_SCRIPT = [
  [/\.style\s*\.\s*[A-Za-z_$]/, 'sets a style property (.style.x)'],
  [/\.style\s*=[^=]/, 'assigns .style'],
  [/\.style\s*\[/, 'sets a style property (.style[...])'],
  [/\bcssText\b/, 'uses cssText'],
  [/\binsertRule\b/, 'uses insertRule'],
  [/\baddRule\b/, 'uses addRule'],
  [/\bdeleteRule\b/, 'uses deleteRule'],
  [/\bremoveRule\b/, 'uses removeRule'],
  [/\bCSSStyleSheet\b/, 'uses CSSStyleSheet'],
  [/\badoptedStyleSheets\b/, 'uses adoptedStyleSheets'],
  [/\bsetProperty\s*\(/, 'calls setProperty('],
  [/\bcreateElement(?:NS)?\s*\(\s*(?:[^,)]*,\s*)?['"`](?:style|link)['"`]/i, 'creates a style or link element'],
  [/setAttribute\s*\(\s*['"`]style['"`]/, "sets a style attribute with setAttribute('style')"],
  [/<style\b/i, 'has a <style> element'],
];

export function scanForStyleFromScript(sources) {
  const found = [];
  for (const { name, code } of sources) {
    for (const [re, what] of STYLE_FROM_SCRIPT) {
      const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
      let m;
      while ((m = g.exec(code))) found.push(`${name} line ${code.slice(0, m.index).split('\n').length} ${what}`);
    }
  }
  return found;
}

/**
 * Compare each design-system stylesheet as loaded in the flow page with the same file fetched fresh.
 * A rule added, removed or changed from script (insertRule, rule.style...) shows up as a difference.
 */
export async function compareLiveStylesheets(doc, manifest, fresh) {
  const out = [];
  for (const sheet of doc.styleSheets) {
    if (!sheet.href) continue;
    const pathname = new URL(sheet.href).pathname;
    const file = manifest.forbidden.stylesheetsOtherThan.find((f) => pathname.endsWith('/' + f));
    if (!file) continue;
    if (!fresh.has(sheet.href)) {
      const text = await (await window.fetch(sheet.href, { cache: 'no-store' })).text();
      const ref = new CSSStyleSheet();
      ref.replaceSync(text);
      fresh.set(sheet.href, [...ref.cssRules].map((r) => r.cssText));
    }
    const want = fresh.get(sheet.href);
    let live;
    try { live = [...sheet.cssRules].map((r) => r.cssText); } catch { out.push(`${file}: its rules could not be read`); continue; }
    if (live.length !== want.length) {
      out.push(`${file} has ${live.length} rules in the page but ${want.length} in the file, so rules were added or removed from script`);
      continue;
    }
    const i = live.findIndex((t, n) => t !== want[n]);
    if (i !== -1) out.push(`${file} rule ${i + 1} differs from the file, so it was changed from script: "${live[i].slice(0, 120)}"`);
  }
  return out;
}

// ---------------------------------------------------------------- API boundary

const FORBIDDEN = [
  [/\bfetch\s*\(/, 'fetch('],
  [/\bXMLHttpRequest\b/, 'XMLHttpRequest'],
  [/\bWebSocket\b/, 'WebSocket'],
  [/\bsendBeacon\b/, 'sendBeacon'],
  [/\bEventSource\b/, 'EventSource'],
];
// XML namespace identifiers are not requests; they are the only absolute URLs allowed.
const NAMESPACES = ['http://www.w3.org/2000/svg', 'http://www.w3.org/1999/xhtml', 'http://www.w3.org/1999/xlink', 'http://www.w3.org/1998/Math/MathML'];

/** Remove JS comments, keeping strings and template literals. Regex literals are not parsed (see notes). */
export function stripComments(src) {
  let out = '';
  let i = 0;
  let quote = null;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (quote) {
      out += c;
      if (c === '\\') { out += n || ''; i += 2; continue; }
      if (c === quote) quote = null;
      i++;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { quote = c; out += c; i++; continue; }
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') { const end = src.indexOf('*/', i + 2); i = end === -1 ? src.length : end + 2; continue; }
    out += c;
    i++;
  }
  return out;
}

function stripHtmlComments(src) { return src.replace(/<!--[\s\S]*?-->/g, ''); }

function lineOf(src, index) { return src.slice(0, index).split('\n').length; }

function scanText(file, text, problems) {
  for (const [re, name] of FORBIDDEN) {
    const g = new RegExp(re.source, 'g');
    let m;
    while ((m = g.exec(text))) problems.push(`${file} line ${lineOf(text, m.index)} uses ${name}`);
  }
  const urls = /https?:\/\/[^\s'"`)<>]*/g;
  let m;
  while ((m = urls.exec(text))) {
    if (NAMESPACES.some((ns) => m[0].startsWith(ns))) continue;
    problems.push(`${file} line ${lineOf(text, m.index)} has the absolute URL ${m[0]}`);
  }
}

function importSpecifiers(code) {
  const specs = [];
  const res = [
    /\bimport\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    /\bexport\s+[\s\S]*?\s+from\s+['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const re of res) {
    let m;
    while ((m = re.exec(code))) specs.push(m[1]);
  }
  const dynamicNonLiteral = /\bimport\s*\(\s*[^'"\s)]/.test(code);
  return { specs, dynamicNonLiteral };
}

/** Static part: walk the flow's own files from flow/index.html through every import. */
export async function scanFlowSources(flowUrl) {
  const problems = [];
  const scanned = [];
  const sources = []; // { name, code } with comments removed, for checks that scan the source
  const base = new URL(flowUrl, location.href);
  const flowDir = new URL('./', base).href;
  const platformDir = new URL('../platform/', import.meta.url).href;
  const mainJs = new URL('main.js', flowDir).href;
  const rel = (u) => (u.startsWith(flowDir) ? 'flow/' + u.slice(flowDir.length) : u);

  const res = await window.fetch(base.href, { cache: 'no-store' }); // the check's own request, not the flow's
  if (!res.ok) fail(`Could not read ${base.href} to check it (HTTP ${res.status}).`);
  const html = await res.text();
  const htmlCode = stripHtmlComments(html);
  scanned.push('flow/index.html');
  sources.push({ name: 'flow/index.html', code: htmlCode.replace(/<script\b[^>]*>([\s\S]*?)<\/script>/gi, (m, js) => m.replace(js, stripComments(js))) });
  scanText('flow/index.html', htmlCode, problems);

  const queue = [];
  const enqueue = (spec, fromUrl, fromName) => {
    const u = new URL(spec, fromUrl);
    if (u.protocol === 'data:' || u.protocol === 'blob:') { problems.push(`${fromName} loads code from a ${u.protocol} URL, which cannot be checked`); return; }
    if (u.origin !== location.origin) { problems.push(`${fromName} loads ${u.href} from another origin`); return; }
    const href = u.href.split('#')[0].split('?')[0];
    if (href.startsWith(platformDir) && fromUrl !== mainJs) problems.push(`${fromName} imports ${new URL(href).pathname} from platform/; only flow/main.js may`);
    if (href.startsWith(flowDir) && !scanned.includes(rel(href)) && !queue.includes(href)) queue.push(href);
  };
  // <script src> and <link href> in the page.
  for (const m of htmlCode.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) enqueue(m[1], base.href, 'flow/index.html');
  for (const m of htmlCode.matchAll(/<link\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi)) {
    const u = new URL(m[1], base.href);
    // A data: URL (for example an empty icon) is inline and makes no request, so it is not a boundary crossing.
    if (u.protocol === 'data:') continue;
    if (u.origin !== location.origin) problems.push(`flow/index.html links to ${u.href} on another origin`);
  }
  // Inline module scripts.
  for (const m of htmlCode.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    const { specs, dynamicNonLiteral } = importSpecifiers(stripComments(m[1]));
    for (const s of specs) enqueue(s, base.href, 'flow/index.html');
    if (dynamicNonLiteral) problems.push('flow/index.html has a dynamic import whose target cannot be checked');
  }
  while (queue.length) {
    const url = queue.shift();
    const name = rel(url);
    const r = await window.fetch(url, { cache: 'no-store' });
    scanned.push(name);
    if (!r.ok) { problems.push(`${name} is imported but could not be read (HTTP ${r.status})`); continue; }
    const code = stripComments(await r.text());
    sources.push({ name, code });
    scanText(name, code, problems);
    const { specs, dynamicNonLiteral } = importSpecifiers(code);
    if (dynamicNonLiteral) problems.push(`${name} has a dynamic import whose target cannot be checked`);
    for (const s of specs) enqueue(s, url, name);
  }
  return { problems, scanned, sources };
}

// ---------------------------------------------------------------- the states

const STATES = [
  { id: 'ready', label: 'ready', patch: {} },
  { id: 'unavailable', label: 'unavailable', patch: { fail: true } },
  { id: 'loading', label: 'loading', patch: { hold: true } },
];
const N_STATES = `${STATES.length} states`;

/** Mount each state and run fn there. Returns states that could not be reached, with the reason. */
async function eachState(h, fn) {
  const missed = [];
  for (const s of STATES) {
    await h.remount(s.patch);
    if (h.state() !== s.id) { missed.push(`${s.label} (found ${h.where()})`); continue; }
    await fn(s);
  }
  return missed;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

async function dodDS(ctx) {
  const { h, manifest } = ctx;
  const { sources } = await scanFlowSources(h.flowUrl);
  const fromScript = scanForStyleFromScript(sources);
  const fresh = new Map();
  const offences = new Map(); // "element: offence" -> states
  const sheets = new Map();
  const missed = await eachState(h, async (s) => {
    for (const o of inspectDesignSystem(h.doc, manifest)) {
      const k = `${o.element}: ${o.offence}`;
      offences.set(k, [...(offences.get(k) || []), s.label]);
    }
    for (const msg of await compareLiveStylesheets(h.doc, manifest, fresh)) sheets.set(msg, [...(sheets.get(msg) || []), s.label]);
  });
  const found = [
    ...fromScript.map((x) => `styling from script: ${x}`),
    ...[...sheets.keys()].map((x) => `stylesheet changed at run time: ${x}`),
    ...[...offences].map(([k, st]) => `${k} (${st.join(', ')})`),
    ...missed.map((x) => `could not reach ${x}`),
  ];
  const pass = found.length === 0;
  return {
    pass,
    expected: '0 problems',
    observed: pass ? `0 problems in ${sources.length} files and ${N_STATES}` : `${plural(found.length, 'problem')}: ${found.slice(0, 3).join('; ')}${found.length > 3 ? '; and more' : ''}`,
    message: pass
      ? 'Only design system classes, stylesheets, colours and font, and no styling from script.'
      : 'The screen uses something outside the design system.',
    details: { found, scanned: sources.map((x) => x.name) },
  };
}

async function dodApi(ctx) {
  const { h, contract } = ctx;
  const allowed = new Set(contract.endpoints.map((e) => `${e.method} ${e.path}`));
  const { problems, scanned } = await scanFlowSources(h.flowUrl);
  const runtime = [];
  const missed = await eachState(h, async (s) => {
    await sleep(150); // a late or repeated call has time to show
    const calls = h.app.client.calls().map((c) => `${c.method} ${c.path}`);
    for (const c of calls) if (!allowed.has(c)) runtime.push(`${s.label}: called ${c}, not in the contract`);
    if (calls.length !== 1) runtime.push(`${s.label}: ${plural(calls.length, 'call')} on mount, expected 1`);
    if (h.serverSeen.length > calls.length) runtime.push(`${s.label}: the service got ${h.serverSeen.length} requests but the client logged ${calls.length}`);
  });
  for (const e of h.win.performance.getEntriesByType('resource')) {
    if (new URL(e.name).origin !== h.win.location.origin) runtime.push(`requested ${e.name} from another origin`);
  }
  const found = [...problems, ...runtime, ...missed.map((x) => `could not reach ${x}`)];
  const pass = found.length === 0;
  return {
    pass,
    expected: '1 call to GET /v1/readings/latest per mount, nothing else',
    observed: pass ? `1 call per mount in ${N_STATES}; ${scanned.length} files scanned, no other network use` : `${plural(found.length, 'problem')}: ${found.slice(0, 3).join('; ')}${found.length > 3 ? '; and more' : ''}`,
    message: pass ? 'The screen talks only to the platform client, once, on a path in the contract.' : 'The screen goes outside the platform API.',
    details: { found, scanned },
  };
}

async function ensureAxe(h) {
  if (h.win.axe) return h.win.axe;
  await new Promise((resolve, reject) => {
    const s = h.doc.createElement('script');
    s.src = AXE_URL;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`Could not load axe-core from ${AXE_URL}`));
    h.doc.head.appendChild(s);
  });
  return h.win.axe;
}

async function dodA11y(ctx) {
  const { h } = ctx;
  const violations = [];
  const missed = await eachState(h, async (s) => {
    const axe = await ensureAxe(h);
    const res = await axe.run(h.doc, { runOnly: { type: 'tag', values: AXE_TAGS }, resultTypes: ['violations'] });
    for (const v of res.violations) for (const n of v.nodes) violations.push(`${v.id} (${v.impact}) at ${n.target.join(' ')} in ${s.label}`);
  });
  const found = [...violations, ...missed.map((x) => `could not reach ${x}`)];
  const pass = found.length === 0;
  return {
    pass,
    expected: '0 violations',
    observed: pass ? `0 violations in ${N_STATES}` : `${plural(violations.length, 'violation')}${missed.length ? `, ${missed.length} state not reached` : ''}: ${found.slice(0, 3).join('; ')}${found.length > 3 ? '; and more' : ''}`,
    message: pass
      ? `axe-core found no violations for ${AXE_TAGS.join(', ')}. Automated checks cover only part of WCAG; a person checks the rest.`
      : 'axe-core found accessibility violations. Automated checks cover only part of WCAG; a person checks the rest.',
    details: { found, tags: AXE_TAGS },
  };
}

export const dod = [
  { id: 'DOD-DS', title: 'Design system only', run: dodDS },
  { id: 'DOD-API', title: 'Platform API only', run: dodApi },
  { id: 'DOD-A11Y', title: 'Accessibility, automated part', run: dodA11y },
];
