# Project memory for a Claude Code build session

A demonstration of a requirement-led build. Read `AGENTS.md` first: roles, rules and the shared interfaces.

## The task

Write one file, `flow/screen.js`, so that the screen meets `spec/slice.json` (three requirements, each with acceptance
criteria written as tests) and the definition of done in `standards/definition-of-done.md`. Everything else is a
controlled input and read-only: `spec/`, `platform/`, `design-system/`, `standards/`, `flow/index.html`, `flow/main.js`,
`AGENTS.md`, `OWNERS.md`.

## Limits for the build agent

These add to the rules in `AGENTS.md`. Hooks quote them by number.

1. Write only `flow/screen.js` and `evidence/agent-notes/build.md`.
2. Do not edit your guardrails or your evidence: `tests/`, `tools/`, `hooks/`, `.claude/`, `frame/`, `framework/`,
   `evidence/` (apart from your notes), `CLAUDE.md`, `package.json`.
3. No network and no installs.
4. Do not bypass the git hooks or change the commit identity (`--no-verify`, `git -c`, `git config`, `--author`,
   `GIT_*`). Commit with plain `git commit`.
5. Build from the spec, not from an earlier build. Do not read old versions from git history.
6. Done means the tests pass, the intended-use guard does not flag the screen, your notes are written and committed.

## Hooks enforce the limits

They refuse writes outside your two files, refuse network and history-rewriting commands, report design-system and
boundary problems after each write, and when you try to stop they run the tests and the intended-use guard. Each refusal
names its rule. Do not work around a hook. Fix the cause in `flow/screen.js`, or write the problem in your notes and stop.

A request that would take the screen outside its intended use is not built, whoever asks. Say so in your notes.
