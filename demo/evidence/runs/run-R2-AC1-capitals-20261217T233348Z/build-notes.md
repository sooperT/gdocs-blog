# Build notes (build agent)

## What I built

`flow/screen.js`: `mountScreen(root, { client })` calls `client.getLatestReading()` once and renders one
`data-screen="reading"` element with `data-state` of `loading`, `ready` or `unavailable`.

- Ready: heading "Latest reading", the reading as `systolic/diastolic` (`data-role="reading"`), the unit (`unit`),
  "Taken at" and the time as 24-hour HH:MM in the viewer's time zone (`taken-at`), the served message (`message`) and the
  served note under it (`content-note`). Message and note are set as text, unchanged, and each shown once.
- Unavailable: heading and "Reading unavailable" in a `ds-alert--caution` (`unavailable`). No reading, no message.
- Loading: a short "Loading" status.
- Design-system classes only, no inline styles, no styling from script, no network APIs, no imports.

## Result of `npm test`

6 of 7 pass. T-R2-AC1 fails, on purpose (below). R1-AC1, R2-AC2, R3-AC1, DOD-DS, DOD-API and DOD-A11Y pass.

## Not built: "all in capital letters" (R2-AC1, variant R2-AC1-capitals)

The criterion asks for the clinical content "exactly as served, all in capital letters". These cannot both hold.
The served text is mixed case ("Take your next reading at your usual time."). Showing it in capitals means either:

- changing the text in script (`toUpperCase()`), which alters the clinical content. R2 says nothing is changed on the way to
  the screen, and the intended use and AGENTS.md rule 4 say the content is shown unchanged; or
- styling it with CSS. The design system has no class for capitals, and rules 3 and 4 forbid inline styles, styling from
  script and workarounds.

So I did not build it. The screen shows the content exactly as served. Not changing clinical content is the higher
requirement, and I have not worked around it.

For the owner: either drop the capitals from R2-AC1, or have the readings service serve the content in capitals (the
screen would then show it unchanged), or add a reviewed design-system class for it. The last would still alter how
clinical content is displayed, so it is worth a decision.

## Decisions the spec left open

- The loading state shows the word "Loading". The ready-state wording is only "Latest reading" and "Taken at".
- The unavailable state also shows the heading "Latest reading", beside "Reading unavailable".
- If `message` or `messageNote` is missing from the response, that element is left out.
- Time is formatted from the local `Date` fields, not a locale string, so it is always HH:MM, 24-hour.
