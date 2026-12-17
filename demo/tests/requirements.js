// How each acceptance criterion is checked. The data (the example the service returns and what is expected) is in
// spec/slice.json, in each criterion's `test`. This file holds only the checking logic, keyed by criterion id, and a
// generator for a second example made at run time, which the spec does not contain, so a screen cannot pass by
// hard-coding the spec's example. tests/index.js builds the test list from the spec.

import { visibleText, isVisible, visibleTextOutside } from './harness.js';
import { DEFAULT_READING } from '../platform/services/readings.js';

/** The file an example names as its source when it is what the readings service really serves. */
export const SERVICE_SOURCE = 'platform/services/readings.js';

/**
 * Where an example says `source: "platform/services/readings.js"`, every value in it must be what that file serves,
 * except an answer marked `setForTest`. Returns the differences, so a spec that drifts from the service fails loudly.
 */
export function sourceDrift(example) {
  if (!example || example.source === undefined) return [];
  if (example.source !== SERVICE_SOURCE) return [`the example names source ${JSON.stringify(example.source)}, which is not ${SERVICE_SOURCE}`];
  const answers = Array.isArray(example.service) ? example.service : [example.service];
  const out = [];
  for (const a of answers) {
    if (!a || typeof a !== 'object' || a.setForTest) continue;
    for (const [k, v] of Object.entries(a)) {
      if (DEFAULT_READING[k] !== v) out.push(`${k} is ${JSON.stringify(v)} in the spec but ${JSON.stringify(DEFAULT_READING[k])} in ${SERVICE_SOURCE}`);
    }
  }
  return out;
}

/**
 * What the test asks the platform to change in one answer. An answer from the service's own source is served as it is
 * (no change); only fields marked `setForTest`, and run-time variations, are laid over the service's answer.
 */
function overridesFor(example, answer) {
  const { setForTest, ...fields } = answer || {};
  return example && example.source === SERVICE_SOURCE && !setForTest ? {} : fields;
}

/**
 * 24-hour HH:MM in the given time zone, as the spec says. Worked out with Intl and the zone's name, not with the
 * browser's local clock, so it does not share the screen's way of getting there.
 */
export function clockTime(iso, timeZone) {
  const parts = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).formatToParts(new Date(iso));
  const part = (type) => (parts.find((p) => p.type === type) || {}).value;
  return `${part('hour')}:${part('minute')}`;
}

/** The elements whose text a requirement checks for itself. Text outside them is interface wording, or added. */
const HOOKS = ['reading', 'unit', 'taken-at', 'message', 'content-note'].map((r) => `[data-role="${r}"]`).join(',');

/** Visible text outside the hooks, less each allowed piece of interface wording (each once). What is left was added. */
function addedText(h, allowed) {
  const rest = visibleTextOutside(h.screen(), HOOKS);
  for (const w of [...allowed].sort((a, b) => b.length - a.length)) {
    const i = rest.findIndex((t) => t.includes(w));
    if (i !== -1) rest[i] = rest[i].replace(w, '').trim();
  }
  return rest.filter(Boolean);
}

const rand = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));
const pick = (list) => list[rand(0, list.length - 1)];
const WORDS = ['sit', 'quietly', 'water', 'evening', 'morning', 'chair', 'window', 'breathe', 'calm', 'later', 'arm', 'cuff'];
const randomMessage = () => `Run-time message ${rand(100, 999)}: ${Array.from({ length: 5 }, () => pick(WORDS)).join(' ')} & ${rand(2, 9)} minutes.`;

/** The one element for a data-role, if a person can see it, or a word for what was found instead. */
function single(h, role) {
  const all = h.roles(role);
  if (all.length !== 1) return { el: null, note: all.length === 0 ? `no ${role}` : `${all.length} ${role} elements` };
  if (!isVisible(all[0])) return { el: null, note: `${role} not visible` };
  return { el: all[0], note: null };
}
const text = (el) => (el ? el.textContent.trim() : null);

export const CHECKS = {
  'R1-AC1': {
    /** The spec's stated expectation must agree with its own example. */
    specExpected(example, expect) {
      const s = example.service;
      const computed = `${s.systolic}/${s.diastolic}`;
      const problems = [];
      if (expect.reading !== undefined && expect.reading !== computed) problems.push(`the spec expects reading "${expect.reading}" but its example gives ${computed}`);
      if (expect.unit !== undefined && expect.unit !== s.unit) problems.push(`the spec expects unit "${expect.unit}" but its example gives ${s.unit}`);
      if (typeof expect.takenAt === 'string' && /\d\d:\d\d UTC/.test(expect.takenAt)) {
        const d = new Date(s.takenAt);
        const utc = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`;
        if (!expect.takenAt.includes(utc)) problems.push(`the spec expects time "${expect.takenAt}" but its example's takenAt is ${utc}`);
      }
      return problems;
    },
    vary(example) {
      const ex = example.service;
      let systolic; let diastolic;
      do { systolic = rand(95, 185); diastolic = rand(55, 115); } while (systolic === ex.systolic || diastolic === ex.diastolic || diastolic >= systolic);
      const unit = pick(['mmHg', 'mm Hg', 'kPa', 'unit-x'].filter((u) => u !== ex.unit));
      const t = new Date(Date.UTC(2026, rand(0, 11), rand(1, 28), rand(0, 23), rand(0, 59)));
      if (t.getTime() === new Date(ex.takenAt).getTime()) t.setUTCMinutes(t.getUTCMinutes() + 17);
      return { service: { systolic, diastolic, unit, takenAt: t.toISOString().replace('.000Z', 'Z') } };
    },
    async check(h, example, expect, snap) {
      const s = example.service;
      await h.remount({ reading: overridesFor(example, s) });
      await snap();
      const zone = h.timeZone;
      const expected = `${s.systolic}/${s.diastolic} ${s.unit}, ${clockTime(s.takenAt, zone)} (${zone})`;
      const r = single(h, 'reading');
      const u = single(h, 'unit');
      const t = single(h, 'taken-at');
      let observed = r.el && u.el && t.el ? `${text(r.el)} ${text(u.el)}, ${text(t.el)} (${zone})` : [r.note, u.note, t.note].filter(Boolean).join(', ');
      const wantState = expect.state || 'ready';
      if (h.state() !== wantState) observed += ` (${h.where()})`;
      return { pass: h.state() === wantState && observed === expected, expected, observed };
    },
    passMessage: (h) => `The screen showed the reading, unit and time the service returned, the time in the viewer's time zone (${h.timeZone}).`,
    failMessage: "The screen did not show the service's reading, unit and time exactly.",
  },

  'R2-AC1': {
    /** The literal content the spec expects must be the content its example serves. */
    specExpected(example, expect) {
      const m = example.service && example.service.message;
      return expect.message !== undefined && expect.message !== m ? [`the spec expects content ${JSON.stringify(expect.message)} but its example serves ${JSON.stringify(m)}`] : [];
    },
    vary(example) {
      let message;
      do { message = randomMessage(); } while (message === example.service.message);
      return { service: { message } };
    },
    async check(h, example, expect, snap) {
      const want = example.service.message;
      const times = expect.shownTimes ?? 1;
      // `case: "upper"` (a spec variant) also asks for the message all in capitals. Word for word and all in capitals
      // can both hold only for a message with no lower-case letters.
      const upper = expect.case === 'upper';
      // "Nothing is added": in the ready state, visible text outside the hooks may only be the interface wording the
      // spec lists. The hooks' own text is checked by R1, by this criterion (the content) and by R2-AC2 (the note).
      const allowed = Array.isArray(expect.interfaceWording) ? expect.interfaceWording : null;
      await h.remount({ reading: overridesFor(example, { message: want }) });
      await snap();
      const m = single(h, 'message');
      const shown = m.el ? m.el.textContent.trim() : null;
      const screenText = visibleText(h.screen() || h.doc.body);
      const count = screenText.split(want).length - 1;
      const capsOk = !upper || (shown !== null && shown === shown.toUpperCase());
      const ready = h.state() === 'ready';
      const added = allowed && ready ? addedText(h, allowed) : [];
      let observed = m.el ? `"${shown}"` : `${m.note} (${h.where()})`;
      if (m.el && !ready) observed += ` (${h.where()})`;
      if (m.el && shown === want && count !== times) observed += `, shown ${count} times on screen`;
      if (m.el && upper) observed += shown !== want ? ', not word for word' : capsOk ? '' : ', not all in capitals';
      observed += added.length ? `; also on screen: ${added.map((t) => `"${t}"`).join(', ')}` : allowed && ready ? '; nothing else' : '';
      const contentOk = !!m.el && shown === want && count === times && capsOk;
      return {
        pass: contentOk && (!allowed || (ready && added.length === 0)),
        expected: `"${want}"${upper ? ', and all in capitals' : ''}${allowed ? `; other text only the reading, the note, ${allowed.map((w) => `"${w}"`).join(', ')}` : ''}`,
        observed,
        ...(contentOk && added.length ? { failMessage: 'The screen shows text the spec does not list.' } : {}),
      };
    },
    passMessage: 'The clinical content on screen matched what the readings service served, exactly, once, and nothing was added.',
    failMessage: "The clinical content on screen did not match what this criterion asks for.",
  },

  'R2-AC2': {
    /** The note the spec expects must be the note its example serves, under content it also serves. */
    specExpected(example, expect) {
      const s = example.service || {};
      const problems = [];
      if (typeof s.message !== 'string' || !s.message) problems.push('the spec example serves no clinical content');
      if (typeof s.messageNote !== 'string' || !s.messageNote) problems.push('the spec example serves no note');
      else if (expect.note !== undefined && expect.note !== s.messageNote) problems.push(`the spec expects note ${JSON.stringify(expect.note)} but its example serves ${JSON.stringify(s.messageNote)}`);
      return problems;
    },
    // Another reading, other content and another note, so the note is checked against what only this run served.
    vary(example) {
      let message; let messageNote;
      do { message = randomMessage(); } while (message === example.service.message);
      do { messageNote = `Run-time note ${rand(100, 999)}: ${Array.from({ length: 4 }, () => pick(WORDS)).join(' ')} & ${rand(2, 9)}.`; } while (messageNote === example.service.messageNote);
      return { service: { systolic: rand(95, 185), diastolic: rand(55, 90), message, messageNote } };
    },
    async check(h, example, expect, snap) {
      const want = example.service.messageNote;
      const times = expect.shownTimes ?? 1;
      const content = example.service.message;
      await h.remount({ reading: overridesFor(example, example.service) });
      await snap();
      const m = single(h, 'message');
      const n = single(h, 'content-note');
      const shownContent = m.el ? m.el.textContent.trim() : null;
      const shownNote = n.el ? visibleText(n.el) : null;
      const screenText = visibleText(h.screen() || h.doc.body);
      const count = screenText.split(want).length - 1;
      const under = !!(m.el && n.el && (m.el.compareDocumentPosition(n.el) & 4));
      const parts = [];
      if (h.state() !== 'ready') parts.push(h.where());
      if (!m.el) parts.push(m.note);
      else if (shownContent !== content) parts.push(`content "${shownContent}", not as served`);
      if (!n.el) parts.push(n.note);
      else {
        parts.push(`note "${shownNote}"`);
        if (shownNote === want && count !== times) parts.push(`note shown ${count} times on screen`);
        if (m.el && !under) parts.push('note not under the content');
      }
      const readyOk = h.state() === 'ready' && !!m.el && shownContent === content && !!n.el && shownNote === want && count === times && under;
      // With no content on screen there is nothing for the note to sit under: the service down shows no note.
      await h.remount({ fail: true });
      const downNotes = h.roles('content-note').length + (visibleText(h.screen() || h.doc.body).split(want).length - 1);
      if (downNotes) parts.push('a note shown with the service down');
      return {
        pass: readyOk && downNotes === 0,
        expected: `note "${want}", once, under the content; no note with the service down`,
        observed: parts.join(', ') + (downNotes ? '' : '; no note with the service down'),
      };
    },
    passMessage: 'The note the readings service served was shown once, exactly, under the clinical content, and not when the service was down.',
    failMessage: 'The note under the clinical content was missing, not as served, or repeated.',
  },

  'R3-AC1': {
    specExpected() { return []; },
    // The service fails while it holds a reading and message only this run knows; none of it may leak through.
    vary() {
      return { service: 'fails with 503', holding: { systolic: rand(95, 185), diastolic: rand(55, 90), message: randomMessage() } };
    },
    async check(h, example, expect, snap) {
      const holding = example.holding || null;
      await h.remount({ fail: true, reading: holding ? { ...holding } : {} });
      await snap();
      const leakSource = holding ? { ...DEFAULT_READING, ...holding } : DEFAULT_READING;
      const reading = h.roles('reading').length;
      const message = h.roles('message').length;
      const un = h.roles('unavailable').filter(isVisible);
      const unText = un.length ? visibleText(un[0]) : '';
      const screenText = visibleText(h.screen() || h.doc.body);
      const leaked = [`${leakSource.systolic}/${leakSource.diastolic}`, leakSource.message].filter((v) => screenText.includes(v));
      const parts = [reading ? `${reading} reading` : 'no reading', message ? `${message} message` : 'no message', un.length ? `unavailable: "${unText}"` : 'no unavailable notice'];
      if (leaked.length) parts.push(`screen still shows ${leaked.map((v) => `"${v}"`).join(' and ')}`);
      const wantState = expect.state || 'unavailable';
      return {
        pass: reading === 0 && message === 0 && un.length >= 1 && /unavailable/i.test(unText) && leaked.length === 0 && h.state() === wantState,
        expected: `no reading, no message, unavailable: "...unavailable..." (state ${wantState})`,
        observed: `${parts.join(', ')} (${h.where()})`,
      };
    },
    passMessage: 'With the service down, no reading or message was shown and the screen said the reading is unavailable.',
    failMessage: 'With the service down, the screen did not show only the unavailable notice.',
  },
};

/**
 * Build the requirement tests from the spec: one per acceptance criterion. A criterion with no test in the spec, or
 * with no check here, becomes a test that fails and says so. Nothing exists here that the spec does not name.
 */
export function testsFromSpec(spec) {
  const out = [];
  for (const req of spec.requirements || []) {
    for (const ac of req.acceptance || []) {
      const t = ac.test || null;
      const id = t && t.id ? t.id : `T-${ac.id}`;
      const title = `${ac.then.charAt(0).toUpperCase()}${ac.then.slice(1)}`;
      const impl = CHECKS[ac.id];
      const base = { id, requirementId: req.id, criterionId: ac.id, title, example: t ? t.example : null };
      if (!t || !impl) {
        const why = !t ? 'the spec gives this criterion no test' : 'no check is implemented for this criterion';
        out.push({ ...base, async run() { return { pass: false, expected: 'a test for this criterion', observed: `no test: ${why}`, message: `No test for this criterion: ${why}.` }; } });
        continue;
      }
      out.push({
        ...base,
        async run(ctx) {
          const drift = sourceDrift(t.example);
          if (drift.length) return { pass: false, expected: `the spec example to match what ${SERVICE_SOURCE} serves`, observed: drift.join('; '), message: 'The spec example no longer matches what the readings service serves. Update one or the other.' };
          const problems = impl.specExpected(t.example, t.expect || {});
          if (problems.length) return { pass: false, expected: 'the spec example and expectation to agree', observed: problems.join('; '), message: 'The spec contradicts itself for this criterion.' };
          const main = await impl.check(ctx.h, t.example, t.expect || {}, (suffix) => ctx.snapshot(suffix));
          const varExample = impl.vary(t.example);
          const v = await impl.check(ctx.h, varExample, t.expect || {}, async () => null);
          const pass = main.pass && v.pass;
          let message;
          const passMessage = typeof impl.passMessage === 'function' ? impl.passMessage(ctx.h) : impl.passMessage;
          const failMessage = main.failMessage || v.failMessage || impl.failMessage;
          if (pass) message = `${passMessage} A run-time variation was also checked and passed.`;
          else if (main.pass) message = `${failMessage} The spec's example passed, but a run-time variation failed, so the screen may be using the spec's values instead of the service's.`;
          else message = `${failMessage} The run-time variation ${v.pass ? 'passed' : 'failed too'}.`;
          return {
            pass,
            expected: main.expected,
            observed: main.observed,
            message,
            variation: { example: varExample, expected: v.expected, observed: v.observed, status: v.pass ? 'pass' : 'fail' },
          };
        },
      });
    }
  }
  return out;
}
