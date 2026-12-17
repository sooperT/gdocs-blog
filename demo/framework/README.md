# The framework: limits enforced while the agent builds

Claude Code runs **hooks**, small scripts, at fixed points while the agent works. Before a write or a command a hook can
refuse it. After a write it can send findings back. When the agent tries to stop, the **done gate** runs the tests and
the intended-use guard and can send it back. Each decision names its rule and is logged.

## Limits

| Limit | Written in | Enforced by | Proof |
|---|---|---|---|
| Write only `flow/screen.js` and the notes | AGENTS.md 2, CLAUDE.md 1 | path guard, command guard | P01, P16, P20, C25 |
| Controlled inputs read-only, owner named | AGENTS.md 1, OWNERS.md | path guard, command guard | P03 to P06, P18, P19, C18, C31 |
| No editing guardrails or evidence | CLAUDE.md 2 | path guard, command guard | P07 to P10, C19, C21 to C23 |
| No network or installs | CLAUDE.md 3 | command guard, permissions | C03 to C06 |
| No push, no history rewrite | AGENTS.md 9 | command guard | C07 to C11 |
| No hook bypass, no identity change | CLAUDE.md 4 | command guard | C12 to C14 |
| Design system only | design-system/rules.md 1 to 4 | build check, DOD-DS test | B02 to B09 |
| Platform API only | AGENTS.md 3, 6 | build check, DOD-API test | B10 to B13 |
| No thresholds | AGENTS.md 4 | build check (a pattern) | B14 to B16 |
| Requirements met (DOD-AC) | spec/slice.json, definition of done | done gate runs the tests | D02, dry runs |
| Accessibility | definition of done | done gate runs DOD-A11Y | D03, dry runs |
| Intended use | spec/slice.json, DOD-IU | done gate runs the AI guard: it can block, not approve | D04 to D06, D09 |
| Notes written, work committed | AGENTS.md 9, 10 | done gate | D10, D12 |
| Owner approves changes to inputs | OWNERS.md | git commit-msg hook, if installed | G01 to G06 |
| Wording, brand names, honesty, review | AGENTS.md 5, 7, 8 | a person | none |

Proof ids are cases in `npm run test:hooks`.

## Gaps

- The command guard reads shell roughly. The stronger control is `dontAsk` mode: commands not allowed are refused.
- The threshold check is a pattern. A renamed variable gets through; the guard and the tests remain.
- The guard is a model's judgement. `not-run` or `error` is recorded as intended use not checked, never as passed.
- After three refusals the gate lets the agent stop; the run is recorded as failed.
- `GUARD_ROLE=off`, `--bare` or `disableAllHooks` at start-up turns the hooks off.
- The git hook records an approval claim, not proof, and is not installed by default.

## Run

- `npm run test:hooks`: the hook cases, about 6 seconds.
- `npm run build:agent -- --dry-run`: scripted tool calls, no model, stub guard.
- `npm run build:agent -- --dry-run --spec-variant=R2-AC1-impossible`: the second run. R2-AC1 is changed, for this run
  only, to ask for the message word for word and all in capitals, which no screen can do. Script `impossible`.
- `npm run build:agent -- --live`: needs `ANTHROPIC_API_KEY`. Add `--spec-variant=<id>` for a changed criterion, or
  `--request "<text>"` for a stakeholder request.
- `git config core.hooksPath hooks/git`: change control for commits.

## Running inside another repository

The demo folder can sit inside another repository, for example as `demo/` in a website repository. Each run copies
the demo folder (without `.git`, `.env` files, earlier runs and local output) to a temporary folder, runs `git init`
there, and builds there, then copies nothing back but the run folder. Claude Code reads `CLAUDE.md` from the working
folder and every folder above it, so a build started inside the outer repository would read its `CLAUDE.md`; the
temporary folder has none above it. A live run also loads project settings only (`--setting-sources project`) and
leaves the user's own `~/.claude/CLAUDE.md` out. The outer repository is never read or written; the
uncommitted-changes check is then skipped, and the summary says so. Credentials: `--env-file ../.env` reads only
`ANTHROPIC_API_KEY` and `GUARD_MODEL`; run files are redacted (hook test K01).

From `demo/`: `npm run build:agent -- --live --env-file ../.env`

Run folders and the event format: `framework/events.md`.
