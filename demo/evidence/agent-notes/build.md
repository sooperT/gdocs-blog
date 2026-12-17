# Build agent notes

Agent: build (Claude Code). Wrote `flow/screen.js` and this file, nothing else. I did not read `tests/` or `tools/`.

## What I built

`mountScreen(root, { client })` renders one `data-screen="reading"` element and calls `client.getLatestReading()` once.

- **States:** `loading`, then `ready` or `unavailable`.
- **Live regions:** two exist from the start, a `role="status"` region for loading and the reading, and a `role="alert"` region for the unavailable state. Content put in them later is announced.
- **Ready:** shows these `data-role` hooks:
  - `reading`: `systolic/diastolic`
  - `unit`: the unit as given
  - `taken-at`: a `<time>` element, 24-hour `HH:MM` in the viewer's time zone
  - `message`: the service's message, set as text, so it is unchanged and never parsed as HTML
  - `placeholder-tag`: only when `messageStatus` is exactly `placeholder`
- **Unavailable:** a caution alert saying "Reading unavailable." No reading or message elements are in the DOM.
- **Destroy:** removes the screen and ignores a late answer.

Wording I wrote: "Latest reading", "Loading your latest reading.", "Taken at", "Placeholder wording", "Reading unavailable." Nothing else: no controls, no interpretation, no advice.

## Decisions

- **Time:** taken from `getHours()` and `getMinutes()`, padded. This avoids locale and hour-cycle differences. If `takenAt` cannot be parsed, it shows "unknown" rather than a made-up time.
- **Any failed call** (503 or network error) gives `unavailable`.
- **No retry control.** The spec asks for none, and adding one would be an extra feature.

## Problems or unclear points in the inputs

- **HH:MM without a date can mislead.** A reading from days ago looks like today's. The spec asks for HH:MM only, so I followed it. Worth a decision by the owner.
- **An unknown `messageStatus`** (neither `placeholder` nor `approved`) shows no mark, because the test hook says the tag is present only for `placeholder`. Marking unknown content as placeholder would be the more honest default. That needs a spec change.
- **Accessibility rule 3** asks for live regions for messages "without a screen change". Here the first content arrives after loading on the same screen, so I used live regions for it.

## What I checked

Checked in headless Chrome through Playwright. Repository served on port 8103; the server is stopped.

- **States covered:**
  - ready;
  - `?fail=1`;
  - `remount({ fail: true })`;
  - loading, with latency set to 3000 ms;
  - `remount({ reading: {...} })` with a changed reading, the unit `mm Hg`, a time after midnight UTC, a message with extra spaces, quotes and literal `<b>` tags, and `messageStatus: 'approved'`.
- **Each was run at 390px and 320px wide, in the Copenhagen and New York time zones.**
- **Results:**
  - one call per mount;
  - one `data-screen`;
  - values on screen matched the service's answer exactly, including the message with its spaces and tags;
  - `taken-at` was 09:14 in Copenhagen and 03:14 in New York;
  - no tag when approved; nothing but the alert when unavailable.
- **Standards:**
  - axe-core with the WCAG 2.2 AA tags: no violations in any state;
  - only manifest classes and colours; system font;
  - no horizontal scroll at 320px; one h1.
- **Screenshots:** I looked at the 390px and 320px screenshots.
- **Not checked:** I did not test with a screen reader, so the live-region announcements are unverified by ear.

This build was not run under the hooks.
