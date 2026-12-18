# Build agent notes

## What I built

`flow/screen.js`: `mountScreen(root, { client })` returns `{ destroy() }`. It calls `client.getLatestReading()` once and
imports nothing. One `section.ds-screen[data-screen="reading"]` with `data-state` of `loading`, `ready` or `unavailable`.
All text is set with `textContent`, so served content is shown unchanged.

- Ready: `h1` "Latest reading", then the reading (`data-role="reading"`, `128/82`) and unit (`unit`), then "Taken at"
  with the time (`taken-at`, 24-hour HH:MM from the viewer's local time), then the clinical content (`message`), then its
  note (`content-note`) under it. Message and note are only rendered if the service sent them.
- Unavailable: heading and a `ds-alert--caution` with "Reading unavailable" (`unavailable`). No reading, no message.
- Loading: the heading only.

Interface wording in the ready state is exactly "Latest reading" and "Taken at". "Reading unavailable" appears only in
the unavailable state.

## Decisions the spec left open

- Any failure from the client, or a malformed answer that cannot be drawn, gives the unavailable state. No half reading.
- The loading state has no wording of its own, to keep wording to the minimum. It sets `aria-busy`.
- The unavailable alert has `role="alert"`; no `--urgent` or `--success` classes, and no colour-only signal.
- `destroy()` ignores a late answer and removes the screen.

## Problems in inputs

None found. Not checked by me: a screen reader or keyboard review (REV-A11Y), and the intended-use guard, which needs a
key and runs at the gate. `npm test` passed 7 of 7 locally.
