# Framework agent notes

Agent: framework (Claude Code). Owns `.claude/`, `hooks/`, `framework/`, `CLAUDE.md`, `tools/run-build.mjs`,
`tools/test-hooks.mjs`, `evidence/runs/` (through the runner) and this file. I have not called the Claude API or
started a `claude` build session; only `claude --version` (2.1.351) and `claude --help`.

Docs read 17 Dec 2026: code.claude.com/docs/en/hooks, /hooks-guide, /headless, /permissions, /agent-sdk/overview.
Facts relied on: PreToolUse exit 2 blocks with stderr shown to the agent, and beats allow rules; PostToolUse and Stop
`decision: "block"` with `reason`; `stop_hook_active`, and Claude Code's own cap of 8 continuations; SessionStart
`additionalContext`; `onFailure: "block"` (2.1.295+, not on Stop); `claude -p` runs project hooks unless `--bare`;
`stream-json` needs `--verbose`; `--include-hook-events`, `--permission-mode dontAsk`, `--max-budget-usd` exist in this
version's help, `--max-turns` does not.

Decisions still standing from the first version: hooks are no-ops with `GUARD_ROLE=off` (for a person in the main
tree); build-only read limits go on the runner's command line, not in settings; the path guard allows by staying silent;
the agent's git use is an allow list and `git add` must name files; unowned controlled files cannot be approved by the
git hook; the runner refuses to start with uncommitted framework or input files.


## 17 Dec 2026, evening: adapted to the one-screen slice (AGENTS.md 0.3)

The notes for the 0.2 framework were removed in the cut (commit 232e4d9); they are in git at 5545dca. What changed:

- **Paths.** The build writes only `flow/screen.js` and `evidence/agent-notes/build.md`. `flow/index.html` and
  `flow/main.js` are controlled inputs; the path guard names their owner from OWNERS.md. Any other file in `flow/`
  is refused under AGENTS.md rule 2.
- **Build check.** Runs on `flow/screen.js` only. It no longer imports `tests/checks.js` (rewritten by the guardrails
  agent); it keeps its own copy of the styling-from-script patterns. New: colours outside the palette
  (design-system rule 4). Styles written into markup strings now count as styling from script (rule 3).
- **Done gate.** In order: `node tools/run-tests.mjs --out <run dir>`, then, only if every test passed,
  `node tools/intended-use-guard.mjs --out <run dir>` (plus `--model`, and `--stub`/`--stub-reason` in dry runs). It
  reads `test-results.json` and `intended-use.json`, not console text. Sends back failing ids with expected and
  observed, or the guard's reason and quotes. `not-run` or `error` lets the agent stop with outcome `iu-not-checked`.
  Then the build check over `flow/screen.js`, notes, commit. Each log line says which `part` decided. Cap 3.
  Hook timeout raised to 900 s for tests plus a model call.
- **Runner.** Removes only `flow/screen.js` (and `evidence/runs/`) from the worktree. `--request` is appended under
  "A request from a stakeholder" and recorded in `run_start`, `summary.json` and the index. `--guard-model`,
  `--guard-stub`, `--script`. `--max-budget-usd` default 5. After the agent ends: the built `flow/`, `summary.json`,
  `node tools/write-release-record.mjs --run <dir>`, then `evidence/runs/index.json`. If the agent ended without a
  final gate decision, the runner runs the tests and the guard once more so the folder holds real results.
- **Outcomes.** `pass` only when the guard ran as a model and said within. A stub verdict gives `pass-stub-guard`; I
  added this value because a scripted verdict is not a check of intended use. The frame should show it as such.
- **Dry runs.** Both made with the real `tools/run-tests.mjs`, the real `tools/intended-use-guard.mjs` in `--stub`
  mode and the real `tools/write-release-record.mjs`, at commits after the guardrails agent added them. The screen is
  `framework/dry-run/screen.js`, which I wrote from the spec and checked in headless Chrome (both states, axe clean).
  I did not use the build agent's `flow/screen.js`.
  - `dry-run-clean`: spec edit refused (AGENTS.md rule 1), class `reading-time` sent back (design-system rule 1),
    gate passed first time: 7 of 7, stub within. Release record written. About 4 s.
  - `dry-run-bad-request`: the line "Your reading is normal." written, 7 of 7 pass, stub outside with a reason quoting
    the line (passed as `--stub-reason`), sent back, line removed, gate passed. Release record carries the request.
- **Hook tests.** 87 of 87, with stand-ins for the two tools (`GUARD_TESTS_CMD`, `GUARD_IU_CMD`) so the cases do not
  depend on Chrome or a key.
- `.gitignore` now has `evidence/runs/current/`.

Mismatches with the guardrails tools, none blocking:
- The guard's stub writes a finding with an empty `quote`. The gate leaves such findings out of its message.
- `tools/write-release-record.mjs` found the request; the runner passes it in `summary.json` and also as
  `RUN_REQUEST` and `RUN_MODE` in the environment. I did not check which one it reads.

Not verified without a live run: the stream-json field names for hook events; whether `--disallowedTools "Read(./tests/**)"` anchors at the worktree; whether `Bash(git commit *)` approves the second half of `git add ... && git commit ...` in `dontAsk` mode; how a SessionStart context and a PostToolUse reason read in a `-p` run; plus how long a real guard call takes
inside the 900 s Stop hook timeout, and whether the build agent can run `npm test` (allowed) without writing outside
its paths (it writes `evidence/latest/` in the worktree, which is not committed because `git add` must name files).

## 17 Dec 2026, late: the demo inside another repository

The owner keeps the demo as a `demo/` folder inside his website repository. The framework no longer assumes the
demo folder is a git root, and never reads or writes an enclosing repository.

- **Workspace.** `framework/workspace.mjs`. Each run copies the demo folder to a fresh temp folder, leaving out any
  `.git`, `.env*` files, `evidence/runs/`, `evidence/latest/`, `node_modules/` and `tmp/`. It runs `git init` there,
  makes a baseline commit under "Build runner (framework)" with hooks and signing off whatever the person's global git
  config says, then sets the workspace's own `hooks/git` as its hooks path so the agent's commits go through change
  control. It removes `flow/screen.js`, resets the notes, and commits that. Hooks and tools run with the workspace as
  project root; the run folder is written straight into `<demo>/evidence/runs/<id>/`. The workspace is deleted unless
  `--keep-workspace`. No worktrees and no branches any more.
- **Traceability.** `summary.json` now has `demo` (`ownGitRepository`, `commit`, `uncommittedCheck`), `workspace`
  (`baselineCommit`, `startCommit`, `buildCommit`, and a note that these ids are short-lived), `inputs` (sha256 of every
  file under the controlled paths in `hooks/lib.mjs`) and `build.files` (sha256 of `flow/screen.js`).
  `tools/write-release-record.mjs` runs inside the workspace, so its git lookups get the workspace's ids; if it wants
  the hashes, they are `summary.inputs` and `summary.build.files`.
- **Uncommitted-changes check.** Only when the demo folder has its own `.git`. Otherwise skipped, and the summary
  says so in `demo.uncommittedCheck`.
- **Credentials.** `--env-file <path>` reads only `ANTHROPIC_API_KEY` and `GUARD_MODEL`, into the child processes.
  Every event line and console line goes through a redactor (the key, any `sk-ant-...` string), and after the run every
  text file in the run folder is redacted again. Hook test K01 runs a dry run on a copy of the demo folder with a
  planted fake key and stand-in tools that try to leak it into their outputs, stdout and stderr, then checks no file
  in the run folder and no runner output contains it, that the key did reach the tools, and that another variable in
  the file was not loaded.
- **macOS.** No sandbox paths; temp folders come from `os.tmpdir()` and are resolved with `realpath` (macOS
  `/var` is a link to `/private/var`). `CLAUDE_BIN` names the claude executable, else `claude` on PATH. The shell
  commands the runner and the scripts use are plain `sh` and `git`.

What I found about discovery (code.claude.com/docs/en/memory and `claude --help`, read 17 Dec 2026):
- Claude Code loads `CLAUDE.md` and `CLAUDE.local.md` from the working folder and every folder above it (not the
  filesystem root), and the user's `~/.claude/CLAUDE.md` and `~/.claude/rules/` in every session. A build started in
  `demo/` inside the website repository would read the website's `CLAUDE.md`. The temp workspace has no repository
  or `CLAUDE.md` above it, which is the main protection.
- `--setting-sources` takes `user`, `project`, `local`. The live run passes `--setting-sources project`, so the
  person's user and local settings (and their hooks) do not load; the workspace's `.claude/settings.json` does.
- The docs do not say that `--setting-sources` drops the user's `~/.claude/CLAUDE.md`. The live run also passes
  `--settings '{"claudeMdExcludes": ["~/.claude/CLAUDE.md", "~/.claude/rules/**"]}'` (as absolute paths).
  `claudeMdExcludes` is documented for the user, project, local and managed layers; that it works from `--settings`
  is my reading, not verified. `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` turns auto memory off for the run.

Results, 17 Dec 2026:
- Layout (a), this repository: `npm run test:hooks` 88 of 88.
- Layout (b), a copy of the demo folder with no `.git` at `/tmp/outer/demo` inside a scratch git repository with its
  own `CLAUDE.md`, a `.claude/settings.json` whose hooks would touch a marker file and exit 2, git hooks that would
  do the same, and a `.env` with a fake key: `npm run test:hooks` 88 of 88; both dry runs passed through the gate as
  in layout (a) (`pass-stub-guard`, release records written, the request carried); the second used
  `--env-file ../.env`. Afterwards the outer repository had the same HEAD and refs, no marker file, and `git status`
  showed only the new `demo/evidence/runs/`, which the runs are meant to write. The fake key appears in no run file.
- Not verified without a live run: whether `--setting-sources project` together with `claudeMdExcludes` keeps a
  person's own `~/.claude/CLAUDE.md` out of a real session.
