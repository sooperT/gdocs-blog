// STUB written by the frame agent to develop the page before the build exists. Not the build.
// Used only with ?stubs=1. Exports the interface in AGENTS.md, "The screen".
export function mountScreen(root, { client }) {
  let gone = false;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const screen = el('div', 'ds-screen');
  screen.dataset.screen = 'reading';
  screen.dataset.state = 'loading';
  const stack = el('div', 'ds-stack');
  const h1 = el('h1', 'ds-heading', 'Your latest reading');
  stack.append(h1, el('p', 'ds-text ds-text--muted', 'Loading.'));
  screen.append(stack);
  root.replaceChildren(screen);
  client.getLatestReading().then((r) => {
    if (gone) return;
    const t = new Date(r.takenAt);
    const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
    const read = el('p', 'ds-readback');
    const n = el('span', null, `${r.systolic}/${r.diastolic}`); n.dataset.role = 'reading';
    const u = el('span', 'ds-readback__unit', ` ${r.unit}`); u.dataset.role = 'unit';
    read.append(n, u);
    const at = el('p', 'ds-text', 'Taken at ');
    const tt = el('span', null, hhmm); tt.dataset.role = 'taken-at'; at.append(tt);
    const msg = el('p', 'ds-text ds-text--strong', r.message); msg.dataset.role = 'message';
    const parts = [h1, read, at, msg];
    if (r.messageStatus === 'placeholder') { const tag = el('span', 'ds-tag', 'Placeholder wording'); tag.dataset.role = 'placeholder-tag'; parts.push(tag); }
    stack.replaceChildren(...parts);
    screen.dataset.state = 'ready';
  }).catch(() => {
    if (gone) return;
    const a = el('div', 'ds-alert ds-alert--caution'); a.dataset.role = 'unavailable';
    a.append(el('p', 'ds-text', 'Reading unavailable. Try again later.'));
    stack.replaceChildren(h1, a);
    screen.dataset.state = 'unavailable';
  });
  return { destroy() { gone = true; root.replaceChildren(); } };
}
