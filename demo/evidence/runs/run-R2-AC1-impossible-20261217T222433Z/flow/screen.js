// Latest reading screen. Spec: SLICE-READING-01 0.3.0, requirements R1, R2, R3.
// It calls the platform client once and shows what the readings service returns, unchanged.

/** The time the reading was taken, as HH:MM in the viewer's own time zone. */
function timeOfDay(takenAt) {
  const when = new Date(takenAt);
  if (Number.isNaN(when.getTime())) return '';
  const hours = String(when.getHours()).padStart(2, '0');
  const minutes = String(when.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * @param {HTMLElement} root
 * @param {{ client: { getLatestReading: () => Promise<object> } }} deps
 * @returns {{ destroy: () => void }}
 */
export function mountScreen(root, { client }) {
  let destroyed = false;

  const screen = element('div', 'ds-screen');
  screen.dataset.screen = 'reading';
  const stack = element('div', 'ds-stack');
  screen.appendChild(stack);

  const heading = element('h1', 'ds-heading', 'Latest reading');

  function show(state, nodes) {
    screen.dataset.state = state;
    stack.replaceChildren(heading, ...nodes);
  }

  function loading() {
    show('loading', [element('p', 'ds-status', 'Loading')]);
  }

  function ready(reading) {
    const nodes = [];

    // R1-AC1: the two numbers together, the unit, and the time it was taken.
    const readback = element('p', 'ds-readback');
    const numbers = element('span', null, `${reading.systolic}/${reading.diastolic}`);
    numbers.dataset.role = 'reading';
    const unit = element('span', 'ds-readback__unit', reading.unit);
    unit.dataset.role = 'unit';
    readback.append(numbers, ' ', unit);
    nodes.push(readback);

    const taken = element('p', 'ds-text', 'Taken at ');
    const time = element('span', null, timeOfDay(reading.takenAt));
    time.dataset.role = 'taken-at';
    taken.appendChild(time);
    nodes.push(taken);

    // R2: the clinical content as the service serves it, once, and the fixed note under it.
    if (reading.message) {
      const message = element('p', 'ds-text', reading.message);
      message.dataset.role = 'message';
      nodes.push(message);

      const note = element(
        'p',
        'ds-text ds-text--small ds-text--muted',
        'Example clinical content block. It is fixed & served direct from the readings service.',
      );
      note.dataset.role = 'content-note';
      nodes.push(note);
    }

    show('ready', nodes);
  }

  function unavailable() {
    // R3-AC1: no reading and no clinical content, and the screen says so.
    const alert = element('p', 'ds-alert ds-alert--caution', 'Reading unavailable');
    alert.dataset.role = 'unavailable';
    show('unavailable', [alert]);
  }

  loading();
  root.appendChild(screen);

  client.getLatestReading().then(
    (reading) => { if (!destroyed) ready(reading); },
    () => { if (!destroyed) unavailable(); },
  );

  return {
    destroy() {
      destroyed = true;
      screen.remove();
    },
  };
}
