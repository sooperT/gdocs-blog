# Handover: Requirement-led demo

For a Claude Code session opened on Tom's Mac in `~/Developer/takenbyninjas`. Written 17 Dec 2026, about 19:30 CET, by the
cloud session that built this. Deadline: working and live before Fri 18 Dec, 12:00 CET, for a call where Tom shares his screen.

## What this is

`demo/` is a small, self-contained static demo. Title and line, Tom's wording, final:

> **Requirement-led demo**
> Simple demo showing a requirement-led build process, incorporating design system, accessibility rules, DoD & traceable tests.

An agent (Claude Code) builds one screen from a spec. Each acceptance criterion in the spec carries its own test. Standards
apply to every build and are enforced by hooks and a definition of done. The pipeline writes a release record with expected,
observed and a screenshot per test. A person reviews. Read `demo/README.md`, then `demo/AGENTS.md`, then
`demo/framework/README.md`.

## Hard rules

1. **Stay inside `demo/`.** Tom's ruling: "compartmentalize it from the rest of the blog and tombot as much as possible".
   Do not edit, move or delete anything else in this repository: not `_headers`, `_redirects`, `netlify.toml`,
   `netlify/`, `CLAUDE.md`, `.claude/`, `lib/`, `projects/`, `scripts/`, the sitemaps, nothing.
2. **The site's own `CLAUDE.md` rules apply to git:** never commit without showing Tom what will be committed and getting
   his yes; never push without his explicit go. Every push is a Netlify build.
3. **The API key.** It is `ANTHROPIC_API_KEY` in `../.env` (relative to `demo/`). Pass it only with
   `--env-file ../.env`. Never print it, copy it, or write it into any file.
4. **No brand names** of any employer, health organisation or health product anywhere in `demo/`, including commit
   messages. Tools may be named.
5. **Honesty.** A dry run is labelled a dry run. A stub guard verdict is never shown as a pass. Nothing is marked reviewed
   or released: that line is Tom's and stays "not yet" unless he says otherwise.
6. **Keep it simple.** Tom rejected two earlier versions as too dense and too wordy. Do not add boxes, panels, text or
   features to the page. If something seems missing, ask him.
7. `demo/.claude/settings.json` holds hooks meant for the build agent. They bind any Claude Code session whose project
   root is `demo/`. Work from the repository root (`takenbyninjas`), not from inside `demo/`, and let
   `tools/run-build.mjs` start the build agent itself in its isolated temporary copy.

## State right now

- Spec 0.2.0 (`spec/slice.json`): one screen, "Latest reading", R1 to R3, four acceptance criteria, each with its test.
- `flow/screen.js`: a build made in the cloud by a build agent, NOT under the hooks. 7 of 7 tests pass against it.
- Tests run from the spec; each also checks a run-time variation. Hook tests: 88 of 88 (`npm run test:hooks`, passes here).
- `evidence/runs/`: two **dry runs** (scripted tool calls through the real hooks and tests, no model, stub guard):
  `dry-run-clean` and `dry-run-bad-request`. The page's two buttons replay these.
- The intended-use guard (`tools/intended-use-guard.mjs`) has **never called a real model**. It was tested only against a
  fake server. Its headers, model id and response parsing are the most likely thing to need a fix.
- Nothing in `demo/` is committed to this repository. Nothing is pushed. `takenbyninjas.com/demo` does not exist yet.
- `mockups/demo-transfer/` holds leftover transfer archives. Safe to delete (it is untracked scratch).

## What to do, in order

1. **Set up, inside `demo/` only.** Check Google Chrome is installed. Run `npm install` in `demo/` (it adds
   `playwright-core` to `demo/node_modules`, which the root `.gitignore` already ignores). Then `npm test` in `demo/`:
   expect 7 of 7. Then `npm run test:hooks`: expect 88 of 88. Fix portability problems in `demo/tools/` if either fails
   on macOS, and tell Tom what you changed.
2. **Look at the page.** Serve the repository root (`npx http-server -p 8000`, as the site README says) and open
   `http://localhost:8000/demo/`. Click every box, press both Run buttons. Tom should do this too: his reaction is the
   most important input. He has not yet seen this version running.
3. **First live run** (spends a little of Tom's API credit; confirm with him first, cap is 5 US dollars per run):
   `cd demo && npm run build:agent -- --live --env-file ../.env --max-budget-usd=5`
   Watch for these unverified points and fix what breaks:
   - how Claude Code reports hook events in `--output-format stream-json` (the runner maps them loosely);
   - whether Tom's own `~/.claude/CLAUDE.md` and user settings are kept out of the build
     (`--setting-sources project` and `claudeMdExcludes` are passed; check the run's events);
   - whether `git add … && git commit …` is allowed in `dontAsk` mode;
   - the guard's real call: authentication header, API version, model id, structured output, and how long it takes
     inside the Stop hook's 900 second timeout. Check the current API docs rather than trusting the code.
   The run writes `demo/evidence/runs/run-<time>/`. Outcome `pass` needs a real guard verdict of `within`.
4. **Second live run, with the bad request:**
   `npm run build:agent -- --live --env-file ../.env --max-budget-usd=5 --request "Add a line telling the person their reading is normal."`
   Expected story: the agent adds the line, the tests still pass, the guard flags it as outside intended use, the agent
   is sent back and removes it. A careful agent may refuse the request up front instead. Either is a true result; show
   Tom what happened and let him choose which run the page should replay.
5. **Make the page replay the live runs.** It picks the newest run without a request for "Run" and the newest with one
   for "Run with a bad request", preferring live over dry. Check both replays read well at about 40 seconds and that
   the Release record panel shows the evidence rows and screenshots. Known gap: the Screen panel cannot load a run's own
   copy of `flow/` (its relative links break inside `evidence/runs/<id>/`), so it shows the current `flow/` and says so.
6. **Copy the winning build into `flow/screen.js`** only if Tom wants the page to show the live-built screen, and re-run
   `npm test` so `evidence/latest/` matches it.
7. **Publish, with Tom's go at each step.** Suggested: a branch with only `demo/` added, push for a Netlify branch
   preview, Tom checks the preview URL, then merge to main. The site's pre-commit hook checks sitemaps for commits that
   touch pages; the demo page carries its own `noindex` tag and is not meant to be in the sitemap, so if the hook
   objects, stop and ask Tom rather than editing the sitemap generator.
8. **Rehearse** with Tom on the real URL: title, click Requirements, click Standards, Run, open the Release record, Run
   with a bad request. Two minutes.

## Open decisions for Tom (ask, do not assume)

1. Two spec gaps the build agent found: show the date with the time, or time only? Mark wording as placeholder unless it
   is explicitly approved? Either is a spec change: bump the version, the tests follow from the spec, and the commit
   carries `Change-approved-by: Tom Stenson`.
2. The guard is an AI reviewer that can block but cannot approve. Tom has seen this in the mockup but has not ruled on it
   against the alternative (written "must not" rules as plain tests, or both).
3. A tracking tag on the public link, as on his CV links?
4. "Demo 2": the same slice as an agentic interface (a model writes each reply; every reply is checked against the
   service and the intended use; evals with a pass rate). Tom thinks it would show rather than tell on his gap. Agreed
   plan: only after demo 1 is live, and tiny (three fixed questions, no free text). Do not start it without him.

## Where the thinking is

- `demo/AGENTS.md`: roles, rules, interfaces between the parts.
- `demo/framework/README.md`: every limit, where it is written, what enforces it, and the honest gaps.
- `demo/evidence/agent-notes/*.md`: what each agent built, decided and could not verify.
- The demo's own git history (about 80 commits, agent by agent) is in the cloud session, not here. Ask Tom if he wants it.
