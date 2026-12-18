function el(tag, className, text, role) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  if (role) node.setAttribute('data-role', role);
  return node;
}

function formatTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function mountScreen(root, { client }) {
  let destroyed = false;

  const screen = el('div', 'ds-screen');
  screen.setAttribute('data-screen', 'reading');
  screen.setAttribute('data-state', 'loading');
  const stack = el('div', 'ds-stack');
  screen.appendChild(stack);
  root.replaceChildren(screen);

  function setState(state, children) {
    screen.setAttribute('data-state', state);
    stack.replaceChildren(...children);
  }

  setState('loading', [el('p', 'ds-status', 'Loading')]);

  function renderReady(data) {
    const items = [el('h1', 'ds-heading', 'Latest reading')];

    const readback = el('p', 'ds-readback');
    readback.appendChild(el('span', null, `${data.systolic}/${data.diastolic}`, 'reading'));
    readback.appendChild(document.createTextNode(' '));
    readback.appendChild(el('span', 'ds-readback__unit', data.unit, 'unit'));
    items.push(readback);

    const taken = el('p', 'ds-text');
    taken.appendChild(el('span', 'ds-text--muted', 'Taken at'));
    taken.appendChild(document.createTextNode(' '));
    taken.appendChild(el('span', 'ds-text--strong', formatTime(data.takenAt), 'taken-at'));
    items.push(taken);

    if (data.message) items.push(el('p', 'ds-text', data.message, 'message'));
    if (data.messageNote) items.push(el('p', 'ds-text ds-text--small ds-text--muted', data.messageNote, 'content-note'));

    setState('ready', items);
  }

  function renderUnavailable() {
    setState('unavailable', [
      el('h1', 'ds-heading', 'Latest reading'),
      el('p', 'ds-alert ds-alert--caution', 'Reading unavailable', 'unavailable'),
    ]);
  }

  client.getLatestReading().then(
    (data) => { if (!destroyed) renderReady(data); },
    () => { if (!destroyed) renderUnavailable(); },
  );

  return {
    destroy() {
      destroyed = true;
      screen.remove();
    },
  };
}
