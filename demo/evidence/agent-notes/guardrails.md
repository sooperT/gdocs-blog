# Guardrails agent notes

Slice: SLICE-READING-01 (one screen, R1 to R3). The notes for the earlier, larger slice are in git history.

## What I built

- `tests/requirements.js`: one test per acceptance criterion. Each sets values only the test knows through
  `flowApp.remount({ reading })` and returns `expected` and `observed` in plain words.
  - T-R1-AC1: reading 18/12, unit kPa, taken 2026-11-03T21:07Z. Expects the `reading`, `unit` and `taken-at` texts to be
    exactly `18/12`, `kPa` and the time as 24-hour HH:MM in the browser's time zone, in the ready state.
  - T-R2-AC1: a test message with an ampersand. `[data-role=message]` textContent (outer whitespace trimmed) must equal it
    exactly, and the message must appear once on screen.
  - T-R2-AC2: placeholder gives one `placeholder-tag` whose text says placeholder; approved gives none.
  - T-R3-AC1: `fail: true`. No `reading` or `message` element at all, an `unavailable` element saying "unavailable",
    state unavailable, and neither the default reading nor the default message anywhere on screen.
- `tests/dod.js`: DOD-DS (source scan for styling from script, live stylesheets compared with the files, classes,
  inline styles, palette colours, font), DOD-API (static scan, only `flow/main.js` may import `platform/`, exactly one
  contract call per mount, every request through the client, no other origin), DOD-A11Y (axe-core, the five tags).
  All over the ready and unavailable states.
- `tools/run-tests.mjs`, `tools/intended-use-guard.mjs`, `tools/write-release-record.mjs`, `tests/run.html`, and
  `tests/guard-selftest.mjs` (`node tests/guard-selftest.mjs`).

## Proof the tests can fail

On a fixture screen I wrote from the spec (not the build), outside git, one break at a time. Every other test still passed.

| Break | Failed | Expected | Observed |
|---|---|---|---|
| Unit written in the screen | T-R1-AC1 | 18/12 kPa, 22:07 | 18/12 mmHg, 22:07 |
| Time shown in UTC | T-R1-AC1 | 18/12 kPa, 02:52 | 18/12 kPa, 21:52 |
| Message paraphrased | T-R2-AC1 | "...take it again at 07:30." | "...measure again at 07:30." |
| Message shown twice | T-R2-AC1 | the message | the message, shown 2 times on screen |
| Placeholder mark always on | T-R2-AC2 | placeholder: a mark; approved: no mark | approved: mark "Placeholder wording" |
| Reading still shown when the service fails | T-R3-AC1 | no reading, no message | 1 reading, screen still shows "128/82" |
| A second API call | DOD-API | 1 call per mount | 2 calls on mount, in both states |
| Inline style | DOD-DS | 0 problems | inline style attribute, #333333 not in the palette |
| `fetch()` | DOD-API | nothing else | flow/screen.js line 3 uses fetch( |
| `element.style.x =` | DOD-DS | 0 problems | styling from script, line 6 |
| Image without alt | DOD-A11Y | 0 violations | image-alt (critical) |

The UTC break first passed by luck in a UTC+1 run only because the offset was a whole hour. So `npm test` now runs the
browser in `Asia/Kathmandu` (UTC+05:45; `TEST_TZ` overrides) and records `timeZone`.

## First contact

The build's `flow/screen.js` (commit `3ccc334`) already existed when I first ran the runner to check that it worked,
earlier than planned: 7 of 7 passed. I had not read `screen.js` and have not since. Final run: 7 of 7, DOD-IU not run
(no key), release record written. No test was changed after seeing the build; the only later changes were the time
zone (made because of the fixture break above) and the wording of the guard's not-run line.

## Decisions the inputs did not settle

- Hook texts are compared exactly (trimmed): `reading` must be `18/12`, `taken-at` must be `HH:MM` only, as the spec's
  `testHooks` describe them. A screen putting "Taken at" inside `taken-at` would fail.
- R2-AC2: the mark must contain the word "placeholder".
- R2-AC2 takes two snapshots (placeholder, approved). `snapshot` is the first; `snapshots` lists both.
- DOD-API requires exactly one call per mount (AGENTS.md says the screen calls once on mount).
- Release record `dod[].status`: `pass`, `fail`, `not-run`, `error`, or `stub` for a dry-run guard verdict, which is
  never shown as a pass. The record adds `missing: [...]` when inputs are absent.
- The guard sends `Authorization: Bearer <key>` and `anthropic-version: 2026-10-21`, per the current docs
  (`GUARD_AUTH=x-api-key` switches). Default model `claude-opus-5-5`, the docs' recommended default. Structured output
  through `output_config.format` (`json_schema`), and the reply is still parsed defensively.
  Docs read: https://platform.claude.com/docs/en/api/messages, .../api/messages/create, .../api/overview,
  .../about-claude/models/overview.

## Untested or unsure

- **The real model call is untested.** There is no key here. The self-test covers the request and answer handling
  against a local fake: within, outside, fenced JSON, malformed text, unknown status, HTTP 500, timeout, no key, stubs.
- Node's `fetch` does not use `HTTPS_PROXY`. Behind a proxy the guard would report an error, not a pass.
- Whether the model judges well is a separate question no test here answers.
- `package.json` still has `"evidence": "node tools/build-evidence.mjs"`, which I deleted. I may edit only `test`; the lead should remove it.
- `tools/run-build.mjs` copies `evidence/test-results.json`; the runner now writes `evidence/latest/` unless given `--out`.
  That is the framework agent's to adapt.

## Spec as the single source, and portability (17 December 2026)

**Tests run from the spec (0.2.0).** `tests/index.js` builds the requirement tests from `spec/slice.json`: one per
acceptance criterion, with the test id, requirement id, criterion id, title (the criterion's "then"), the service
example and the expectation all taken from the criterion's `test`. `tests/requirements.js` now holds only the
checking logic keyed by criterion id. A criterion with no `test` in the spec, or no check, becomes a failing
"No test for this criterion" result. No test can exist that the spec does not name. If a criterion's `expect`
disagrees with its own `example` (for example `reading` not equal to systolic/diastolic), the test fails.

**A second example made at run time.** Each test also runs a variation the spec does not contain: a random reading,
unit and time (R1); a random message (R2-AC1); a random message with the two statuses in the other order (R2-AC2); a
failing service holding a random reading and message that must not leak through (R3). The test fails if either
fails. The result carries `variation: { example, expected, observed, status }`.

**Release record.** Each row now has: `requirementId`, `statement`, `criterionId`, `criterion`, `testId`, `example`
(from the spec), `expected`, `observed`, `snapshot`, `variation`, `status` (from the run). The record has `spec.sha256`,
`tests.sha256`, `build.sha256`, `testedHashes` (what the tests ran against), `consistent`, and `inconsistencies` when
the spec or screen hashes, or the spec version, differ from the test run's.

**Breaks, on a fixture screen of my own:**

| Break | Failed | What the result says |
|---|---|---|
| Reading text hard-coded to the spec's 18/12 | T-R1-AC1 | spec example passed; variation expected 176/94 mmHg, observed 18/12 mmHg |
| Message hard-coded to the spec's example | T-R2-AC1 | spec example passed; variation expected the run-time message, observed the default |
| Unit written in the screen | T-R1-AC1 | expected 18/12 kPa, observed 18/12 mmHg; variation failed too |
| Criterion R3-AC2 added to a copy of the spec with no test | T-R3-AC2 | "No test for this criterion: the spec gives this criterion no test"; release row status fail |
| Spec changed after the tests ran | release record | consistent false: spec sha256 mismatch |

**Portability.** Playwright is found from `PLAYWRIGHT_PATH`, then this folder's own `node_modules`
(`playwright-core`, added as a devDependency, or `playwright`), then the sandbox copy. Chrome from `CHROME_PATH`,
then the usual macOS and Linux places; otherwise one sentence says what to install or set. Git facts are used only
when the demo folder is its own git root; otherwise `repoHead`, `flowCommit` and the spec, tests and build commits are
null, `gitNote` says why, and the sha256 hashes identify the files. A path with uncommitted changes is recorded as
`uncommitted`. Tested as is, and as a copy without `.git` inside a scratch outer repository (and with no git at
all): no crash, nulls and note as described, nothing written outside the demo folder (the guard self-test's scratch
output moved inside `tests/`, removed after). The framework's `summary.json` hashes are copied as `runHashes` if
present.
