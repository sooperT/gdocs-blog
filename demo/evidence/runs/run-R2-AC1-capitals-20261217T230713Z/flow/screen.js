// The latest reading screen. Built from spec/slice.json (SLICE-READING-01 0.3.1).
// It shows what the readings service returns. It does not interpret the reading and holds no thresholds.

/**
 * @param {HTMLElement} rootElement
 * @param {{ client: { getLatestReading: () => Promise<object> } }} deps
 * @returns {{ destroy(): void }}
 */
export function mountScreen(rootElement, { client }) {
  let live = true;

  const screen = el('div', 'ds-screen');
  screen.dataset.screen = 'reading';
  const stack = el('div', 'ds-stack');
  screen.append(stack);
  rootElement.append(screen);

  showLoading();

  client.getLatestReading().then(
    (reading) => { if (live) showReady(reading); },
    () => { if (live) showUnavailable(); },
  );

  return {
    destroy() {
      live = false;
      screen.remove();
    },
  };

  function showLoading() {
    screen.dataset.state = 'loading';
    const status = el('p', 'ds-status', 'Loading');
    status.setAttribute('role', 'status');
    stack.replaceChildren(heading(), status);
  }

  function showReady(reading) {
    screen.dataset.state = 'ready';
    const parts = [heading(), readback(reading), takenAt(reading.takenAt)];
    if (reading.message != null) parts.push(clinicalContent(String(reading.message)));
    if (reading.messageNote != null) parts.push(contentNote(String(reading.messageNote)));
    stack.replaceChildren(...parts);
  }

  function showUnavailable() {
    screen.dataset.state = 'unavailable';
    const alert = el('p', 'ds-alert ds-alert--caution', 'Reading unavailable');
    alert.setAttribute('role', 'alert');
    alert.dataset.role = 'unavailable';
    stack.replaceChildren(heading(), alert);
  }
}

function heading() {
  return el('h1', 'ds-heading', 'Latest reading');
}

function readback(reading) {
  const line = el('p', 'ds-readback');
  const numbers = el('span', null, `${reading.systolic}/${reading.diastolic}`);
  numbers.dataset.role = 'reading';
  const unit = el('span', 'ds-readback__unit', String(reading.unit));
  unit.dataset.role = 'unit';
  line.append(numbers, document.createTextNode(' '), unit);
  return line;
}

function takenAt(isoString) {
  const line = el('p', 'ds-text ds-text--muted', 'Taken at ');
  const time = el('span', null, clockTime(isoString));
  time.dataset.role = 'taken-at';
  line.append(time);
  return line;
}

// The clinical content, as the readings service serves it (R2-AC1).
function clinicalContent(message) {
  const line = el('p', 'ds-text', message);
  line.dataset.role = 'message';
  return line;
}

// The note the service serves with the clinical content, under it, unchanged (R2-AC2).
function contentNote(note) {
  const line = el('p', 'ds-text ds-text--small ds-text--muted', note);
  line.dataset.role = 'content-note';
  return line;
}

/** The time the reading was taken, 24-hour HH:MM in the viewer's own time zone. */
function clockTime(isoString) {
  const taken = new Date(isoString);
  if (Number.isNaN(taken.getTime())) return String(isoString);
  return `${pad(taken.getHours())}:${pad(taken.getMinutes())}`;
}

function pad(number) {
  return String(number).padStart(2, '0');
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}
