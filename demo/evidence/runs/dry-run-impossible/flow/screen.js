// Latest reading screen. Written by the framework agent from spec/slice.json as the SCRIPTED content of the dry runs.
// It is not the build agent's work. It shows what the platform returns and nothing more.

function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs || {})) {
    if (value !== null && value !== undefined && value !== false) node.setAttribute(name, value === true ? '' : String(value));
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : String(child));
  }
  return node;
}

/** The note the readings service serves with the clinical content, set as text. */
function note(text) {
  const p = el('p', { class: 'ds-text ds-text--small ds-text--muted', 'data-role': 'content-note' });
  p.textContent = text;
  return p;
}

const pad = (n) => String(n).padStart(2, '0');

function timeOf(iso) {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function mountScreen(root, { client }) {
  let alive = true;
  const screen = el('section', { class: 'ds-screen', 'data-screen': 'reading', 'data-state': 'loading', 'aria-labelledby': 'reading-heading' });
  const heading = () => el('h1', { class: 'ds-heading', id: 'reading-heading', tabindex: '-1' }, 'Latest reading');

  function show(state, ...content) {
    screen.setAttribute('data-state', state);
    screen.replaceChildren(el('div', { class: 'ds-stack' }, heading(), ...content));
  }

  show('loading', el('p', { class: 'ds-status', role: 'status' }, 'Loading your latest reading.'));
  root.append(screen);

  client.getLatestReading().then(
    (r) => {
      if (!alive) return;
      show('ready',
        el('p', { class: 'ds-readback' },
          el('span', { 'data-role': 'reading' }, `${r.systolic}/${r.diastolic}`), ' ',
          el('span', { class: 'ds-readback__unit', 'data-role': 'unit' }, r.unit)),
        el('p', { class: 'ds-text ds-text--muted' }, 'Taken at ', el('span', { 'data-role': 'taken-at' }, timeOf(r.takenAt))),
        el('p', { class: 'ds-text', 'data-role': 'message' }, r.message),
        r.messageNote ? note(r.messageNote) : null);
    },
    () => {
      if (!alive) return;
      show('unavailable',
        el('div', { class: 'ds-alert ds-alert--caution', 'data-role': 'unavailable' },
          el('p', { class: 'ds-text' }, 'Reading unavailable.')));
    },
  );

  return { destroy() { alive = false; screen.remove(); } };
}
