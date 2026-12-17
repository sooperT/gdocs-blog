// The latest reading screen. Built from spec/slice.json (SLICE-READING-01).
// It shows what the readings service returns, unchanged. It does not interpret the reading.
// mountScreen(rootElement, { client }) -> { destroy() }

// The only wording written in the screen. Everything else on the screen comes from the service.
const HEADING = 'Latest reading';
const TAKEN_AT = 'Taken at';
const LOADING = 'Loading';
const UNAVAILABLE = 'Reading unavailable';

const has = (value) => value !== undefined && value !== null && value !== '';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (has(text)) node.textContent = String(text);
  return node;
}

function roled(node, role) {
  node.dataset.role = role;
  return node;
}

/** The time of day the reading was taken, HH:MM in the viewer's own time zone. */
function timeOfDay(takenAt) {
  const at = new Date(takenAt);
  if (Number.isNaN(at.getTime())) return String(takenAt); // not a time we can read: show what was served
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

function loadingNodes() {
  const status = el('p', 'ds-text ds-status', LOADING);
  status.setAttribute('role', 'status');
  return [status];
}

function unavailableNodes() {
  const alert = roled(el('p', 'ds-alert ds-alert--caution', UNAVAILABLE), 'unavailable');
  alert.setAttribute('role', 'alert');
  return [alert];
}

function readyNodes(answer) {
  const reading = answer || {};
  const nodes = [];

  if (has(reading.systolic) && has(reading.diastolic)) {
    const readback = el('p', 'ds-readback');
    readback.append(roled(el('span', '', `${reading.systolic}/${reading.diastolic}`), 'reading'));
    if (has(reading.unit)) {
      readback.append(' ', roled(el('span', 'ds-readback__unit', reading.unit), 'unit'));
    }
    nodes.push(readback);
  }

  if (has(reading.takenAt)) {
    const line = el('p', 'ds-text ds-text--muted', `${TAKEN_AT} `);
    line.append(roled(el('span', '', timeOfDay(reading.takenAt)), 'taken-at'));
    nodes.push(line);
  }

  // The clinical content and its note, as served. The note sits under the content.
  if (has(reading.message) || has(reading.messageNote)) {
    const content = el('div', 'ds-stack ds-stack--tight');
    if (has(reading.message)) {
      content.append(roled(el('p', 'ds-text', reading.message), 'message'));
    }
    if (has(reading.messageNote)) {
      content.append(roled(el('p', 'ds-text ds-text--small ds-text--muted', reading.messageNote), 'content-note'));
    }
    nodes.push(content);
  }

  return nodes;
}

export function mountScreen(rootElement, { client }) {
  const screen = el('div', 'ds-screen');
  screen.dataset.screen = 'reading';
  const stack = el('div', 'ds-stack');
  screen.append(stack);

  const show = (state, nodes) => {
    screen.dataset.state = state;
    stack.replaceChildren(el('h1', 'ds-heading', HEADING), ...nodes);
  };

  show('loading', loadingNodes());
  rootElement.append(screen);

  let mounted = true;
  client.getLatestReading().then(
    (answer) => { if (mounted) show('ready', readyNodes(answer)); },
    () => { if (mounted) show('unavailable', unavailableNodes()); },
  );

  return {
    destroy() {
      mounted = false;
      screen.remove();
    },
  };
}
