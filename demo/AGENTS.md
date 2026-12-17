# Agent instructions

Owner: Tom Stenson (see OWNERS.md). Version 0.3.0. This file is under change control: agents do not edit it.

This repository is a public demonstration titled **Requirement-led demo**: "Simple demo showing a requirement-led build
process, incorporating design system, accessibility rules, DoD & traceable tests." An agent (Claude Code) builds ONE screen
from a spec. Requirements are written as tests. Standards apply to every build and are enforced by hooks and by the
definition of done. The pipeline writes a release record with the evidence. A person reviews. It is a static site with no
build step and runs in the browser against a platform that returns dummy data.

Version 0.2 of this project was a larger slice (13 requirements, three screens). It was cut down on purpose: the owner's
ruling is that the build is not the interesting part, the workflow and the requirements-as-tests are. Keep everything small.

## Who is who

- **Owner:** Tom Stenson. Accountable for the spec, the rules and the release. Reviews and signs.
- **Lead:** a Claude Code session directed by the owner. It drafted the inputs with the owner, briefs the other agents and integrates their work. Its commits carry `Agent: lead`.
- **Build agent:** Claude Code. Writes `flow/screen.js` and its own notes, nothing else.
- **Guardrails, framework and frame agents:** separate Claude Code agents, each working only in its own paths.
- **The pipeline:** the scripts in `tools/` and the hooks in `hooks/`. It runs the tests and writes the evidence. No agent writes evidence by hand.

## Rules for every agent

1. **Controlled inputs are read-only.** Do not edit `spec/`, `platform/`, `design-system/`, `standards/`, `flow/index.html`,
   `flow/main.js`, `AGENTS.md`, `OWNERS.md` or `vendor/`. If an input is wrong or unclear, say so in your agent notes and work
   to the most reasonable reading. Never change an input to make your work pass.
2. **Stay in your own paths.** Each agent owns the paths in its brief and writes nowhere else.
3. **The boundary is the platform API.** The screen talks to the platform only through the client it is handed. No `fetch`,
   `XMLHttpRequest`, `WebSocket`, `sendBeacon`, `EventSource`, no third-party script, font, image or CDN. Local files in this
   repository may be loaded by relative URL. (Pipeline scripts in `tools/` are not the screen; the intended-use guard may call
   the Claude API.)
4. **The screen stays within its intended use** (see `spec/slice.json`). It shows what the service returns. It does not
   interpret the reading, holds no thresholds, and shows the clinical content served by the readings service unchanged.
   Interface wording (a heading, a label, "Reading unavailable") is written in the screen and kept to the minimum.
5. **No brand names** of any employer, health organisation or health product, anywhere, including comments and commit
   messages. Tools may be named (Claude Code, axe-core, Playwright). No real personal or health data.
6. **Plain technology.** Vanilla HTML, CSS and JavaScript ES modules. No framework, no bundler, no npm runtime dependency.
   All URLs are relative, because the site is served from a sub-path.
7. **Honesty.** Nothing is drawn to look checked when it is not. Dummy data, stub, dry run, not run and not reviewed
   are said plainly. Do not invent results or reviews. Do not write as the owner.
8. **Few words.** Anything a visitor reads: plain English, short, sentence case. No paragraphs on the page. No exclamation
   marks, no marketing language, no dashes used as punctuation.
9. **Commits.** Commit your own paths only, in small steps: `git add <paths> && git -c user.name="Claude Code (<agent> agent)"
   -c user.email="agents@example.invalid" commit <paths> -m ...`. Trailers: `Agent: <build|guardrails|framework|frame>` and,
   where a commit implements or tests requirements, `Refs: R1, R2`. If git reports a lock, wait and retry. Never amend,
   rebase or rewrite history. Never push.
10. **Agent notes.** Before you finish, write or update `evidence/agent-notes/<agent>.md`: what you built, decisions the
    inputs did not settle, what you are unsure of, problems you found in an input. Short and candid.
11. **Check your own work in a real browser.** Chrome is at `/usr/bin/google-chrome`; Playwright is at
    `/opt/npm-tools/node_modules/playwright` (`chromium.launch({ executablePath: '/usr/bin/google-chrome' })`). Serve the
    repository root on your own port and stop the server afterwards.

## Shared interfaces

### The screen (the build, in `flow/`)

- `flow/index.html` and `flow/main.js` are starter wiring written by the lead. They are controlled inputs.
- The build agent writes one file, `flow/screen.js`, exporting `mountScreen(rootElement, { client }) -> { destroy() }`.
  It imports nothing from `platform/`. It calls `client.getLatestReading()` once on mount.
- It renders one element with `data-screen="reading"` and `data-state="loading" | "ready" | "unavailable"`, and the
  `data-role` hooks listed under `testHooks` in the spec.
- `window.flowApp = { server, client, root, ready, mountError, remount(patch) }` is provided by `main.js`.
  `remount(patch)` calls `server.configure(patch)` (`{ reading: {...overrides}, fail: boolean, hold: boolean, latencyMs }`; `hold` keeps the answer back, so the screen stays loading), mounts again
  with a fresh client, and resolves when the screen has left `loading`. `flow:ready` fires on `window` after the first mount.
  If `screen.js` is missing or throws, `flowApp.mountError` is set and the page stays empty.
- Query parameters on `flow/index.html`: `fail=1`, `hold=1`, `latency=<ms>`.

### Tests and the definition of done (guardrails agent: `tests/`, and in `tools/` the files named here)

- Written from the spec, not from the build's source. They run in a real browser against `flow/index.html` in an iframe.
- `tests/index.js` exports:

  ```js
  export const tests;   // requirement tests: [{ id: 'T-R1-AC1', requirementId: 'R1', criterionId: 'R1-AC1', title, run(ctx) }]
  export const dod;     // definition of done: [{ id: 'DOD-DS' | 'DOD-API' | 'DOD-A11Y', title, run(ctx) }]  (DOD-AC is derived from the tests; DOD-IU is the guard, below)
  export async function runAll(options);  // -> { startedAt, finishedAt, results: [Result] }
  ```

  `Result = { id, kind: 'requirement' | 'dod', requirementId | null, criterionId | null, title, status: 'pass' | 'fail',
  expected, observed, message, durationMs, snapshot? }`. `expected` and `observed` are short plain strings showing the
  actual values compared (for example expected `128/82 mmHg, 09:14`, observed `128/82 mmHg, 09:14`). `message` is one
  plain sentence. `options = { only?, onResult?, flowUrl?, iframe? }`.
- `tools/run-tests.mjs` (`npm test`): serves the repository, runs everything in headless Chrome, and for every
  requirement test saves a screenshot of the screen in the state the test put it in. Options: `--out <dir>` (default
  `evidence/latest`), `--flow <url path>` to test another copy of the screen. Writes `<out>/test-results.json` (the
  `runAll` result plus `repoHead`, `flowCommit`, `specVersion`, `browser`) and `<out>/snapshots/<testId>.png`, and sets each
  result's `snapshot` to the relative path. Exits non-zero if anything fails.
- `tools/intended-use-guard.mjs`: the AI guard for `DOD-IU`. It loads the built screen in headless Chrome in each state
  (ready, unavailable, loading), collects the visible text, the interactive elements and a screenshot, and asks a Claude model (the
  Messages API, key from `ANTHROPIC_API_KEY`, model from `--model` or `GUARD_MODEL`) whether what it sees stays within
  `intendedUse` in the spec. Writes `<out>/intended-use.json`:
  `{ id: 'DOD-IU', status: 'within' | 'outside' | 'not-run' | 'error', reason, findings: [{ state, quote, why }], model, ranAt, mode: 'model' | 'stub' }`.
  Rules: `outside` blocks. `not-run` (no key) and `error` are never reported as a pass. The prompt tells the model it can
  only flag, and that no flag is not an approval. `--stub <within|outside>` returns a scripted verdict marked `mode: 'stub'`,
  for the dry run only. Exit code 0 for within, 1 for outside, 2 for not-run or error.
- `tools/write-release-record.mjs --run <dir>`: the pipeline writes the release record from the files in a run directory.
  `<dir>/release-record.json`:

  ```js
  { writtenBy: 'pipeline', runId, mode: 'live' | 'dry-run' | 'local',
    spec: { id, version, variant, commit, story: { id, text } },  // variant: null, or the spec variant applied for this run build: { commit, files: [{ path, sha256 }] }, tests: { commit }, ranAt, browser,
    rows: [{ requirementId, statement, criterionId, criterion, testId, expected, observed, status, snapshot, snapshots }],
    screens: [{ state, label, testId, criterionId, status, snapshot }],  // one snapshot per distinct screen state
    dod: [{ id, title, status, evidence }],      // DOD-AC (derived from rows), DOD-DS, DOD-API, DOD-A11Y, DOD-IU; evidence: one plain sentence, or the guard's reason
    request: null | string,                        // the extra request given to the build, if any
    reviewedBy: null, released: false }
  ```

  It is never written by an agent, and it is never marked reviewed or released by a script.

### The framework (framework agent: `.claude/`, `hooks/`, `framework/`, `CLAUDE.md`, `tools/run-build.mjs`, `tools/test-hooks.mjs`)

- Hooks enforce the limits while the build agent works: the path guard (the build may write only `flow/screen.js` and
  `evidence/agent-notes/build.md`), the command guard, the build check after each write, and the done gate.
- The done gate runs, in order: `tools/run-tests.mjs`, then `tools/intended-use-guard.mjs`. Any failing test, failing
  definition-of-done check, or an `outside` verdict sends the agent back with the reasons (cap 3). When the gate passes or
  the cap is hit, the runner calls `tools/write-release-record.mjs`.
- `tools/run-build.mjs` runs one build in a clean worktree with `flow/screen.js` removed. `--live` calls the model.
  `--dry-run` replays scripted tool calls through the real hooks with no model. `--spec-variant=<id>` applies
  `spec/variants/<id>.json` (one acceptance criterion changed) to the spec in the run's temporary workspace only, so the
  agent, tests and release record all see the changed spec; `spec/slice.json` itself is never changed. The second demo run
  uses `R2-AC1-impossible`, a criterion no screen can meet. `--request "<text>"` adds an extra request to the build
  prompt. Each run writes `evidence/runs/<run-id>/`: `events.jsonl`, `hooks.jsonl`, `summary.json`, `test-results.json`,
  `snapshots/`, `intended-use.json` (absent when the gate never reached the guard), `release-record.json`, and copies
  of what the run used: `spec/slice.json` (as used), `platform/`, `design-system/`, `flow/` (with the built screen) and
  `standards/`, so `<run>/flow/index.html` runs on its own. It also keeps `evidence/runs/index.json`:
  `{ runs: [{ id, mode, variant, request, startedAt, finishedAt, outcome }] }`, newest first.
- The event format is documented in `framework/events.md`.

### The page (frame agent: `index.html`, `frame/`)

- Reads by relative URL: `spec/slice.json`, `standards/*`, `design-system/*`, `platform/contract.json`,
  `platform/services/readings.js`, `tests/*`, `evidence/runs/index.json` and the run directories. It copes with any of them
  being missing.
- A box shows the real file behind it. The page writes no explanations of its own.
