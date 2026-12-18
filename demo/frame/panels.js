// The detail panel: the real data behind the clicked box. One short source line, then the data. No prose of our own.
import { h, fmtTime, track } from './util.js';
import { renderMarkdown } from './md.js';
import { dodRows, reviewRows, criteria, shownInputs, sourceOf, FLOW } from './data.js';

let S = null;
let current = null;
let reqTab = null;
let stdTab = 'dod';
let phone = null; // { iframe, closed }

export function initPanels(state) { S = state; }
export function currentPanel() { return current; }
const $ = (id) => document.getElementById(id);

function md(text, off = 2) { const d = h('div', { class: 'md' }); d.innerHTML = renderMarkdown(text || '', off); return d; }
const none = (t) => h('p', { class: 'dim' }, t);
/** The inputs on show (the run's own copies, or the current files) and where one was read. */
const I = () => shownInputs(S);
const from = (rel) => sourceOf(S, rel);

function tag(status) {
  const s = String(status || 'not run');
  const cls = ['pass', 'within'].includes(s) ? 'st-pass' : ['fail', 'outside', 'error'].includes(s) ? 'st-fail' : 'st-other';
  return h('span', { class: `st ${cls}` }, s);
}

function more(label, fill, cls = '', open = false) {
  const body = h('div', { class: `more-body ${cls}`, ...(cls.includes('scroll') ? { tabindex: '0', role: 'region', 'aria-label': label } : {}) });
  const d = h('details', { class: 'more' }, h('summary', {}, label), body);
  let done = false;
  const show = () => { if (d.open && !done) { done = true; const out = fill(); body.replaceChildren(...(Array.isArray(out) ? out : [out])); } };
  d.addEventListener('toggle', show);
  d.firstChild.addEventListener('click', () => { if (!d.open) track('demo-unfold', { what: label }); });
  if (open) { d.open = true; show(); }
  return d;
}

/** What the panels may show of the run: everything at rest; during a replay only what has happened. */
function view() {
  const data = (S.shown && S.shown.data) || {};
  const st = S.prog || {};
  const done = !S.playing || st.finished;
  return { data, st, done, results: data.results && Array.isArray(data.results.results) ? data.results.results : [] };
}

// ---------------------------------------------------------------- trace helpers

let targetCriterion = null;

/** A test id as a button: it opens Requirements on the requirement it traces to. */
function testLink(testId, requirementId, criterionId) {
  const req = requirementId || (/R\d+/.exec(String(testId || '')) || [null])[0];
  if (!testId) return h('span', { class: 'mono dim' }, 'none');
  return h('button', { type: 'button', class: 'idlink mono', title: req ? `Open ${req} in Requirements` : '',
    onclick: () => { track('demo-trace', { test: testId }); if (S.playing) S.userPicked = true; reqTab = req; targetCriterion = criterionId || null; openPanel('requirements', { focus: true }); } }, testId);
}

/** The example a test sets up, as compact text: the service answer it uses. */
const oneAnswer = (o) => (o && typeof o === 'object' ? Object.entries(o).map(([k, x]) => `${k}: ${JSON.stringify(x)}`).join(', ') : String(o));
function exampleText(ex) {
  if (ex == null) return '';
  const v = ex && typeof ex === 'object' && 'service' in ex ? ex.service : ex;
  return Array.isArray(v) ? v.map(oneAnswer).join(' | ') : oneAnswer(v);
}

/** The example as a cell: the file it comes from, if any, then the service's answer, one field or answer a line. */
function exampleCell(ex) {
  if (ex == null) return '';
  if (!(ex && typeof ex === 'object' && 'service' in ex)) return String(ex);
  const v = ex.service;
  const src = ex.source ? h('span', { class: 'ex-src dim' }, ex.source.split('/').flatMap((p, i) => (i ? ['/', h('wbr'), p] : [p]))) : null;
  const val = (x) => (typeof x === 'string' ? x : JSON.stringify(x));
  const extra = Object.entries(ex).filter(([k]) => k !== 'service' && k !== 'source');
  let body;
  if (v && typeof v === 'object' && !Array.isArray(v)) body = h('dl', { class: 'kv' }, [...Object.entries(v), ...extra].flatMap(([k, x]) => [h('dt', {}, k), h('dd', {}, val(x))]));
  else {
    const line = (o) => (o && typeof o === 'object' ? Object.entries(o).map(([k, x]) => `${k}: ${val(x)}`).join(', ') : String(o));
    body = h('ul', { class: 'ex-list' }, [...(Array.isArray(v) ? v : [v]).map((x) => h('li', {}, line(x))), ...(extra.length ? [h('li', {}, line(Object.fromEntries(extra)))] : [])]);
  }
  return [src, body];
}

function expectList(exp, changed = []) {
  if (exp == null) return '';
  if (typeof exp !== 'object') return String(exp);
  const val = (v) => (typeof v === 'string' ? v : Array.isArray(v) ? v.map((x) => JSON.stringify(x)).join(', ') : JSON.stringify(v));
  return h('dl', { class: 'kv' }, Object.entries(exp).flatMap(([k, v]) => [h('dt', {}, k),
    h('dd', {}, val(v), changed.includes(k) ? changedMark() : null)]));
}

const changedMark = () => h('span', { class: 'st st-other changed' }, 'changed');

/** The variant (spec/variants/) that changes this criterion, if the page offers one. */
const variantFor = (criterionId) => ((S.inputs && S.inputs.variants) || []).find((v) => v.criterionId === criterionId) || null;

/** The drop-down on a criterion that has a variant: the wording as written, or the variant. */
function variantSelect(v, reqId) {
  const sel = h('select', { id: 'ac-variant', class: 'ac-variant', 'aria-label': `${v.criterionId} wording`,
    onchange: (e) => {
      track('demo-variant', { variant: e.target.value || 'as-written' });
      const y = window.scrollY;
      S.onVariant(e.target.value || null); // clears the page, as Reset does
      reqTab = reqId; targetCriterion = null;
      openPanel('requirements', { focus: false });
      window.scrollTo(0, y); // closing the panel shortened the page for a moment
      const again = document.getElementById('ac-variant');
      if (again) again.focus({ preventScroll: true });
    } },
  h('option', { value: '', selected: !S.variant }, v.asWrittenLabel || 'As written'),
  h('option', { value: v.id, selected: S.variant === v.id }, v.label || v.id));
  return sel;
}

function resultCell(r, status) {
  if (!r || !status) return tag('not run');
  const parts = [h('dl', {}, h('dt', {}, 'Expected'), h('dd', {}, r.expected || ''), h('dt', {}, 'Observed'), h('dd', {}, r.observed || ''))];
  const v = r.variation;
  if (v) parts.push(h('p', { class: 'dim var-h' }, 'Variation ', tag(v.status)), h('dl', {},
    v.example != null ? [h('dt', {}, 'Example'), h('dd', { class: 'mono' }, exampleText(v.example))] : [],
    h('dt', {}, 'Expected'), h('dd', {}, v.expected || ''), h('dt', {}, 'Observed'), h('dd', {}, v.observed || '')));
  return h('details', { class: 'cell' }, h('summary', {}, tag(status), v ? h('span', { class: 'dim small' }, `variation ${v.status}`) : null), ...parts);
}

// ---------------------------------------------------------------- panels

const PANELS = {
  requirements() {
    const spec = I().spec;
    if (!spec) return { title: 'Requirements', src: 'spec/slice.json is missing', body: [] };
    const { done, results, st } = view();
    if (!reqTab || !spec.requirements.some((r) => r.id === reqTab)) reqTab = spec.requirements[0] && spec.requirements[0].id;
    const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Requirements' }, spec.requirements.map((r) =>
      h('button', { type: 'button', role: 'tab', id: `rt-${r.id}`, 'aria-selected': String(r.id === reqTab), 'aria-controls': 'rt-panel', tabindex: r.id === reqTab ? '0' : '-1',
        onclick: () => { track('demo-tab', { tab: r.id }); reqTab = r.id; refreshPanel(); document.getElementById(`rt-${r.id}`).focus(); } }, r.id)));
    tabs.addEventListener('keydown', (e) => {
      const ids = spec.requirements.map((r) => r.id); const i = ids.indexOf(reqTab);
      const n = e.key === 'ArrowRight' ? ids[(i + 1) % ids.length] : e.key === 'ArrowLeft' ? ids[(i - 1 + ids.length) % ids.length] : null;
      if (n) { e.preventDefault(); reqTab = n; refreshPanel(); document.getElementById(`rt-${n}`).focus(); }
    });
    const req = spec.requirements.find((r) => r.id === reqTab);
    const rows = (req.acceptance || []).map((ac) => {
      const t = ac.test || {};
      const r = results.find((x) => x.criterionId === ac.id || (t.id && x.id === t.id));
      const seen = !done && r ? st.final && st.final.get(r.id) : null;
      const status = done ? (r ? r.status : null) : seen;
      const v = variantFor(ac.id);
      const on = v && spec.variant === v.id; // the spec on show has this variant applied
      const changedExpect = on ? Object.keys(((v.change || {}).test || {}).expect || {}) : [];
      return h('tr', { class: [ac.id === targetCriterion ? 'is-target' : '', on ? 'is-changed' : ''].filter(Boolean).join(' ') },
        h('td', {}, h('span', { class: 'mono idtag' }, ac.id), ' ',
          v ? h('span', { class: 'ac-variant-wrap' }, variantSelect(v, req.id)) : null,
          v ? h('span', { class: 'ac-text' }, `Given ${ac.given}, then ${ac.then}${/[.?!]"?$/.test(ac.then) ? '' : '.'}`, on && (v.change || {}).then ? [' ', changedMark()] : null) : `Given ${ac.given}, then ${ac.then}${/[.?!]"?$/.test(ac.then) ? '' : '.'}`),
        h('td', { class: 'mono' }, t.id || (r && r.id) || 'none'),
        h('td', { class: 'mono ex' }, exampleCell(t.example)),
        h('td', {}, expectList(t.expect, changedExpect)),
        h('td', {}, resultCell(r, status)));
    });
    return {
      title: 'Requirements',
      src: `${from('spec/slice.json')} · v${spec.version} · ${spec.owner}`,
      body: [
        h('p', { class: 'dim' }, h('span', { class: 'mono' }, `${spec.story.id} `), spec.story.text),
        tabs,
        h('div', { role: 'tabpanel', id: 'rt-panel', 'aria-labelledby': `rt-${reqTab}` },
          h('p', { class: 'stmt' }, req.statement),
          h('table', { class: 'tbl tbl-req' }, h('thead', {}, h('tr', {}, ['Criterion', 'Test', 'Example', 'Expected', 'Result'].map((c) => h('th', { scope: 'col' }, c)))), h('tbody', {}, rows))),
      ].filter(Boolean),
    };
  },

  standards() {
    const TABS = [['dod', 'Definition of done'], ['ds', 'Design system'], ['a11y', 'Accessibility']];
    const pick = (id) => { stdTab = id; refreshPanel(); const b = document.getElementById(`st-${id}`); if (b) b.focus(); };
    const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Standards' }, TABS.map(([id, label]) =>
      h('button', { type: 'button', role: 'tab', id: `st-${id}`, 'aria-selected': String(id === stdTab), 'aria-controls': 'st-panel', tabindex: id === stdTab ? '0' : '-1', onclick: () => { track('demo-tab', { tab: id }); pick(id); } }, label)));
    tabs.addEventListener('keydown', (e) => {
      const ids = TABS.map((t) => t[0]); const i = ids.indexOf(stdTab);
      const n = e.key === 'ArrowRight' ? ids[(i + 1) % ids.length] : e.key === 'ArrowLeft' ? ids[(i - 1 + ids.length) % ids.length] : null;
      if (n) { e.preventDefault(); pick(n); }
    });
    const ver = (text) => { const m = /Version (\d+(?:\.\d+)*)/.exec(text || ''); return m ? ` · v${m[1]}` : ''; };
    const panel = (...kids) => h('div', { role: 'tabpanel', id: 'st-panel', 'aria-labelledby': `st-${stdTab}`, class: 'tabpanel' }, kids);
    if (stdTab === 'ds') {
      const m = I().dsManifest;
      return { title: 'Standards', src: `${from('design-system/tokens.css')} · components.css${m && m.version ? ` · v${m.version}` : ''}`,
        body: [tabs, panel(designSystem(), more('Rules for agents', () => (I().dsRules ? md(I().dsRules) : none('Missing.')), 'scroll'))] };
    }
    if (stdTab === 'a11y') {
      const url = (/https:\/\/www\.w3\.org\/[^\s)]+/.exec(I().a11y || '') || [null])[0];
      return { title: 'Standards', src: `${from('standards/accessibility.md')}${ver(I().a11y)}`,
        body: [tabs, panel(
          url ? h('p', {}, h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, 'WCAG 2.2, the published standard'), h('span', { class: 'dim mono' }, ` ${url}`)) : null,
          I().a11y ? md(I().a11y) : none('Missing.'))] };
    }
    const spec = I().spec || {};
    const iu = spec.intendedUse || {};
    const rows = dodRows(I().dod);
    const revs = reviewRows(I().dod);
    const checklist = (list, status) => h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, ['Id', 'Done means', 'Checked by', ...(status ? ['Status'] : [])].map((c) => h('th', { scope: 'col' }, c)))),
      h('tbody', {}, list.map((r) => h('tr', {}, h('td', { class: 'mono' }, r.id), h('td', {}, r.rule), h('td', {}, r.by), status ? h('td', {}, tag(status)) : null))));
    return {
      title: 'Standards',
      src: `${from('standards/definition-of-done.md')}${ver(I().dod)}`,
      body: [tabs, panel(
        h('div', { class: 'iu' }, h('h3', {}, 'Intended use'), h('p', {}, iu.statement || 'Not in the spec.'),
          h('ul', { class: 'plain' }, (iu.notFor || []).map((x) => h('li', {}, x)))),
        rows.length ? [h('h3', {}, 'Checked automatically, at the gate'), checklist(rows)] : none('standards/definition-of-done.md is missing.'),
        revs.length ? [h('h3', {}, 'Checked by a person, after the gate'), checklist(revs, 'not yet')] : null)],
    };
  },

  build() {
    const { data, done } = view();
    const evs = S.playing ? S.played : ((S.shown && S.shown.events) || []);
    const lines = buildLog(evs);
    const req = (S.prog && S.prog.request) || (data.record && data.record.request) || (S.shown && S.shown.entry && S.shown.entry.request) || null;
    return {
      title: 'Agent build',
      src: S.shown && S.shown.entry ? `${data.dir ? `${data.dir}/events.jsonl` : S.shown.entry.id} · ${S.shown.truth}` : 'No run',
      body: [
        req ? h('p', { class: 'request' }, h('span', { class: 'dim' }, 'Request: '), h('q', {}, req)) : null,
        lines.length ? h('ol', { class: 'log', 'aria-label': 'Build log', tabindex: '0' }, lines.map(([t, kind, txt]) => h('li', { class: `log-${kind}` }, h('span', { class: 't mono' }, t), h('span', {}, txt)))) : none('No events.'),
        data.notes && done ? more('Agent\'s notes', () => md(data.notes), 'scroll', true) : null,
        data.screenSrc && done ? more('flow/screen.js', () => h('pre', {}, data.screenSrc), 'scroll') : null,
      ].filter(Boolean),
    };
  },

  tests() {
    const { data, done, results, st } = view();
    const reqRows = done ? results.filter((r) => r.kind === 'requirement') : [];
    const dod = done ? results.filter((r) => r.kind === 'dod') : [];
    const ids = dodRows(I().dod).map((r) => r.id);
    const nCrit = criteria(I().spec).length;
    const g = data.guard;
    // During a replay the done gate's own answer is all there is: show it, with the guard's verdict if it gave one.
    const gate = !done && st.gate && st.gate.status !== 'running' ? st.gate : null;
    const dodLine = (id) => {
      if (id === 'DOD-AC') {
        // Derived, not a test of its own: it passes when every requirement test passes.
        if (gate) {
          // A pass only when the gate reports every requirement test as run and passed.
          const reqPassed = (gate.passedIds || []).filter((x) => /^T-/.test(x)).length;
          const s = (gate.failedIds || []).some((x) => /^T-/.test(x)) ? 'fail' : nCrit && reqPassed >= nCrit ? 'pass' : 'not run';
          return h('tr', {}, h('td', { class: 'mono' }, id), h('td', {}, tag(s)), h('td', {}, 'Done gate'));
        }
        const n = reqRows.filter((r) => r.status === 'pass').length;
        const s = !reqRows.length ? 'not run' : n === reqRows.length ? 'pass' : 'fail';
        return h('tr', {}, h('td', { class: 'mono' }, id), h('td', {}, tag(s)), h('td', {}, reqRows.length ? `${n} of ${reqRows.length} acceptance tests passed` : ''));
      }
      if (gate) {
        const gg = id === 'DOD-IU' ? gate.guard : null;
        // The gate runs the guard only after the tests pass: no verdict yet is "not run", never a pass.
        // A check counts as passed only when the gate reports it as run and passed; one it does not name did not run.
        const s = gg ? gg.status : id === 'DOD-IU' ? 'not run' : (gate.failedIds || []).includes(id) ? 'fail' : (gate.passedIds || []).includes(id) ? 'pass' : 'not run';
        return h('tr', {}, h('td', { class: 'mono' }, id), h('td', {}, tag(s), gg && gg.mode === 'stub' ? h('span', { class: 'st st-other' }, 'stub') : null), h('td', {}, gg ? gg.reason || '' : 'Done gate'));
      }
      if (id === 'DOD-IU') {
        if (!done || !g) return h('tr', {}, h('td', { class: 'mono' }, id), h('td', {}, tag('not run')), h('td', {}, ''));
        return h('tr', {}, h('td', { class: 'mono' }, id), h('td', {}, tag(g.status), g.mode === 'stub' ? h('span', { class: 'st st-other' }, 'stub') : null), h('td', {}, g.reason || ''));
      }
      const r = dod.find((x) => x.id === id);
      return h('tr', {}, h('td', { class: 'mono' }, id), h('td', {}, tag(r ? r.status : 'not run')), h('td', {}, r ? r.message || '' : ''));
    };
    const live = !done && st.final && st.final.size ? [...st.final.entries()] : [];
    return {
      title: 'Tests',
      src: data.results ? `${data.dir ? `${data.dir}/` : ''}test-results.json · ${fmtTime(data.results.finishedAt)}${data.results.specVersion ? ` · spec v${data.results.specVersion}` : ''}` : 'No test results',
      body: [
        h('h3', {}, 'Requirement tests, this build'),
        h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, ['Test and criterion', 'Requirement', 'Result'].map((c) => h('th', { scope: 'col' }, c)))),
          h('tbody', {}, (reqRows.length ? reqRows.map((r) => [r.id, r.requirementId, r.status, r.criterionId]) : live.filter(([id]) => /^T-/.test(id)).map(([id, s]) => [id, (/R\d+/.exec(id) || [''])[0], s]))
            .map(([id, rq, s, cid]) => h('tr', {}, h('td', {}, testLink(id, rq, cid), cid ? h('span', { class: 'mono idtag' }, ` ${cid}`) : null), h('td', { class: 'mono' }, rq || ''), h('td', {}, tag(s)))))),
        !reqRows.length && !live.length ? none(gate && typeof gate.passed === 'number' ? `Done gate: ${gate.passed} of ${gate.total} pass.` : S.playing ? 'Not run yet.' : 'Not run.') : null,
        h('h3', {}, 'Definition of done, every build'),
        h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, ['Check', 'Result', 'Evidence'].map((c) => h('th', { scope: 'col' }, c)))), h('tbody', {}, ids.map(dodLine))),
      ].filter(Boolean),
    };
  },

  release() {
    const { data, done } = view();
    const rec = data.record;
    if (!rec || !done) return { title: 'Release record', src: 'release-record.json', body: [none('No record yet.')] };
    const base = data.dir ? `${data.dir}/` : '';
    const head = [
      rec.spec ? `${rec.spec.id} v${rec.spec.version}${rec.spec.variant ? `, variant ${rec.spec.variant}` : ''}` : null,
      rec.ranAt ? fmtTime(rec.ranAt) : null,
      rec.writtenBy === 'pipeline' ? 'written by the pipeline' : `written by ${rec.writtenBy || 'unknown'}`,
      rec.mode ? String(rec.mode).replace('-', ' ') : null,
    ].filter(Boolean).join(' · ');
    // The lasting identifiers: sha256 of what was tested. Commits of a run's temporary workspace are not shown.
    const sha = (label, x) => (x && x.sha256 ? `${label} ${String(x.sha256).slice(0, 8)}` : null);
    const hashLine = [sha('spec', rec.spec), sha('screen', rec.build), sha('tests', rec.tests), sha('service', rec.service)].filter(Boolean);
    const ids = hashLine.length ? `sha256 ${hashLine.join(' · ')}` : '';
    const rows = rec.rows || [];
    const reqs = rows.filter((r, i) => rows.findIndex((x) => x.requirementId === r.requirementId) === i);
    const story = rec.spec && rec.spec.story;
    const sec = (title, ...kids) => h('section', { class: 'rel-sec', 'aria-label': title }, h('h3', {}, title), ...kids);
    // Captioned with the state the test saw when it took the picture, and that test's result.
    const shot = (s) => h('figure', { class: 'shot' },
      h('a', { href: base + s.snapshot, target: '_blank', rel: 'noopener', 'aria-label': `${s.label}, full size` },
        h('img', { src: base + s.snapshot, alt: `The screen, state ${s.state}. Taken during ${s.testId}.`, loading: 'lazy', class: 'snap', onerror: (e) => e.target.closest('a').replaceWith(none('Snapshot missing.')) })),
      h('figcaption', {}, s.label, ' ', tag(s.status), h('span', { class: 'mono dim' }, s.testId)));
    const screens = Array.isArray(rec.screens) ? rec.screens : [];
    const revs = reviewRows(I().dod);
    const ev = (r) => {
      const v = r.variation;
      const dl = h('dl', {},
        h('dt', {}, 'Requirement'), h('dd', {}, h('span', { class: 'mono' }, `${r.requirementId} `), r.statement || ''),
        h('dt', {}, 'Criterion'), h('dd', {}, h('span', { class: 'mono' }, `${r.criterionId || ''} `), r.criterion || ''),
        h('dt', {}, 'Test'), h('dd', { class: 'mono' }, r.testId || ''),
        h('dt', {}, 'Example'), h('dd', { class: 'mono ex' }, r.example != null ? exampleCell(r.example) : 'not in the record'),
        h('dt', {}, 'Expected'), h('dd', {}, r.expected || ''),
        h('dt', {}, 'Observed'), h('dd', {}, r.observed || ''),
        v ? [h('dt', {}, 'Variation'), h('dd', {}, tag(v.status), v.example != null ? h('span', { class: 'mono' }, exampleText(v.example)) : null),
          h('dt', {}, 'Expected'), h('dd', {}, v.expected || ''), h('dt', {}, 'Observed'), h('dd', {}, v.observed || '')] : [],
        h('dt', {}, 'Result'), h('dd', {}, tag(r.status)));
      const img = r.snapshot ? h('img', { src: base + r.snapshot, alt: `Snapshot of the screen taken during ${r.testId}`, loading: 'lazy', class: 'snap', onerror: (e) => e.target.replaceWith(none('Snapshot missing.')) }) : none('No snapshot.');
      return h('details', { class: 'cell ev' }, h('summary', {}, 'Evidence', h('span', { class: 'sr-only' }, ` for ${r.testId}`)), h('div', { class: 'ev-body' }, dl, img));
    };
    return {
      title: 'Release record',
      src: `${data.dir || ''}/release-record.json`.replace(/^\//, ''),
      body: [
        h('div', { class: 'rel-head' },
          h('p', { class: 'mono head' }, head),
          ids ? h('p', { class: 'mono head small' }, ids) : null,
          rec.request ? h('p', { class: 'request' }, h('span', { class: 'dim' }, 'Request: '), h('q', {}, rec.request)) : null),
        sec('Purpose',
          h('p', {}, 'Release to add the following requirements:'),
          story ? h('p', { class: 'rel-story' }, story.text) : none('The record has no story.'),
          h('ul', { class: 'rel-reqs' }, reqs.map((r) => h('li', {}, h('span', { class: 'mono idtag' }, r.requirementId), h('span', {}, r.statement || ''))))),
        sec(`Screen captures of output${rec.ranAt ? ` at ${fmtTime(rec.ranAt)}` : ''}`, screens.length ? h('div', { class: 'shots' }, screens.map(shot)) : none('No screens in the record.')),
        sec('Definition of done',
          h('ul', { class: 'rel-dod' }, (rec.dod || []).map((d) => h('li', {},
            h('span', {}, tag(d.status)),
            h('div', {}, h('p', { class: 'rel-dod-t' }, h('span', { class: 'mono' }, d.id), ` ${d.title || ''}`), h('p', { class: 'dim' }, d.evidence || '')))))),
        sec('Acceptance criteria',
          h('table', { class: 'tbl tbl-rel' }, h('thead', {}, h('tr', {}, ['Requirement', 'Criterion', 'Test', 'Result', 'Evidence'].map((c) => h('th', { scope: 'col' }, c)))),
            h('tbody', {}, rows.map((r) => h('tr', {},
              h('td', { class: 'mono' }, r.requirementId),
              h('td', {}, h('span', { class: 'mono idtag' }, r.criterionId || ''), ' ', r.criterion || '',
                rec.spec && rec.spec.variant && (variantFor(r.criterionId) || {}).id === rec.spec.variant ? [' ', changedMark()] : null),
              h('td', {}, testLink(r.testId, r.requirementId, r.criterionId)),
              h('td', {}, tag(r.status), r.variation ? h('span', { class: 'dim small' }, `variation ${r.variation.status}`) : null),
              h('td', {}, ev(r))))))),
        sec('Sign-off',
          revs.length ? h('ul', { class: 'rel-dod' }, revs.map((r) => h('li', {}, h('span', {}, tag('not yet')),
            h('div', {}, h('p', { class: 'rel-dod-t' }, h('span', { class: 'mono' }, r.id), ` ${r.rule}`), h('p', { class: 'dim' }, r.by))))) : null,
          h('p', { class: 'sign' }, `Reviewed by: ${rec.reviewedBy || 'not yet'}. ${rec.released ? 'Released.' : 'Not released.'}`)),
      ].filter(Boolean),
    };
  },

  screen() {
    if (!S.shown) return { title: 'Screen', src: 'flow/screen.js', body: [none('Not built yet.')] };
    const host = h('div', { class: 'phone-wrap' });
    return { title: 'Screen', src: '', body: [host], after: () => mountPhone(host) };
  },

  api() {
    const c = I().contract;
    if (!c) return { title: 'Platform API', src: 'platform/contract.json is missing', body: [] };
    return {
      title: 'Platform API',
      src: `${from('platform/contract.json')} · ${c.version} · ${c.owner}`,
      body: c.endpoints.map((e) => h('div', { class: 'ep' },
        h('p', { class: 'ep-h mono' }, h('span', { class: 'method' }, e.method), ` ${e.path}`),
        h('p', {}, e.summary),
        h('h3', {}, '200'),
        h('pre', { class: 'code' }, JSON.stringify(example(e), null, 2)),
        h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, ['Field', 'Type'].map((x) => h('th', { scope: 'col' }, x)))),
          h('tbody', {}, Object.entries((e.responses || {})['200'] || {}).map(([k, v]) => h('tr', {}, h('td', { class: 'mono' }, k), h('td', {}, String(v)))))),
        ...Object.entries(e.responses || {}).filter(([code]) => code !== '200').map(([code, body]) => [h('h3', {}, code), h('pre', { class: 'code' }, JSON.stringify(body, null, 2))]).flat())),
    };
  },

  service() {
    return {
      title: 'Readings service',
      src: `${from('platform/services/readings.js')} · fixed dummy data`,
      body: [I().readingsSrc ? h('pre', { class: 'code scroll', tabindex: '0', role: 'region', 'aria-label': 'platform/services/readings.js' }, I().readingsSrc) : none('Missing.')],
    };
  },
};

/** The 200 example: the dummy-data service's default answer, keys in the contract's order. */
function example(e) {
  const d = I().readingsDefault || {};
  const shape = (e.responses || {})['200'] || {};
  return Object.fromEntries(Object.keys(shape).map((k) => [k, k in d ? d[k] : shape[k]]));
}

/** The design system, drawn with its own stylesheets: colours and sizes read from tokens.css, components as they are. */
function designSystem() {
  const css = I().dsTokens || '';
  const tokens = [...css.matchAll(/--ds-([\w-]+):\s*([^;]+);/g)].map((m) => ({ name: m[1], value: m[2].trim() }));
  if (!tokens.length) return none('design-system/tokens.css is missing.');
  const of = (prefix) => tokens.filter((t) => t.name.startsWith(prefix));
  const group = (title, ...kids) => h('section', { class: 'spec-group' }, h('h3', { class: 'ds-subheading' }, title), kids);
  const sw = (t) => { const c = h('span', { class: 'spec-chip' }); c.style.backgroundColor = t.value; return h('li', { class: 'spec-sw' }, c, h('span', { class: 'ds-text ds-text--small ds-text--strong' }, t.name.replace(/^color-/, '')), h('span', { class: 'ds-text ds-text--small ds-text--muted' }, t.value)); };
  const bar = (t) => { const b = h('span', { class: 'spec-bar' }); b.style.width = t.value; return h('li', { class: 'spec-space' }, b, h('span', { class: 'ds-text ds-text--small ds-text--muted' }, `${t.name} · ${t.value}`)); };
  const size = (t) => { const p = h('p', { class: 'ds-text spec-type' }, 'Latest reading'); p.style.fontSize = t.value; return h('li', { class: 'spec-size' }, p, h('span', { class: 'ds-text ds-text--small ds-text--muted' }, `${t.name} · ${t.value}`)); };
  const alert = (mod, word) => h('div', { class: `ds-alert${mod ? ` ds-alert--${mod}` : ''}` }, h('p', { class: 'ds-text' }, word));
  return h('div', { class: 'ds-root spec' },
    group('Colour', h('ul', { class: 'spec-sws' }, of('color-').map(sw))),
    group('Type', h('ul', { class: 'spec-list' }, of('font-size-').reverse().map(size))),
    group('Space', h('ul', { class: 'spec-list' }, of('space-').map(bar))),
    group('Components',
      h('div', { class: 'spec-row' },
        h('button', { type: 'button', class: 'ds-button' }, 'Button'),
        h('button', { type: 'button', class: 'ds-button ds-button--secondary' }, 'Secondary'),
        h('button', { type: 'button', class: 'ds-button ds-button--urgent' }, 'Urgent'),
        h('button', { type: 'button', class: 'ds-button', 'aria-disabled': 'true' }, 'Disabled'),
        h('span', { class: 'ds-tag' }, 'Tag')),
      h('div', { class: 'spec-cols' },
        h('div', { class: 'ds-stack' },
          h('p', { class: 'ds-readback' }, '128/82 ', h('span', { class: 'ds-readback__unit' }, 'mmHg')),
          h('div', { class: 'ds-field' },
            h('label', { class: 'ds-field__label', for: 'spec-input' }, 'Field label'),
            h('span', { class: 'ds-field__hint', id: 'spec-hint' }, 'Hint text'),
            h('input', { class: 'ds-field__input', id: 'spec-input', type: 'text', 'aria-describedby': 'spec-hint' }))),
        h('div', { class: 'ds-stack ds-stack--tight' }, alert('', 'Alert'), alert('success', 'Alert, success'), alert('caution', 'Alert, caution'), alert('urgent', 'Alert, urgent')))));
}

function buildLog(evs) {
  const out = [];
  const t = (ms) => `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
  for (const e of evs) {
    const p = e.target || '';
    if (e.kind === 'run-start' && e.request) out.push([t(e.t), 'req', `Request: ${e.request}`]);
    else if (e.kind === 'read' && p) out.push([t(e.t), 'read', `Read ${p}`]);
    else if (e.kind === 'file-written') out.push([t(e.t), 'write', `Wrote ${p}`]);
    else if (e.kind === 'hook' && e.decision === 'block') out.push([t(e.t), 'block', `Blocked: ${p} (${e.rule || 'rule'})`]);
    else if (e.kind === 'hook' && e.decision === 'feedback') out.push([t(e.t), 'block', `Sent back: ${p} (${e.rule || 'rule'})`]);
    else if (e.kind === 'commit') out.push([t(e.t), 'commit', e.text || 'Commit']);
    else if (e.kind === 'gate' && e.status === 'running' && !e.final) out.push([t(e.t), 'gate', 'Done gate: running']);
    else if (e.kind === 'gate' && (e.status === 'pass' || e.status === 'fail') && !e.final) {
      const g = e.guard ? `, guard ${e.guard.status}${e.guard.mode === 'stub' ? ' (stub)' : ''}` : '';
      out.push([t(e.t), e.status === 'fail' ? 'block' : 'gate', `Done gate: ${e.status}${typeof e.passed === 'number' ? `, ${e.passed} of ${e.total}` : ''}${g}${e.failedIds && e.failedIds.length ? `, ${e.failedIds.join(' ')}` : ''}`]);
    } else if (e.kind === 'sent-back') out.push([t(e.t), 'block', 'Sent back to the agent']);
    else if (e.kind === 'finished') out.push([t(e.t), 'gate', `Run ended: ${e.status || ''}`]);
  }
  return out;
}

// ---------------------------------------------------------------- the phone

async function runCopyLoadable(dir) {
  try {
    const r = await Promise.all(['platform/mock-server.js', 'design-system/tokens.css'].map((p) => fetch(`${dir}/${p}`, { method: 'HEAD' })));
    return r.every((x) => x.ok);
  } catch { return false; }
}

async function mountPhone(host) {
  const dir0 = S.shown && S.shown.data && S.shown.data.dir;
  S.runCopyOk = dir0 ? await runCopyLoadable(dir0) : false;
  if (phone) phone.closed = true;
  const me = { closed: false };
  phone = me;
  const note = h('p', { class: 'note', role: 'status' });
  const dir = S.shown && S.shown.data && S.shown.data.dir;
  // A run's own copy of flow/ can load only if the run folder also has what its relative links need.
  const runCopy = dir && !/dev-stubs/.test(dir) && S.runCopyOk ? `${dir}/flow/index.html` : null;
  const src = $('detail-src');
  const frame = h('div', { class: 'phone' });
  const btn = (label, fail) => h('button', { type: 'button', class: 'btn btn--small', 'aria-pressed': String(!fail), 'data-fail': String(fail), onclick: async () => {
    const app = me.app; if (!app) return;
    track('demo-service', { state: fail ? 'down' : 'up' });
    host.querySelectorAll('[data-fail]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.fail === String(fail))));
    const before = document.activeElement;
    try { await app.remount({ fail }); } catch (e) { note.textContent = e.message; }
    if (before && before.isConnected && document.activeElement !== before) before.focus({ preventScroll: true });
  } }, label);
  const ctl = h('div', { class: 'svc', role: 'group', 'aria-label': 'Readings service' }, btn('Service up', false), btn('Service down', true));
  host.replaceChildren(frame, h('div', {}, ctl, note));

  const tryLoad = (url, fallback) => {
    src.textContent = url;
    const iframe = h('iframe', { title: 'The built screen at phone width', src: url });
    frame.replaceChildren(iframe);
    const keep = $('detail-h');
    iframe.addEventListener('load', async () => {
      const t0 = Date.now();
      let app = null;
      while (!me.closed && Date.now() - t0 < 6000) {
        try { app = iframe.contentWindow.flowApp; } catch { app = null; }
        if (app && (app.ready || app.mountError)) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      if (me.closed) return;
      if ((!app || app.mountError || !app.ready) && fallback) { tryLoad(fallback, null); return; }
      me.app = app || null;
      if (app && app.mountError) note.textContent = `Not built: ${app.mountError}`;
      if (document.activeElement === iframe && keep) keep.focus({ preventScroll: true });
      try {
        iframe.contentDocument.addEventListener('click', (ev) => {
          const a = ev.target.closest && ev.target.closest('a[href^="tel:"]');
          if (a) { ev.preventDefault(); note.textContent = 'Phone links are off here.'; }
        }, true);
      } catch { /* other origin */ }
    }, { once: true });
  };
  tryLoad(runCopy || FLOW, runCopy ? FLOW : null);
}

// ---------------------------------------------------------------- open, close, refresh

export function openPanel(id, { focus = true } = {}) {
  if (!PANELS[id]) return;
  if (id !== 'requirements') targetCriterion = null;
  if (phone && id !== 'screen') { phone.closed = true; phone = null; }
  const p = PANELS[id]();
  current = id;
  $('detail-h').textContent = p.title;
  $('detail-src').textContent = p.src || '';
  $('detail-body').replaceChildren(...p.body);
  $('detail').hidden = false;
  $('detail').dataset.panel = id;
  document.querySelectorAll('[data-open]').forEach((b) => b.setAttribute('aria-expanded', String(b.dataset.open === id)));
  document.querySelectorAll('.box').forEach((b) => b.classList.toggle('is-selected', b.dataset.box === id));
  if (p.after) p.after();
  if (focus) {
    $('detail-h').focus({ preventScroll: true });
    const still = document.body.classList.contains('reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches;
    $('detail').scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
  }
}

export function closePanel(returnFocus) {
  const id = current;
  if (phone) { phone.closed = true; phone = null; }
  current = null;
  $('detail').hidden = true;
  document.querySelectorAll('[data-open]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
  document.querySelectorAll('.box.is-selected').forEach((b) => b.classList.remove('is-selected'));
  if (returnFocus && id) { const b = document.querySelector(`[data-open="${id}"]`); if (b) b.focus(); }
}

/** Redraw the open panel with the latest data, keeping focus and open disclosures where they were. */
export function refreshPanel(only) {
  if (!current || current === 'screen') return;
  if (only && !only.includes(current)) return;
  const active = document.activeElement && document.activeElement.id;
  const open = [...$('detail-body').querySelectorAll('details[open] > summary')].map((s) => s.textContent);
  const scroll = $('detail-body').querySelector('.log');
  const p = PANELS[current]();
  $('detail-h').textContent = p.title;
  $('detail-src').textContent = p.src || '';
  $('detail-body').replaceChildren(...p.body);
  $('detail-body').querySelectorAll('details > summary').forEach((s) => { if (open.includes(s.textContent)) s.parentElement.open = true; });
  if (active && document.getElementById(active) && $('detail').contains(document.getElementById(active))) document.getElementById(active).focus({ preventScroll: true });
  const log = $('detail-body').querySelector('.log');
  if (log && scroll !== null) log.scrollTop = log.scrollHeight;
}

export { criteria };
