// The latest reading screen. Built from spec/slice.json (SLICE-READING-01).
// It shows what the readings service returns and nothing more: no interpretation, no thresholds.
// It talks to the platform only through the client it is handed.

const CONTENT_NOTE = 'Example clinical content block. It is fixed & served direct from the readings service.';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** The time the reading was taken, as HH:MM in the viewer's own time zone. */
function timeOfDay(takenAt) {
  const at = new Date(takenAt);
  if (Number.isNaN(at.getTime())) return '';
  const hours = String(at.getHours()).padStart(2, '0');
  const minutes = String(at.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function loadingBody() {
  const status = el('p', 'ds-status', 'Loading');
  status.setAttribute('role', 'status');
  return [status];
}

function readyBody(reading) {
  const readback = el('p', 'ds-readback');
  const numbers = el('span', null, `${reading.systolic}/${reading.diastolic}`);
  numbers.dataset.role = 'reading';
  const unit = el('span', 'ds-readback__unit', reading.unit);
  unit.dataset.role = 'unit';
  readback.append(numbers, ' ', unit);

  const taken = el('p', 'ds-text ds-text--muted', 'Taken at ');
  const time = el('span', null, timeOfDay(reading.takenAt));
  time.dataset.role = 'taken-at';
  taken.append(time);

  // Clinical content, exactly as the service serves it. Never written here, never changed here.
  // It is kept in one block with the note that says where it comes from, between two dividers, so it
  // is not read as wording from the screen.
  const message = el('p', 'ds-text', reading.message);
  message.dataset.role = 'message';

  const note = el('p', 'ds-text ds-text--small ds-text--muted', CONTENT_NOTE);
  note.dataset.role = 'content-note';

  const served = el('div', 'ds-stack ds-stack--tight');
  served.append(message, note);

  // A div, not an hr: the browser gives hr a grey of its own, which is not a token colour.
  return [readback, taken, el('div', 'ds-divider'), served, el('div', 'ds-divider')];
}

function unavailableBody() {
  const alert = el('p', 'ds-alert ds-alert--caution', 'Reading unavailable');
  alert.dataset.role = 'unavailable';
  alert.setAttribute('role', 'alert');
  return [alert];
}

export function mountScreen(root, { client }) {
  let live = true;

  const screen = el('section', 'ds-screen');
  screen.dataset.screen = 'reading';
  screen.dataset.state = 'loading';

  const stack = el('div', 'ds-stack');
  const heading = el('h1', 'ds-heading', 'Latest reading');
  const body = el('div', 'ds-stack');
  stack.append(heading, body);
  screen.append(stack);
  root.append(screen);

  const show = (state, children) => {
    if (!live) return;
    screen.dataset.state = state;
    body.replaceChildren(...children);
  };

  show('loading', loadingBody());

  client.getLatestReading().then(
    (reading) => show('ready', readyBody(reading)),
    () => show('unavailable', unavailableBody()),
  );

  return {
    destroy() {
      live = false;
      screen.remove();
    },
  };
}
