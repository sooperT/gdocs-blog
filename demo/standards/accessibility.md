# Accessibility standard

Owner: see OWNERS.md. Version 0.1.1.

The standard is WCAG 2.2 level AA, as published by the W3C: https://www.w3.org/TR/WCAG22/

It applies to the health flow and to the frame around it.

## What is checked automatically

`DOD-A11Y` runs axe-core (vendored, no network) against every state of the screen, with the rule tags
`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`. Any violation fails the check.

Automated tools find only part of WCAG. A pass here does not mean the flow conforms.

## What is checked by a person

The rest of WCAG needs a person with a keyboard and a screen reader. That is part of the human review.

## Rules for agents

1. The screen has one `h1`.
2. Every control has an accessible name that says what it does. A phone link's name includes the number.
3. Messages that appear without a screen change (busy, errors, confirmations) are in a live region: `role="status"` for progress, `role="alert"` for errors and urgent messages.
4. Nothing depends on colour alone, on hover, or on a time limit.
5. All functions work with a keyboard, in a sensible order, with a visible focus indicator.
6. Controls are at least 44 by 44 CSS pixels. (WCAG 2.2 AA asks for 24; the design system sets 44.)
7. The page has `lang="en"`, a `<title>`, and a `<main>` landmark.
8. Content reflows at 320 CSS pixels wide and survives 200% text zoom.
