# Build agent notes

DRY RUN. Written by a scripted step of tools/run-build.mjs, not by a model.

- Wrote flow/screen.js from the spec: ready, unavailable and loading states.
- The clinical content and its note are shown as the service serves them. The screen writes neither.
- Used ds-alert--caution for unavailable, as design-system rule 8 says.
- No problems found in the inputs.
