# Build agent notes

Slice SLICE-READING-01, spec version 0.3.1. One file written: `flow/screen.js`.

## What I built

`mountScreen(root, { client })` renders one `div.ds-screen` with `data-screen="reading"` and `data-state`, holding a
`div.ds-stack`. It imports nothing and calls `client.getLatestReading()` once, on mount. `destroy()` removes the element
and makes a late answer a no-op, so a destroyed screen never renders.

Three states, each a full replace of the stack's children. `h1.ds-heading` ("Latest reading") is in all three.

- `loading`: a `ds-status` line, "Loading", with `role="status"` (accessibility rule 3, progress).
- `ready`: `p.ds-readback` with `data-role="reading"` (systolic/diastolic) and `span.ds-readback__unit`
  `data-role="unit"`; a muted line "Taken at" with `data-role="taken-at"`; then the clinical content
  `data-role="message"` and, under it, `data-role="content-note"`, in a `ds-stack--tight` group.
- `unavailable`: `p.ds-alert.ds-alert--caution` with `data-role="unavailable"`, text "Reading unavailable",
  `role="alert"`. No reading and no clinical content are rendered in this state.

Everything from the service is written with `textContent`, unchanged, once. No thresholds, no interpretation, no
advice, nothing added. The screen written wording is three strings in the ready and loading states plus the
unavailable one: "Latest reading", "Taken at", "Loading", "Reading unavailable". The first two are the
`interfaceWording` R2-AC1 lists; the other two belong to states R2-AC1 does not cover. Design-system classes only, no
inline styles, no styling from script, no network API.

## Decisions the spec left open

1. **Time formatting.** R1-AC1 asks for 24-hour HH:MM in the viewer's own time zone. I format from the parsed `Date`'s
   local hours and minutes, zero padded, rather than `Intl.DateTimeFormat`. `Intl` output varies with the runtime
   locale (12-hour clocks, non-ASCII digits), and the criterion is about the time zone, not the locale. The viewer's
   time zone is still what `Date` uses. Checked at Pacific/Chatham: 08:14Z shows as 21:59.
2. **A `takenAt` that will not parse.** Not covered by the spec. The screen shows the served value as it is, rather than
   inventing a time or dropping it. Showing what the service returns, unchanged, seemed the closer reading of R2 and of
   the intended use.
3. **Missing fields in a 200 answer.** Each part is rendered only when the service sent it, so nothing empty or
   invented appears. The contract lists all of them, so this only matters for an answer that is short of one.
4. **Wording in the loading state.** R2-AC1 constrains the ready state only. I used one word, "Loading", in a live
   region, because an empty screen tells a person nothing and the accessibility standard asks for a progress message.
5. **The heading in every state.** Accessibility rule 1 asks for one `h1` per screen, so "Latest reading" stays in the
   loading and unavailable states too. It names the screen; it is not a reading.
6. **No focus move between states.** Nothing is re-focused when loading becomes ready or unavailable. The live regions
   carry the announcement; moving focus on an automatic state change would interrupt the person.

## Problems in an input

None found. The spec, the contract and the design system agreed with each other; nothing had to be worked around, and
no request was made that would take the screen outside its intended use.

## How I checked

`npm test`: 7 of 7 passed (T-R1-AC1, T-R2-AC1, T-R2-AC2, T-R3-AC1, DOD-DS, DOD-API, DOD-A11Y), time zone
Pacific/Chatham. I also looked at the screenshots the run saved of the ready and unavailable states, taken in the real
browser at a narrow viewport. I did not drive a browser myself: the `ls` I ran to find the Chrome binary and Playwright
was refused by the command guard, so I used the run's own browser evidence instead rather than working around it.
DOD-IU is the guard's call at the gate, and REV-A11Y and REV-OWNER are a person's.
