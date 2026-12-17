// Run sources. One interface, three kinds of source, all producing the same normalised events.
//
//   replay   a recorded run: <runs>/<id>/events.jsonl (live or dry-run mode, from evidence/runs/index.json)
//   live     a growing events file on the owner's own machine, polled. URL from ?live=<url>
//   stub     frame/dev-stubs/runs/, written by the frame agent to build against, used only with ?stubs=1.
//
// The normalised event, the only shape the chart reads:
//   {
//     t,               ms since the run started (number)
//     stage,           'spec' | 'standards' | 'build' | 'tests' | 'review' | 'release' | null
//     kind,            'run-start' | 'stage-start' | 'stage-end' | 'read' | 'file-written' | 'hook' | 'commit'
//                      | 'test-result' | 'gate' | 'sent-back' | 'finished' | 'note'
//     tool,            the agent's tool, when there was one (Write, Edit, Bash, Read)
//     target,          a repository path or a short command
//     decision,        for 'hook': 'allow' | 'block' | 'feedback'
//     rule,            the rule a hook enforced, as the hook names it ("AGENTS.md rule 1", "design-system rule 3")
//     requirementIds,  [] or the requirements this event concerns (from Refs trailers or test ids)
//     status,          'pass' | 'fail' | null (test results and the gate)
//     text,            one plain sentence for the "latest event" line, if the source gave one
//   }
//
// A source: { id, kind, label, truth, available, async prepare(), play({ onEvent, onEnd, onError }), stop(),
//             setSpeed(name), skip() }.  label is the short visible name; truth is the line that says what it is.

const STAGES = ['spec', 'standards', 'build', 'tests', 'release'];
const KINDS = new Set(['run-start', 'stage-start', 'stage-end', 'read', 'file-written', 'hook', 'commit', 'test-result', 'gate', 'sent-back', 'finished', 'note']);
// Requirement ids look like BP-R01: letters, then -R and digits. The chart keeps only ids the spec has.
const REQ_RE = /[A-Z][A-Z0-9]*-R\d+/g;

export const TRUTH = {
  replay: 'Replay of a recorded run',
  'dry-run': 'Dry run: scripted, no model',
  live: 'Live',
  stub: 'Stub: sample events, not a run',
};

// ---------------------------------------------------------------- normalising

function reqIds(...vals) {
  const out = new Set();
  for (const v of vals) {
    if (!v) continue;
    if (Array.isArray(v)) v.forEach((x) => String(x).match(REQ_RE)?.forEach((m) => out.add(m)));
    else String(v).match(REQ_RE)?.forEach((m) => out.add(m));
  }
  return [...out];
}

function toMs(ts) {
  if (typeof ts === 'number') return ts > 1e12 ? ts : ts * 1000;
  const n = Date.parse(ts);
  return Number.isNaN(n) ? null : n;
}

const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

function stageForPath(p) {
  const s = String(p || '');
  if (/^spec\//.test(s)) return 'spec';
  if (/^(design-system|standards)\//.test(s) || /^(AGENTS|CLAUDE)\.md$/.test(s)) return 'standards';
  if (/^flow\//.test(s)) return 'build';
  if (/^tests\//.test(s)) return 'tests';
  return null;
}

/**
 * One raw line to zero or more normalised events. Accepts:
 *  - lines already in the normalised shape ({ kind, t } or { kind, ts })
 *  - framework lines with { type } in place of { kind } (see framework/events.md when it exists)
 *  - raw hook log lines ({ ts, hook, event, tool, target, decision, rule, message }) from hooks/lib.mjs
 * Unknown lines become { kind: 'note' } so nothing is silently dropped.
 */
export function normalise(raw, t0) {
  if (!raw || typeof raw !== 'object') return [];
  if (!raw.kind && typeof raw.type === 'string' && FRAMEWORK[raw.type]) return fromFramework(raw, t0);
  const at = toMs(raw.ts ?? raw.at ?? raw.time ?? null);
  const t = typeof raw.t === 'number' ? raw.t : at !== null && t0 !== null ? at - t0 : 0;
  const base = {
    t,
    stage: STAGES.includes(raw.stage) ? raw.stage : null,
    kind: null,
    tool: raw.tool ?? raw.tool_name ?? null,
    target: raw.target ?? raw.path ?? raw.file ?? raw.command ?? null,
    decision: raw.decision ?? null,
    rule: raw.rule ?? null,
    requirementIds: reqIds(raw.requirementIds, raw.refs, raw.requirementId),
    status: raw.status ?? raw.result ?? null,
    text: raw.text ?? raw.message ?? null,
    hash: raw.hash ?? raw.commit ?? null,
  };
  if (typeof base.target === 'string' && base.target.length > 160) base.target = base.target.slice(0, 160);
  let kind = raw.kind ?? raw.type ?? null;
  // Raw hook log line.
  if (!kind && raw.hook && raw.decision) kind = 'hook';
  if (kind === 'stage') kind = raw.phase === 'end' ? 'stage-end' : 'stage-start';
  if (kind === 'hook' || kind === 'hook-decision') {
    const d = String(base.decision || '').toLowerCase();
    base.decision = d === 'deny' || d === 'block' || d === 'refuse' ? 'block' : d === 'feedback' || d === 'warn' || d === 'ask' ? 'feedback' : 'allow';
    base.hook = raw.hook ?? null;
    if (!base.stage) base.stage = 'build';
    const out = [{ ...base, kind: 'hook' }];
    // A write the path guard let through on PostToolUse means a file was written.
    if (base.decision === 'allow' && WRITE_TOOLS.has(base.tool) && /post/i.test(raw.event || '')) {
      out.push({ ...base, kind: 'file-written', decision: null, rule: null, text: null });
    }
    return out;
  }
  if (kind === 'write' || kind === 'file') kind = 'file-written';
  if (kind === 'test' || kind === 'result') kind = 'test-result';
  if (kind === 'done-gate' || kind === 'stop-gate') kind = 'gate';
  if (kind === 'revise' || kind === 'send-back') kind = 'sent-back';
  if (kind === 'end' || kind === 'done') kind = 'finished';
  if (kind === 'start') kind = 'run-start';
  if (!KINDS.has(kind)) return [{ ...base, kind: 'note', text: base.text || (kind ? `Event: ${kind}` : null) }];
  if (kind === 'test-result') {
    base.requirementIds = reqIds(base.requirementIds, raw.id, raw.testId);
    base.testId = raw.testId ?? raw.id ?? null;
    if (!base.stage) base.stage = 'tests';
  }
  if (kind === 'gate' && !base.stage) base.stage = 'tests';
  if (kind === 'sent-back' && !base.stage) base.stage = 'build';
  if (kind === 'read' && !base.stage) base.stage = stageForPath(base.target);
  if (kind === 'file-written' && !base.stage) base.stage = 'build';
  if (kind === 'commit') base.requirementIds = reqIds(base.requirementIds, raw.subject, raw.message, raw.trailers);
  return [{ ...base, kind }];
}


// ---------------------------------------------------------------- the framework's run log (evidence/runs/<id>/events.jsonl)
//
// Read from evidence/runs/dry-run/events.jsonl as written on 17 Dec 2026 (framework/events.md was not written yet).
// Each line has { seq, ts, t, type, ... }. The mapping:
//   run_start                    -> run-start
//   hook session-start           -> one 'read' per input it fingerprints (data.inputs): the agent's inputs are fixed
//   tool_call Read               -> read
//   tool_call Bash "git commit"  -> commit (Refs from the command, when they fit in the summary)
//   tool_result "File written"   -> file-written   (and "File edited")
//   hook path-guard/command-guard block, build-check feedback -> hook (block | feedback), with its rule
//   hook done-gate               -> gate pass | fail, failing requirement ids from data.failedIds
//   stop_attempt                 -> gate running (the done gate starts the suite)
//   stop_blocked                 -> sent-back (the revise loop)
//   tests_start / test / tests_end -> gate running / test-result / gate pass | fail (the runner's final suite)
//   assistant_text               -> note (shown as the latest line)
//   run_end                      -> finished
//   everything else (session, hook allow, hook_feedback, tool_result errors, stop_allowed) -> dropped or counted
const FRAMEWORK = { guard: 1, intended_use: 1, hook_runtime: 1, runner_error: 1, agent_end: 1, run_start: 1, session: 1, hook: 1, tool_call: 1, tool_result: 1, hook_feedback: 1, assistant_text: 1, stop_attempt: 1, stop_blocked: 1, stop_allowed: 1, tests_start: 1, test: 1, tests_end: 1, run_end: 1 };

/** A path as the repository sees it: a live run may name files by their absolute path in the worktree. */
function repoPath(p) {
  const s = String(p || '');
  const m = /(?:^|\/)((?:spec|platform|design-system|standards|flow|tests|tools|hooks|evidence|framework)\/.*|AGENTS\.md|CLAUDE\.md|OWNERS\.md)$/.exec(s);
  return m ? m[1] : s;
}

function inputStage(p) {
  if (/^(spec|platform)\//.test(p)) return 'spec';
  if (/^(design-system|standards)\//.test(p) || /^AGENTS\.md$/.test(p)) return 'standards';
  return null;
}

function fromFramework(raw, t0) {
  const at = toMs(raw.ts);
  const t = typeof raw.t === 'number' ? raw.t : at !== null && t0 !== null ? at - t0 : 0;
  const ev = (kind, extra = {}) => ({ t, stage: null, kind, tool: raw.tool ?? null, target: raw.target ?? null, decision: null, rule: null, requirementIds: [], status: null, text: null, hash: null, ...extra });
  const firstLine = (x) => String(x || '').replace(/^"|"$/g, '').split('\n')[0];
  switch (raw.type) {
    case 'run_start': return [ev('run-start', { text: raw.note || null, mode: raw.mode || null, request: raw.request ?? null })];
    case 'guard':
    case 'intended_use': return [ev('gate', { stage: 'tests', status: raw.status === 'outside' ? 'fail' : 'guard', guard: { status: raw.status, reason: raw.reason, mode: raw.mode }, text: `Guard: ${raw.status}.` })];
    case 'assistant_text': return [ev('note', { text: raw.text || null, scripted: !!raw.scripted })];
    case 'tool_call': {
      const sum = String(raw.summary || '');
      if (raw.tool === 'Read') { const rp = repoPath(sum); return inputStage(rp) ? [ev('read', { target: rp, stage: inputStage(rp) })] : []; }
      if (raw.tool === 'Bash' && /\bgit\s+commit\b/.test(sum)) {
        const m = /-m\s+\\?"([^"\\]+)/.exec(sum);
        return [ev('commit', { target: null, requirementIds: reqIds(sum), text: m && m[1].length >= 12 ? `Commit: ${m[1]}` : 'Commit.' })];
      }
      return [];
    }
    case 'tool_result': return []; // a write is counted from the build check that follows it; a refusal from its hook line
    case 'hook_runtime':
      // Live: Claude Code reports the Stop hook starting, which is the done gate starting the suite.
      if (/stop/i.test(String(raw.hook_event || '')) && /start/i.test(String(raw.subtype || ''))) return [ev('gate', { stage: 'tests', status: 'running', text: 'Agent tries to stop. Done gate runs the tests.' })];
      return [];
    case 'runner_error': return [ev('note', { text: `Runner error: ${String(raw.message || '').slice(0, 120)}` })];
    case 'hook': {
      const d = String(raw.decision || '').toLowerCase();
      if (raw.hook === 'session-start') {
        const inputs = Object.keys((raw.data && raw.data.inputs) || {});
        return inputs.map((p) => ev('read', { target: p, stage: inputStage(p), tool: null, text: `Read ${p}.` })).filter((e) => e.stage);
      }
      if (raw.hook === 'done-gate') {
        // Older gates put the counts at the top of data; the one-screen runner puts them under data.tests.
        const data = { ...(raw.data || {}), ...(((raw.data || {}).tests) || {}) };
        // outcome 'capped': the gate gave up after its last return and let the agent stop. The run failed.
        const pass = (raw.outcome || (d === 'allow' ? 'pass' : 'fail')) === 'pass';
        const guard = data.guard || data.intendedUse || null;
        const guardOut = guard && guard.status === 'outside';
        // A gate that blocks sends the agent back: the live run reports this only through the hook line.
        const back = d === 'block' ? [ev('sent-back', { stage: 'build', requirementIds: reqIds(data.failedIds), text: 'Sent back to the agent.' })] : [];
        return [ev('gate', { stage: 'tests', status: pass ? 'pass' : 'fail', rule: raw.rule, requirementIds: reqIds(data.failedIds), failedIds: data.failedIds || [], passedIds: data.passedIds || [], passed: data.passed, total: data.total, guard,
          text: pass ? `Done gate: ${data.passed ?? ''} of ${data.total ?? ''} pass.` : (guardOut && !data.failed ? 'Done gate: tests pass, intended-use guard flagged the screen.' : `Done gate: ${data.failed ?? ''} failed. ${(data.failedIds || []).join(', ')}.`) }), ...back];
      }
      const out = [];
      // The build check runs after every write to flow/: that is when a file has been written.
      if (raw.hook === 'build-check' && /post/i.test(String(raw.event || '')) && raw.target) {
        const rp = repoPath(raw.target);
        out.push(ev('file-written', { target: rp, stage: 'build', text: `${raw.tool === 'Write' ? 'Wrote' : 'Edited'} ${rp}.` }));
      }
      if (d === 'allow') return [...out, ev('hook', { decision: 'allow', hook: raw.hook, rule: raw.rule })];
      return [...out, ev('hook', { stage: 'build', decision: d === 'feedback' ? 'feedback' : 'block', hook: raw.hook, rule: raw.rule, text: firstLine(raw.message).slice(0, 140) })];
    }
    case 'stop_attempt': return [ev('gate', { stage: 'tests', status: 'running', text: 'Agent tries to stop. Done gate runs the tests.' })];
    case 'stop_blocked': return []; // counted from the done gate's own block line, which every run has
    case 'tests_start': return [ev('gate', { stage: 'tests', status: 'running', final: true, text: 'Final test run.' })];
    case 'test': return [ev('test-result', { stage: 'tests', testId: raw.id, requirementIds: reqIds(raw.id), status: raw.status, text: `${raw.id} ${raw.status}.` })];
    case 'tests_end': return [ev('gate', { stage: 'tests', status: (raw.failed || 0) > 0 ? 'fail' : 'pass', final: true, passed: raw.passed, total: raw.total, text: `Final run: ${raw.passed} of ${raw.total} pass.` })];
    case 'run_end': return [ev('finished', { status: raw.outcome || null, text: `Run ended: ${raw.outcome || 'unknown'}.` })];
    default: return [];
  }
}

function parseJsonl(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const s = line.trim();
    if (!s) continue;
    try { out.push(JSON.parse(s)); } catch { /* a half-written last line in a growing file */ }
  }
  return out;
}

function firstTime(raws) {
  for (const r of raws) { const m = toMs(r.ts ?? r.at ?? r.time ?? null); if (m !== null) return m; }
  return null;
}

export function normaliseAll(raws) {
  const t0 = firstTime(raws);
  const evs = raws.flatMap((r) => normalise(r, t0));
  evs.sort((a, b) => a.t - b.t);
  return evs;
}

// ---------------------------------------------------------------- time compression

/**
 * Play times for a recorded run, squeezed to about targetMs. Long pauses (a model thinking, a test suite running)
 * are capped first, so the busy parts do not flash past. Order is never changed.
 */
export function compress(events, targetMs = 40000) {
  if (!events.length) return [];
  // Every event gets a slot, so each can be seen; quiet events get a smaller one. A fifth of the time goes to the real
  // pauses (the done gate running the suite), capped, so a long wait reads as a wait without taking the whole replay.
  const weight = (e) => (e.kind === 'test-result' ? 0.1 : e.kind === 'hook' && e.decision === 'allow' ? 0.2 : e.kind === 'note' ? 0.7 : 1);
  const gaps = events.map((e, i) => (i === 0 ? 0 : Math.max(0, e.t - events[i - 1].t)));
  const span = events[events.length - 1].t - events[0].t || 1;
  const capped = gaps.map((g) => Math.min(g, span / 8));
  const capSum = capped.reduce((a, b) => a + b, 0) || 1;
  const wSum = events.reduce((a, e) => a + weight(e), 0) || 1;
  let acc = 0;
  return events.map((e, i) => {
    if (i) acc += (0.8 * targetMs * weight(e)) / wSum + (0.2 * targetMs * capped[i]) / capSum;
    return { ...e, playAt: acc };
  });
}

export const SPEEDS = { '1x': 1, fast: 4 };

function player(events) {
  let timers = [];
  let speed = 1;
  let idx = 0;
  let started = 0;
  let offset = 0; // play time already elapsed when the speed last changed
  let handlers = null;
  const clear = () => { timers.forEach(clearTimeout); timers = []; };
  const schedule = () => {
    clear();
    const now = performance.now();
    for (let i = idx; i < events.length; i++) {
      const due = (events[i].playAt - offset) / speed;
      timers.push(setTimeout(() => {
        idx = i + 1;
        handlers.onEvent(events[i]);
        if (idx >= events.length) { clear(); handlers.onEnd && handlers.onEnd(); }
      }, Math.max(0, due - (performance.now() - now))));
    }
    started = now;
  };
  return {
    play(h) { handlers = h; idx = 0; offset = 0; if (!events.length) { h.onEnd && h.onEnd(); return; } schedule(); },
    stop() { clear(); handlers = null; },
    setSpeed(name) {
      const s = SPEEDS[name] || 1;
      if (!handlers) { speed = s; return; }
      offset += (performance.now() - started) * speed;
      speed = s;
      schedule();
    },
    skip() {
      if (!handlers) return;
      clear();
      const h = handlers;
      for (; idx < events.length; idx++) h.onEvent(events[idx], { skipping: true });
      h.onEnd && h.onEnd();
    },
  };
}

// ---------------------------------------------------------------- file sources (replay, dry run, stub)

async function readText(url) {
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return null;
    return await res.text();
  } catch { return null; }
}

function fileSource({ id, kind, dir, eventsUrl, summaryUrl, label }) {
  let events = [];
  let summary = null;
  let p = null;
  const src = {
    id, kind, label, truth: TRUTH[kind], available: false, summary: null, count: 0, realMs: 0, playMs: 0,
    eventsUrl: eventsUrl || `${dir}/events.jsonl`,
    async prepare(targetMs = 40000) {
      const text = await readText(src.eventsUrl);
      if (text === null) { src.available = false; return src; }
      const sumText = summaryUrl || dir ? await readText(summaryUrl || `${dir}/summary.json`) : null;
      try { summary = sumText ? JSON.parse(sumText) : null; } catch { summary = null; }
      const norm = normaliseAll(parseJsonl(text));
      events = compress(norm, targetMs);
      src.available = events.length > 0;
      src.summary = summary;
      src.count = events.length;
      src.realMs = norm.length ? norm[norm.length - 1].t - norm[0].t : 0;
      src.playMs = events.length ? events[events.length - 1].playAt : 0; // how long the replay takes
      return src;
    },
    play(h) { p = player(events); p.play(h); },
    stop() { p && p.stop(); },
    setSpeed(name) { p && p.setSpeed(name); },
    skip() { p && p.skip(); },
  };
  return src;
}

// ---------------------------------------------------------------- live source (polls a growing file)

/** Only the owner's own machine, or this site. Anything else is refused, so a link cannot point the page elsewhere. */
export function liveUrlAllowed(url) {
  try {
    const u = new URL(url, location.href);
    if (u.origin === location.origin) return true;
    return (u.protocol === 'http:' || u.protocol === 'https:') && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  } catch { return false; }
}

function liveSource(url) {
  let timer = null;
  let seen = 0;
  let t0 = null;
  let h = null;
  let failures = 0;
  const src = {
    id: 'live', kind: 'live', label: 'Live', truth: TRUTH.live, available: liveUrlAllowed(url), url, summary: null,
    async prepare() { return src; },
    play(handlers) {
      h = handlers; seen = 0; t0 = null; failures = 0;
      const tick = async () => {
        if (!h) return;
        const text = await readText(url);
        if (text === null) {
          failures++;
          if (failures === 5 && h.onError) h.onError(`No answer from ${url}.`);
        } else {
          failures = 0;
          const raws = parseJsonl(text);
          if (t0 === null) t0 = firstTime(raws);
          const fresh = raws.slice(seen);
          seen = raws.length;
          for (const r of fresh) {
            for (const ev of normalise(r, t0)) {
              h.onEvent(ev);
              if (ev.kind === 'finished') { const end = h.onEnd; src.stop(); end && end(); return; }
            }
          }
        }
        if (h) timer = setTimeout(tick, 700);
      };
      tick();
    },
    stop() { clearTimeout(timer); timer = null; h = null; },
    setSpeed() {},
    skip() {},
  };
  return src;
}

// ---------------------------------------------------------------- the two runs the page offers

export function runSource(dir, label) {
  return fileSource({ id: dir, kind: 'replay', dir, label });
}
export { liveSource };
