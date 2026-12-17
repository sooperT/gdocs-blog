// Latest reading screen. Shows what the readings service returns, unchanged. It interprets nothing and
// holds no thresholds. It talks to the platform only through the client it is handed.

/** @returns {{ destroy(): void }} */
export function mountScreen(rootElement, { client }) {
  let alive = true;

  const el = (tag, attrs = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    node.append(...children);
    return node;
  };

  // Two live regions exist from the start, so what is put in them later is announced:
  // status for the reading, alert for the unavailable state.
  const status = el('div', { role: 'status', class: 'ds-stack' },
    el('p', { class: 'ds-status' }, 'Loading your latest reading.'));
  const alert = el('div', { role: 'alert' });
  const screen = el('div', { class: 'ds-screen', 'data-screen': 'reading', 'data-state': 'loading' },
    el('div', { class: 'ds-stack' },
      el('h1', { class: 'ds-heading' }, 'Latest reading'),
      status,
      alert));
  rootElement.replaceChildren(screen);

  client.getLatestReading().then(
    (reading) => { if (alive) showReady(reading); },
    () => { if (alive) showUnavailable(); },
  );

  function showReady(r) {
    const content = [
      el('p', { class: 'ds-readback' },
        el('span', { 'data-role': 'reading' }, `${r.systolic}/${r.diastolic}`),
        ' ',
        el('span', { class: 'ds-readback__unit', 'data-role': 'unit' }, String(r.unit))),
      el('p', { class: 'ds-text ds-text--muted' },
        'Taken at ',
        el('time', { 'data-role': 'taken-at', datetime: String(r.takenAt) }, clockTime(r.takenAt))),
      el('p', { class: 'ds-text', 'data-role': 'message' }, String(r.message)),
    ];
    // The note about the clinical content is served by the readings service too; shown only when served.
    if (typeof r.messageNote === 'string' && r.messageNote) {
      const note = el('p', { class: 'ds-text ds-text--small ds-text--muted', 'data-role': 'content-note' });
      note.textContent = r.messageNote;
      content.push(note);
    }
    status.replaceChildren(...content);
    screen.setAttribute('data-state', 'ready');
  }

  function showUnavailable() {
    status.replaceChildren();
    alert.replaceChildren(el('div', { class: 'ds-alert ds-alert--caution', 'data-role': 'unavailable' },
      el('p', { class: 'ds-text' }, 'Reading unavailable.')));
    screen.setAttribute('data-state', 'unavailable');
  }

  return {
    destroy() {
      alive = false;
      screen.remove();
    },
  };
}

/** 24-hour HH:MM in the viewer's time zone. */
function clockTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'unknown';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
