// Shows the latest reading and the clinical content as the client returns them. Nothing is interpreted.

const WORDING = { heading: 'Latest reading', takenAt: 'Taken at', unavailable: 'Reading unavailable' };

function el(tag, className, role, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (role) node.setAttribute('data-role', role);
  if (text !== undefined) node.textContent = text;
  return node;
}

function clock(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function mountScreen(root, { client }) {
  let alive = true;

  const screen = document.createElement('section');
  screen.className = 'ds-screen';
  screen.setAttribute('data-screen', 'reading');
  const stack = el('div', 'ds-stack');
  screen.append(stack);

  function show(state, children) {
    screen.setAttribute('data-state', state);
    screen.removeAttribute('aria-busy');
    if (state === 'loading') screen.setAttribute('aria-busy', 'true');
    stack.replaceChildren(el('h1', 'ds-heading', null, WORDING.heading), ...children);
  }

  function ready(r) {
    const readback = el('p', 'ds-readback');
    readback.append(
      el('span', null, 'reading', `${r.systolic}/${r.diastolic}`),
      ' ',
      el('span', 'ds-readback__unit', 'unit', r.unit),
    );

    const taken = el('p', 'ds-text');
    taken.append(`${WORDING.takenAt} `, el('span', 'ds-text--strong', 'taken-at', clock(r.takenAt)));

    const children = [readback, taken];
    if (r.message !== undefined && r.message !== null) children.push(el('p', 'ds-text', 'message', r.message));
    if (r.messageNote !== undefined && r.messageNote !== null) {
      children.push(el('p', 'ds-text ds-text--muted ds-text--small', 'content-note', r.messageNote));
    }
    show('ready', children);
  }

  function unavailable() {
    const alert = el('p', 'ds-alert ds-alert--caution', 'unavailable', WORDING.unavailable);
    alert.setAttribute('role', 'alert');
    show('unavailable', [alert]);
  }

  show('loading', []);
  root.append(screen);

  Promise.resolve()
    .then(() => client.getLatestReading())
    .then((r) => { if (alive) ready(r); })
    .catch(() => { if (alive) unavailable(); });

  return {
    destroy() {
      alive = false;
      screen.remove();
    },
  };
}
