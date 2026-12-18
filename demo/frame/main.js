// The page: one row of five boxes, the output below, one detail panel. A run replays on the boxes.
import { h } from './util.js';
import { loadInputs, loadRun, pickRun, specFor, dodRows, criteria, shownInputs, RUNS, STUBS, params } from './data.js';
import { runSource, liveSource, liveUrlAllowed, normaliseAll } from './run-source.js';
import { openPanel, closePanel, currentPanel, refreshPanel, initPanels } from './panels.js';
import { load, track } from './util.js';

const $ = (id) => document.getElementById(id);

export const BOXES = [
  { id: 'requirements', title: 'Requirements' },
  { id: 'standards', title: 'Standards' },
  { id: 'build', title: 'Agent build' },
  { id: 'tests', title: 'Tests' },
  { id: 'release', title: 'Release record' },
];
// The output is the product of the process, not a step in it. Under it, as in a network diagram, the resources
// it consumes: the screen calls the API, the API calls the service.
export const OUT = [{ id: 'screen', title: 'Screen' }];
export const RES = [
  { id: 'api', title: 'Platform API' },
  { id: 'service', title: 'Readings service' },
];

// ---------------------------------------------------------------- state

export const S = {
  inputs: null,
  shown: null,        // { entry, data: { dir, results, record, guard, screenSrc }, events, truth }
  prog: null,         // reducer state over the events played so far
  played: [],         // events played so far
  playing: false,
  userPicked: false,
  source: null,
  variant: null,      // the spec variant chosen on its criterion (spec/variants/), null for the spec as written
};
window.__frame = S;

function fresh() {
  return { specRead: false, stdFiles: new Set(), dodRead: false, sentBack: 0, files: new Set(), screenBuilt: false,
    gate: null, gates: 0, final: new Map(), finished: false, active: null, revise: false, request: null, flash: null };
}

const isStd = (p) => /^(design-system|standards)\//.test(p) || /^(AGENTS|CLAUDE)\.md$/.test(p);

/** Fold one event into the progress state. Returns the box to light, if any. */
function reduce(st, ev) {
  st.flash = null;
  switch (ev.kind) {
    case 'run-start': if (ev.request) st.request = ev.request; return 'requirements';
    case 'read': {
      const p = String(ev.target || '');
      if (/^spec\//.test(p)) { st.specRead = true; return 'requirements'; }
      if (isStd(p) || /^platform\//.test(p)) {
        if (!/^platform\//.test(p)) st.stdFiles.add(p);
        if (/definition-of-done/.test(p)) st.dodRead = true;
        return 'standards';
      }
      return null;
    }
    case 'hook':
      if (ev.decision === 'allow') return st.active && st.active !== 'requirements' && st.active !== 'standards' ? null : 'build';
      st.sentBack++;
      st.flash = 'build';
      return 'build';
    case 'file-written': {
      const p = String(ev.target || '');
      if (/^flow\//.test(p)) { st.files.add(p); if (/^flow\/screen\.js$/.test(p)) st.screenBuilt = true; }
      return 'build';
    }
    case 'commit': return 'build';
    case 'gate':
      if (ev.status === 'running') { st.gate = { status: 'running' }; st.gates++; return 'tests'; }
      if (ev.status === 'guard') { st.gate = { ...(st.gate || {}), guard: ev.guard }; return 'tests'; }
      st.gate = { status: ev.status, failedIds: ev.failedIds || [], passedIds: ev.passedIds || [], guard: ev.guard || null, final: !!ev.final, passed: ev.passed, total: ev.total };
      if (ev.status === 'fail') { st.revise = true; st.flash = 'tests'; }
      return 'tests';
    case 'test-result': if (ev.testId) st.final.set(ev.testId, ev.status); return 'tests';
    case 'sent-back': st.revise = true; st.sentBack++; return 'build'; // the done gate sent the agent back
    case 'finished': st.finished = true; return 'release';
    default: return null;
  }
}

// ---------------------------------------------------------------- box status lines

function nReqs() { return ((shownInputs(S).spec || {}).requirements || []).length; }
function nCriteria() { return criteria(shownInputs(S).spec).length; }
function nDod() { return dodRows(shownInputs(S).dod).length; }

function testsLine(st, data) {
  const reqT = nCriteria();
  const dodT = nDod();
  const results = data && data.results && Array.isArray(data.results.results) ? data.results.results : null;
  // After the run (or when a run is shown at rest) the files say exactly what passed.
  if ((st.finished || !S.playing) && results) {
    const req = results.filter((r) => r.kind === 'requirement');
    const dod = results.filter((r) => r.kind === 'dod');
    const g = data.guard;
    // DOD-AC is derived: it passes when every requirement test passes.
    const acPass = req.length > 0 && req.every((r) => r.status === 'pass');
    const dodPass = dod.filter((r) => r.status === 'pass').length + (acPass ? 1 : 0) + (g && g.status === 'within' && g.mode !== 'stub' ? 1 : 0); // a stub verdict is not a pass
    return `${req.filter((r) => r.status === 'pass').length}/${req.length || reqT}${g && g.status === 'outside' ? ', guard flagged' : `, DoD ${dodPass}/${dodT}`}`;
  }
  if (st.final.size) {
    const pass = [...st.final.entries()].filter(([id, s]) => /^T-/.test(id) && s === 'pass').length;
    return `${pass}/${reqT}`;
  }
  if (!st.gate) return '';
  if (st.gate.status === 'running') return 'Running';
  // Only what the gate reports as run and passed counts; a check it does not name did not run.
  const passed = st.gate.passedIds || [];
  const reqPass = passed.filter((id) => /^T-/.test(id)).length;
  const g = st.gate.guard;
  const guardOut = g && g.status === 'outside';
  // DOD-IU counts only for a model's "within": a stub verdict, or a guard that did not run, is not a pass.
  const guardPass = g && g.status === 'within' && g.mode !== 'stub';
  const others = dodRows(shownInputs(S).dod).map((r) => r.id).filter((id) => id !== 'DOD-AC' && id !== 'DOD-IU');
  const dodPass = others.filter((id) => passed.includes(id)).length + (reqT && reqPass >= reqT ? 1 : 0) + (guardPass ? 1 : 0);
  return `${reqPass}/${reqT}${guardOut ? ', guard flagged' : `, DoD ${dodPass}/${dodT}`}`;
}

function statusOf(id, st, data) {
  switch (id) {
    case 'requirements': return st.specRead ? `${nReqs()} read` : '';
    // The definition of done is the same for every build: the box never changes.
    case 'standards': return nDod() ? `${nDod()} checks` : '';
    // Writes the hooks refused or returned happen inside the build, so they are counted here.
    case 'build': {
      const files = st.files.size ? `${st.files.size} file${st.files.size === 1 ? '' : 's'}` : '';
      return st.sentBack ? `${files ? `${files}, ` : ''}${st.sentBack} sent back` : files;
    }
    case 'tests': return testsLine(st, data);
    case 'release': return st.finished || !S.playing ? (data && data.record ? 'Written, unsigned' : st.finished ? 'No record' : '') : '';
    case 'screen': return st.screenBuilt || (!S.playing && data && data.screenSrc) ? 'Built' : '';
    case 'service': return 'Fixed dummy data';
    default: return '';
  }
}

function drawStatuses() {
  const st = S.prog || fresh();
  const data = S.shown && S.shown.data;
  const none = !S.shown;
  for (const b of [...BOXES, ...OUT, ...RES]) {
    const el = document.querySelector(`[data-status="${b.id}"]`);
    if (!el) continue;
    let t = statusOf(b.id, st, data);
    if (none && ['tests', 'release'].includes(b.id)) t = 'Not run';
    el.textContent = t;
  }
}

// ---------------------------------------------------------------- the row and the arrows

function boxEl(b) {
  return h('li', { class: 'box', 'data-box': b.id },
    h('button', { type: 'button', class: 'box-btn', 'data-open': b.id, 'aria-expanded': 'false', 'aria-controls': 'detail' },
      h('span', { class: 'box-t' }, b.title),
      h('span', { class: 'box-s', 'data-status': b.id })));
}

function renderBoxes() {
  $('row').replaceChildren(...BOXES.map(boxEl));
  $('out-row').replaceChildren(...OUT.map(boxEl));
  $('res-row').replaceChildren(...RES.map(boxEl));
}

function rel(el) {
  const a = el.getBoundingClientRect(); const c = $('chart').getBoundingClientRect();
  return { x: a.left - c.left, y: a.top - c.top, r: a.right - c.left, b: a.bottom - c.top, cx: a.left - c.left + a.width / 2, cy: a.top - c.top + a.height / 2 };
}

export function drawArrows() {
  const svg = $('arrows');
  const chart = $('chart');
  const keep = new Map([...svg.querySelectorAll('[data-arrow]')].map((p) => [p.dataset.arrow, p.getAttribute('class')]));
  svg.setAttribute('viewBox', `0 0 ${chart.clientWidth} ${chart.clientHeight}`);
  svg.innerHTML = '<defs><marker id="hd" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#727a90"/></marker>'
    + '<marker id="hd-a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#b45309"/></marker>'
    + '<marker id="hd-r" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#c0262d"/></marker></defs>';
  const boxes = BOXES.map((b) => document.querySelector(`[data-box="${b.id}"]`));
  if (boxes.some((x) => !x)) return;
  const R = boxes.map(rel);
  const stacked = R[1].y > R[0].b; // narrow screens stack the row
  const add = (id, d, cls) => {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    p.dataset.arrow = id;
    const c = keep.get(id) || cls;
    p.setAttribute('class', c);
    p.setAttribute('marker-end', markerFor(c));
    svg.append(p);
  };
  // One height for every arrow in the row: the row's own middle, so a lifted (active) box cannot tilt them.
  const rowY = rel($('row')).cy;
  for (let i = 1; i < R.length; i++) {
    const a = R[i - 1]; const b = R[i];
    add(`into-${BOXES[i].id}`, stacked ? `M${a.cx},${a.b + 3} L${b.cx},${b.y - 4}` : `M${a.r + 3},${rowY} L${b.x - 4},${rowY}`, 'arrow');
  }
  // No arrow from the process to the output. The resources feed upward: the service feeds the API, the API feeds the screen.
  const chain = [...OUT, ...RES];
  const O = chain.map((b) => document.querySelector(`[data-box="${b.id}"]`)).filter(Boolean).map(rel);
  // Stacked, the group headings span the centre line, so the upward arrows run near the boxes' right edge instead.
  const ux = (o) => (stacked ? o.r - 32 : o.cx);
  for (let i = 1; i < O.length; i++) add(`uses-${chain[i].id}`, `M${ux(O[i])},${O[i].y - 3} L${ux(O[i - 1])},${O[i - 1].b + 4}`, 'arrow');
  const lbl = $('revise-label');
  if (!stacked) {
    const bu = R[2]; const te = R[3]; const top = bu.y - 22;
    add('revise', `M${te.cx},${te.y - 3} L${te.cx},${top} L${bu.cx},${top} L${bu.cx},${bu.y - 4}`, 'arrow arrow--revise');
    lbl.style.left = `${(bu.cx + te.cx) / 2}px`; lbl.style.top = `${top}px`; lbl.hidden = false;
  } else lbl.hidden = true;
}

// Arrowheads follow the stroke: red on the revise loop once used, amber on the active arrow, slate otherwise.
function markerFor(cls) {
  if (/arrow--revise/.test(cls) && /is-(active|used)/.test(cls)) return 'url(#hd-r)';
  return /is-active/.test(cls) ? 'url(#hd-a)' : 'url(#hd)';
}

function setArrows(active, revise) {
  document.querySelectorAll('#arrows [data-arrow]').forEach((p) => {
    const id = p.dataset.arrow;
    const base = id === 'revise' ? 'arrow arrow--revise' : 'arrow';
    let cls = base;
    if (id === 'revise' && revise) cls += active === 'build' && revise === 'now' ? ' is-active' : ' is-used';
    else if (active && id === `into-${active}` && !(active === 'build' && revise)) cls += ' is-active';
    p.setAttribute('class', cls);
    p.setAttribute('marker-end', markerFor(cls));
  });
  $('revise-label').classList.toggle('is-active', !!revise);
}

function light(active) {
  document.querySelectorAll('.box').forEach((b) => b.classList.toggle('is-active', b.dataset.box === active));
  $('chart').classList.toggle('is-running', S.playing);
}

function flash(id) {
  const b = document.querySelector(`[data-box="${id}"]`);
  if (!b) return;
  b.classList.remove('is-flash'); void b.offsetWidth; b.classList.add('is-flash');
}

// ---------------------------------------------------------------- showing a run

async function showRun(entry) {
  const dir = `${RUNS}/${entry.id}`;
  const data = await loadRun(dir, S.inputs);
  const f = await load(`${dir}/events.jsonl`, 'text');
  const raw = f.ok ? f.data.split('\n').filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : [];
  const events = normaliseAll(raw);
  S.shown = { entry, data, events, truth: truthFor(entry, data, modelOf(data, raw)) };
  return S.shown;
}

/** The run's guard was a stub: its verdict says so, or the run was set up with one (it may not have run at all). */
function guardStub(data) {
  const g = data && data.guard;
  return !!((g && g.mode === 'stub') || (data && data.summary && data.summary.guard && data.summary.guard.stub));
}

/** The model a live run's Claude Code session reported: from its summary, else from the session event in its log. */
function modelOf(data, raw) {
  const m = data && data.summary && data.summary.model;
  if (m && m !== 'CLI default') return String(m);
  const ev = raw.find((e) => e && e.type === 'session' && e.model);
  return ev ? String(ev.model) : null;
}

function truthFor(entry, data, model) {
  if (STUBS) return 'Stub';
  const live = entry && entry.mode === 'live';
  const parts = [live ? `Replay of a recorded run${model ? `, ${model}` : ''}` : 'Dry run: scripted, no model'];
  if (guardStub(data)) parts.push('guard stub');
  return parts.join(', ');
}

/** The status line: as short as it can be and still say what the boxes show. */
function restLine(shown) {
  if (STUBS) return 'Stub';
  const kind = shown.entry && shown.entry.mode === 'live' ? 'Recorded run' : 'Dry run';
  return guardStub(shown.data) ? `${kind}, guard stub` : kind;
}

/** 1.2 s under a minute; 6 min 12 s above. */
function fmtDur(ms) {
  if (!(ms >= 0)) return '';
  if (ms < 59950) return `${(ms / 1000).toFixed(1)} s`;
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)} min ${s % 60} s`;
}

/** How long the recorded run really took, from its summary or its index entry. */
function realMs(shown) {
  const sum = shown && shown.data && shown.data.summary;
  if (sum && typeof sum.durationMs === 'number') return sum.durationMs;
  const e = shown && shown.entry;
  const ms = e ? Date.parse(e.finishedAt) - Date.parse(e.startedAt) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

/** "Dry run, guard stub · took 10.5 s", and "· replay 40 s" or "· replayed in 40 s" once a replay has started. */
function timeLine(shown, replay) {
  const took = realMs(shown);
  const parts = [restLine(shown)];
  if (took !== null) parts.push(`took ${fmtDur(took)}`);
  if (replay && S.source && S.source.playMs) parts.push(replay === 'done' && S.skipped ? 'replay skipped' : `${replay === 'done' ? 'replayed in' : 'replay'} ${Math.round(S.source.playMs / 1000)} s`);
  return parts.join(' · ');
}

const OUTCOME = { fail: 'failed', pass: 'passed', 'pass-stub-guard': 'tests passed', 'intended-use-not-checked': 'tests passed, intended use not checked' };

function runButton() { $('run-play').disabled = S.playing || !pickRun(S.inputs.runs, S.variant); }

/** The drop-down on a criterion: the spec as written, or a variant. Clears the page, as Reset does. */
function setVariant(id) {
  S.variant = id || null;
  S.inputs.spec = specFor(S.inputs, S.variant);
  reset();
}

function atRest() {
  S.prog = fresh();
  for (const ev of (S.shown && S.shown.events) || []) reduce(S.prog, ev);
  S.played = (S.shown && S.shown.events) || [];
  S.playing = false;
  light(null);
  setArrows(null, S.prog.revise ? 'used' : null);
  drawStatuses();
}

// One short line; it changes only when the active box changes, so polite announcements stay few.
function status(text) { $('run-status').textContent = text; }

let turns = 0;

async function play() {
  if (S.playing) return;
  const entry = pickRun(S.inputs.runs, S.variant);
  if (!entry) return;
  track('demo-run', { variant: S.variant || 'as-written' });
  S.playing = true; // clear the boxes at once, before the run's files arrive
  S.prog = fresh();
  drawStatuses();
  $('run-play').disabled = true;
  const turn = ++turns;
  await showRun(entry);
  const src = runSource(`${RUNS}/${entry.id}`, entry.id);
  await src.prepare(40000);
  if (turn !== turns) return; // Reset was pressed while the files loaded
  startSource(src, S.shown.truth);
}

function startSource(src, truth) {
  S.source = src;
  S.skipped = false;
  S.playing = false; // set again below; lets a live source start from rest
  S.playing = true;
  S.userPicked = false;
  S.prog = fresh();
  S.played = [];
  $('run-skip').hidden = !src.skip || src.kind === 'live';
  $('run-play').disabled = true;
  document.querySelectorAll('.box').forEach((b) => b.classList.remove('is-done', 'is-flash'));
  const line = src.kind === 'live' ? truth : timeLine(S.shown, 'playing');
  status(`${line}. Playing.`, true);
  light('requirements');
  drawStatuses();
  closePanel(false);
  let last = null;
  src.play({
    onEvent: (ev) => {
      S.played.push(ev);
      const box = reduce(S.prog, ev);
      const active = box || S.prog.active;
      S.prog.active = active;
      light(active);
      setArrows(active, S.prog.revise ? (active === 'build' ? 'now' : 'used') : null);
      if (S.prog.flash) flash(S.prog.flash);
      drawStatuses();
      if (active !== last) {
        last = active;
        const t = document.querySelector(`[data-box="${active}"] .box-t`);
        if (t) status(`${line}. ${t.textContent}.`);
        if (!S.userPicked) openPanel(active, { focus: false });
        else refreshPanel();
      } else if (currentPanel()) refreshPanel(['build', 'tests']);
    },
    onEnd: () => finish(src.kind === 'live' ? truth : null),
    onError: (m) => status(m, true),
  });
}

function finish(liveTruth) {
  if (!S.playing) return;
  S.playing = false;
  S.prog.finished = true;
  light(null);
  document.querySelector('[data-box="release"]').classList.add('is-done');
  setArrows(null, S.prog.revise ? 'used' : null);
  drawStatuses();
  $('run-skip').hidden = true;
  runButton();
  const outcome = S.shown && S.shown.entry && OUTCOME[S.shown.entry.outcome];
  status(`${liveTruth || timeLine(S.shown, 'done')}. Finished${outcome ? `: ${outcome}` : ''}. Not reviewed.`, true);
  track('demo-finished', { variant: S.variant || 'as-written', watched: S.skipped ? 'skipped' : 'to-the-end' });
  openPanel('release', { focus: false });
}

/** Clear everything a run generated: back to the page before any run. */
function reset() {
  turns++;
  if (S.source) { S.source.stop(); S.source = null; }
  S.playing = false;
  S.userPicked = false;
  S.shown = null;
  S.prog = fresh();
  S.played = [];
  closePanel(false);
  light(null);
  setArrows(null, null);
  document.querySelectorAll('.box').forEach((b) => b.classList.remove('is-done', 'is-flash'));
  drawStatuses();
  $('run-skip').hidden = true;
  runButton();
  status('Cleared. Nothing has run.');
}

// ---------------------------------------------------------------- start

async function main() {
  if (STUBS) $('stub-banner').append(h('p', { class: 'stub-banner' }, 'Stub data. Not a run.'));
  S.inputs = await loadInputs();
  if (S.inputs.spec && S.inputs.spec.story) $('story').textContent = S.inputs.spec.story.text;
  renderBoxes();
  S.onVariant = setVariant;
  initPanels(S);
  drawArrows();
  new ResizeObserver(() => drawArrows()).observe($('chart'));

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-open]');
    if (!b) return;
    if (S.playing) S.userPicked = true;
    const id = b.dataset.open;
    if (currentPanel() !== id) track('demo-open', { box: id });
    if (currentPanel() === id) closePanel(true); else openPanel(id, { focus: true });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && currentPanel() && $('detail').contains(document.activeElement)) closePanel(true);
  });
  $('detail-close').addEventListener('click', () => closePanel(true));
  $('run-play').addEventListener('click', () => play());
  $('run-skip').addEventListener('click', () => { track('demo-skip'); if (S.source) { S.skipped = true; S.source.skip(); } });
  $('run-reset').addEventListener('click', () => { track('demo-reset'); reset(); });

  const clean = pickRun(S.inputs.runs, S.variant);
  runButton();

  if (clean) {
    await showRun(clean);
    atRest();
    status(timeLine(S.shown), true);
  } else {
    // No run: the pipeline's latest local results, if there are any.
    const data = await loadRun('evidence/latest', S.inputs, { ownInputs: false });
    if (data.results || data.record) {
      S.shown = { entry: null, data, events: [], truth: 'Local test run' };
      S.prog = fresh();
      drawStatuses();
      status('No run yet. Showing local results.', true);
    } else {
      S.shown = null;
      drawStatuses();
      status('No run yet.', true);
    }
  }

  const liveParam = params.get('live');
  if (liveParam) {
    if (!liveUrlAllowed(liveParam)) status('Live address refused.', true);
    else {
      const src = liveSource(liveParam);
      S.shown = { entry: { id: 'live', mode: 'live' }, data: { dir: null }, events: [], truth: 'Live' };
      startSource(src, 'Live');
    }
  }
}

main();
