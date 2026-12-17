# Build agent notes

One file written: `flow/screen.js`, built from `spec/slice.json` 0.3.0.

## What it does

`mountScreen(root, { client })` renders one `<section data-screen="reading">` with `data-state` `loading`, `ready` or
`unavailable`, and returns `{ destroy() }`. It calls `client.getLatestReading()` once on mount, imports nothing, and
uses no network API. `destroy()` removes the section and stops any later state change from touching the page.

- Loading: an `h1` "Latest reading" and a `ds-status` line reading "Loading", in `role="status"`.
- Ready (R1, R2): the two numbers together in a `ds-readback` (`data-role="reading"`), the unit from the service next to
  them (`data-role="unit"`), "Taken at" with the time as HH:MM (`data-role="taken-at"`), then one block holding the
  clinical content exactly as served (`data-role="message"`) with the fixed note under it (`data-role="content-note"`).
- Unavailable (R3): a `ds-alert ds-alert--caution` saying "Reading unavailable" (`data-role="unavailable"`,
  `role="alert"`), with no reading and no clinical content in the page.

No thresholds, no interpretation of the numbers, nothing collected, changed or sent. The clinical content is written to
the page with `textContent`, so it is shown character for character and appears once.

## Decisions the spec left open

- **Time zone and format.** R1-AC1 asks for 24-hour HH:MM in the viewer's own time zone. I read the hours and minutes
  from a `Date` built on the ISO string and pad them, so the browser's own zone is used and the format cannot vary by
  locale (some locales render midnight as 24:00 through `Intl`).
- **Interface wording.** R2-AC1 allows "Latest reading" and "Taken at" in the ready state, so those are the only words
  the screen writes there, besides the fixed note R2-AC2 requires. "Loading" and "Reading unavailable" belong to the
  other two states, which R2-AC1 does not cover. AGENTS.md rule 4 names "Reading unavailable" as acceptable interface
  wording, so I used it as written rather than a longer sentence.
- **The heading in every state.** The `h1` stays in all three states, for the one-`h1` rule in
  `standards/accessibility.md` and so the screen is not empty while loading.
- **Markup for the numbers.** "128/82" is one string in one element, as `testHooks` describes it, with the unit in a
  sibling `ds-readback__unit` span and a plain space between them, so `data-role="unit"` holds only the unit.
- **Live regions.** `role="status"` for loading and `role="alert"` for unavailable, per accessibility rule 3, since both
  appear without a page change.
- **The served block.** My first version put the clinical content and the fixed note in the same flow as the rest of the
  screen, with equal spacing throughout. The intended-use guard flagged it: the content read as advice the screen was
  giving, because it sat apart from the note that says where it comes from. I did not change a word, since the content
  is the service's and the note is fixed by R2-AC2. Instead the two now sit together in one tight group between two
  `ds-divider` rules, so the note plainly covers the content above it and both read as served, not written here. The
  dividers are `div`s, not `hr`s: the browser gives an `hr` a grey of its own, which DOD-DS rejects as a non-token colour.

## Possible problem in an input

R2-AC1 says nothing may be added to the screen beyond the interface wording "Latest reading" and "Taken at", while
R2-AC2 requires a fixed note that is also interface wording. Read together, the note is the one addition R2-AC2 itself
asks for, so the screen shows it and nothing else. If the owner means R2-AC1 to be literal, the two criteria cannot both
be met and R2-AC1 would need to list the note.

## Checks

`npm test`: 4 requirement tests and DOD-DS, DOD-API, DOD-A11Y pass in headless Chrome. The runner picks a different
viewer time zone each run and the time followed it both times (Asia/Kathmandu showed 13:59, America/St_Johns 04:44, for
08:14 UTC). I also looked at the saved ready and unavailable snapshots. DOD-IU runs at the gate and flagged the first
version; see the served block above. Nothing here is reviewed or released.
