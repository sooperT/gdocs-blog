# Design system rules for agents

Owner: see OWNERS.md. Version 0.2.0. Changes to this file go through review.

These rules apply to everything inside the flow root (`.ds-root`). A hook and the check `DOD-DS` enforce them.

1. Use only the classes listed in `manifest.json`. Do not invent classes, and do not add any other class for styling or scripting. Use `data-*` attributes for hooks.
2. No `style` attributes. No `<style>` elements. No stylesheet other than `tokens.css` and `components.css`.
3. Do not set styles from JavaScript (`element.style`, CSSOM). Show and hide by adding and removing elements, or with the `hidden` attribute.
4. Colours and fonts come from the tokens only. If a design needs something the system does not have, stop and write the request in your agent notes. Do not work around it.
5. One `h1` per screen, class `ds-heading`.
6. Buttons that do something are `<button type="button" class="ds-button">`. Navigation and phone calls are `<a class="ds-button">` or `<a class="ds-link">`. Phone numbers are `tel:` links.
7. The single most important action on a screen is the only un-modified or `--urgent` button. Other actions use `--secondary` or `ds-link`.
8. Alerts: `ds-alert--caution` for the unavailable state. Do not use `--urgent` or `--success` on this screen: it does not interpret the reading. Never signal by colour alone.
9. Wording: plain English, short sentences, sentence case, no exclamation marks. Clinical wording is never written in the front end; it is shown as the platform gives it.
10. Layout is one column, `ds-screen` then `ds-stack`. It must work at 320 CSS pixels wide without horizontal scrolling.
