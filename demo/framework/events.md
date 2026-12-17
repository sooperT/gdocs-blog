# Run logs: format

A build run writes two JSON Lines files under `evidence/runs/<run-id>/`. One JSON object per line, UTF-8, appended as
things happen, so a front end can stream a run by tailing the file or replay it afterwards by reading it in order.

## `hooks.jsonl`: one line per hook decision

Written by the hook scripts in `hooks/` (path from `GUARD_LOG`).

| Field | Type | Meaning |
|---|---|---|
| `ts` | string | ISO 8601 time the hook decided |
| `hook` | string | `session-start`, `path-guard`, `command-guard`, `build-check` or `done-gate` |
| `event` | string | Claude Code hook event: `SessionStart`, `PreToolUse`, `PostToolUse`, `Stop` |
| `tool` | string or null | tool the decision is about: `Write`, `Edit`, `MultiEdit`, `NotebookEdit`, `Bash` |
| `target` | string or null | repository-relative path, or the part of the command that decided it |
| `decision` | string | `allow`, `block` (the action was refused, or the stop was refused) or `feedback` (the write happened; findings were sent back to the agent) |
| `rule` | string or null | the written rule it enforces, for example `AGENTS.md rule 1`, `design-system/rules.md rule 3`, `CLAUDE.md rule 5` |
| `message` | string | what the agent was told, in one or two sentences |
| `part` | string, optional | done gate only: which part decided. `tests`, `definition of done`, `intended-use`, `build-check`, `notes`, `commit`, or `all` |
| `outcome` | string, optional | done gate only: `pass`, `fail` (sent back), `capped` (cap reached, stop allowed, run failed) or `iu-not-checked` (tests pass, guard `not-run` or `error`: allowed to stop, never a pass) |
| `data` | object, optional | session start: `specId`, `specVersion`, `commit`, `branch`, `inputs`. Done gate: `attempt`, `cap`, `stopHookActive`, `tests` (`passed`, `failed`, `total`, `failedIds`, `exitCode`, `durationMs`), `intendedUse` (`status`, `mode`, `model`, `exitCode`, `reason`) |
| `session_id` | string, optional | Claude Code session id |

The build check writes one `feedback` line per rule broken in a file, so counting lines by `rule` counts rules broken.

## `events.jsonl`: the whole run

Written by `tools/run-build.mjs`. Every line has:

| Field | Type | Meaning |
|---|---|---|
| `seq` | integer | 1, 2, 3 ... in write order |
| `ts` | string | ISO 8601 time the runner wrote the line |
| `t` | integer | milliseconds since the run started (for a replay timeline) |
| `type` | string | one of the types below |

Types and their own fields:

| `type` | When | Fields |
|---|---|---|
| `run_start` | first line | `run_id`, `mode` (`live` or `dry-run`), `script` (dry run), `variant` (spec variant id or null), `request` (text or null), `guard` (`stub: ...` or `model: ...`), `demo_commit` (null unless the demo folder is its own git repository), `workspace_baseline`, `start_commit` (short-lived workspace ids), `uncommitted_check`, `note` |
| `session` | session starts | `session_id`, `model`, `tools`, `permission_mode`, `cwd` (live); `note` (dry run) |
| `agent_start` | live only | `command` (the claude command line, prompt elided) |
| `assistant_text` | the agent writes text | `text`; `scripted: true` in a dry run; `parent_tool_use_id` (live, subagents) |
| `tool_call` | the agent calls a tool | `tool_use_id`, `tool`, `summary` (path or first line of command), `input` (strings over 4000 characters are cut, with `<field>_truncated` giving the full length); `scripted: true` in a dry run |
| `tool_result` | the tool answers | `tool_use_id`, `tool`, `is_error`, `text` (first 4000 characters). A call refused by a hook is a `tool_result` with `is_error: true` and the hook's message |
| `hook` | a hook decided | every field of the `hooks.jsonl` line, with the hook's own time as `hook_ts` |
| `hook_feedback` | dry run: a PostToolUse hook sent findings back | `tool_use_id`, `reason` |
| `hook_runtime` | live: Claude Code's own hook lifecycle events (`--include-hook-events`) | `subtype`, `hook_event`, `hook_name`, `exit_code`, `outcome`, `output` |
| `stop_attempt`, `stop_blocked`, `stop_allowed` | dry run: the scripted agent tries to finish | `stop_hook_active`; `reason` on `stop_blocked`. In a live run the same moments show as `hook` lines from `done-gate` |
| `usage` | live: token usage of one model message | `usage` |
| `result` | live: Claude Code's final result message | `subtype`, `is_error`, `num_turns`, `duration_ms`, `duration_api_ms`, `total_cost_usd`, `usage`, `permission_denials`, `text` |
| `system`, `other`, `raw` | live: stream messages the runner does not map | `subtype`, `raw` or `text` |
| `agent_stderr`, `agent_end` | live: the claude process ended | `text`; `exit_code` |
| `note`, `runner_error` | the runner itself | `note`; `message` |
| `runner_tests`, `runner_guard` | only if the agent ended without a final gate decision: the runner ran the tools once more | `exit_code` |
| `test` | after the agent ended, one per result in `test-results.json` | `id`, `kind` (`requirement` or `dod`), `status`, `expected`, `observed`, `message`, `snapshot` |
| `intended_use` | after the tests | `status`, `mode` (`model` or `stub`), `model`, `reason`, `findings` |
| `release_record` | after `tools/write-release-record.mjs` | `written`, `request`, `released`; or `written: false` and `note` |
| `run_end` | last line | `outcome` (`pass`; `pass-stub-guard` when the guard was a stub, as in the dry runs; `fail`; or `intended-use-not-checked`), `duration_ms`, `tests`, `intended_use`, `note` |

## `summary.json`

`runId`, `mode`, `script`, `variant` (null, or `{ id, criterionId, label, file }`), `request`, `note`, `startedAt`, `finishedAt`, `durationMs`,
`demo` (`ownGitRepository`, `commit`, `uncommittedCheck`), `workspace` (`baselineCommit`, `startCommit`, `buildCommit`,
`note`: these ids belong to a temporary repository that is deleted after the run), `inputs` (`[{ path, sha256 }]` for
every controlled input), `build` (`files: [{ path, sha256 }]` for `flow/screen.js`), `model`, `guard`, `turns`, `costUsd`, `usage`, `agentResult`, `hooks` (`decisions`, `blocksByRule`,
`feedbackByRule`, `doneGate` per stop attempt), `tests`, `intendedUse` (`not-run` when the gate never reached the guard because
the tests failed), `commits`, `outcome`, `releaseRecord`.

In a dry run, `turns` counts scripted steps and `costUsd` is 0 because no model was called.

## The run folder and the index

`evidence/runs/<run-id>/` holds `events.jsonl`, `hooks.jsonl`, `summary.json`, `test-results.json` and `snapshots/`
(from `tools/run-tests.mjs`), `intended-use.json` (from `tools/intended-use-guard.mjs`), `release-record.json` (from
`tools/write-release-record.mjs`), `flow/` (the built screen and the starter files), `build-notes.md`,
`done-gate-state.json`, and for a dry run a `README.md` saying it is scripted.

`evidence/runs/index.json`: `{ runs: [{ id, mode, variant, request, startedAt, finishedAt, outcome }] }`, newest first.
`variant` is null for the spec as written; the page plays the newest run whose variant matches the criterion's drop-down.
