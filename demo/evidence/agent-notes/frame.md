# Frame agent notes

Agent: frame (Claude Code). Owns `index.html`, `frame/` and this file. These are an agent's notes on its own work, not a review.

## 17 Dec 2026, third version: the one-screen slice

Earlier versions (a two-row chart and a 13-requirement slice) are in git history, last at b30cdab.

### What I built
- `index.html`: title and line as given; "Run" and "Run with a bad request", a Skip button during a run, one status line;
  five boxes in a row (Requirements, Standards, Agent build, Tests, Release record) with arrows and a faint revise loop
  from Tests back to Agent build; a dashed output container (Screen, Platform API, Readings service); one panel; the footer.
- `frame/main.js`: boxes, arrows, a small reducer from run events to box status lines, replay, the at-rest view.
- `frame/panels.js`: the eight panels, all from files. `frame/data.js`: loading and run choice. `frame/run-source.js`:
  the event adapter and player from the previous version, trimmed (replay squeezed to about 40 seconds; `?live=<url>`).
- `frame/dev-stubs/`: a stub `screen.js`, a copy of the flow page with adjusted import paths, and two stub runs. Used
  only with `?stubs=1`, which shows a "Stub data. Not a run." banner.
- Removed: chart.js, run-view.js, build.js, live.js, thread.js, the old stubs and the live stub server.

### Traceability (spec 0.2.0)
- Requirements panel: the spec's `traceability.rule` at the top, then per criterion the test id, the example (the
  service answer it sets up, compact), what is expected, and the result from the run shown. Expected, observed and any
  run-time `variation` open from the result.
- Release record: each evidence row shows requirement id and statement, criterion id and text, test id, example,
  expected, observed, the variation when present, the snapshot and the result. Header has the spec version; when a
  commit is null it shows file fingerprints (first 8 characters of each sha256).
- Criterion ids are drawn in the same colour in Requirements, Tests and the Release record. A test id in Tests or the
  Release record is a button that opens Requirements on that requirement with the criterion row marked.

### How a run is shown
- "Run" plays the newest run without a `request`, "Run with a bad request" the newest with one; live mode before dry run.
- At load the newest clean run is folded in silently, so every box has data and nothing is lit. With no run, the page
  reads `evidence/latest/`; with neither, Tests and Release record say "Not run".
- Status lines: Requirements "N read" when the spec is read; Standards "N loaded" (rows of the DoD table, once that file
  is read) and "N sent back" (hook blocks plus build-check feedback); Agent build "N file"; Tests "4/4, DoD 4/4" or
  ", guard flagged"; Release record "Written, unsigned"; Screen "Built"; Readings service "Pretend".
- Status line truth: "Dry run: scripted, no model, guard stub" during a replay; "Dry run, guard stub" at rest; "Live"; "Stub".

### Decisions and mismatches
1. **The run's own `flow/` copy cannot load where it is.** Its `index.html` and `main.js` use `../design-system/` and
   `../platform/`, which do not exist inside `evidence/runs/<id>/`. The Screen panel checks for them and otherwise shows
   `flow/index.html` (the current build), and the panel's source line names which one. For the lead: the runner could
   copy or link those folders, or the page could serve the run's `screen.js` through the main flow page by a query
   parameter (that needs a change to `flow/main.js`, a controlled input).
2. **Done-gate counts** sit under `data.tests` and the guard under `data.intendedUse` in the real runs; the adapter
   reads both shapes. `intended_use` and `release_record` events are read or ignored as needed.
3. **The bad-request dry run has no hook block or send-back**; only the clean run does. The "hook send-back" screenshots
   are from the clean run.
4. **When a record row has no `example`**, the row says "not in the record" rather than borrowing it from the spec. The
   re-recorded runs (a76a1b6) carry `example` and `variation`, and both show.
5. The output container's "Output" heading is screen-reader only, to keep the word count under 40.
6. A live run has no run folder, so its Tests and Release panels have no files to read and say so.
7. The console shows 404s for the HEAD checks of a run copy that is not loadable. The page copes.

### Checked
- Words on the home screen outside title, line and footer: 39 with the real runs.
- axe-core (WCAG 2.0 to 2.2 A, AA, best practice; iframe excluded): no violations at load, on all eight panels with
  disclosures open, mid-run (send-back, guard flagged) and at the end, at 1440 by 900 and 1280 by 720.
- Keyboard: boxes, panel, test-id links and evidence disclosures in order; Enter opens, Escape closes and returns focus;
  arrow keys move between requirement tabs. Reduced motion: no animation, same states. Live source against a local stub
  server; a non-local live address is refused. 390 wide stacks.
