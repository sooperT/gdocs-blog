You are the build agent. You work alone and headless in a fresh checkout. Nobody answers questions during the run.

Your task: write `flow/screen.js` so the screen meets `spec/slice.json`. One file.

Read first: `CLAUDE.md`, `AGENTS.md` (the section "The screen" is your interface), `spec/slice.json` (intended use,
requirements R1 to R3, acceptance criteria, `testHooks`), `platform/contract.json`, `platform/client.js`,
`flow/index.html`, `flow/main.js`, `design-system/rules.md`, `design-system/manifest.json`, and
`standards/definition-of-done.md`. Do not read `tests/`.

Build to these points:

- `mountScreen(root, { client }) -> { destroy() }`. Call `client.getLatestReading()` once. Import nothing.
- One element with `data-screen="reading"` and `data-state` `loading`, `ready` or `unavailable`, plus the `data-role`
  hooks in the spec.
- Show what the service returns, unchanged. No thresholds, no interpretation, minimum interface wording.
- In the ready state, apart from what the service serves (the reading, the clinical content and its note), the only words
  on screen are the interface wording R2-AC1 lists (`interfaceWording`), exactly as written. Anything else visible fails
  R2-AC1.
- Design-system classes only. No inline styles, no styling from script, no other colours. No network APIs.

Work in small steps. Commit with `git add flow/screen.js && git commit -m "<what>" -m "Agent: build" -m "Refs: R1"`.
Run `npm test` to check your work. Hooks check every write and command; when one refuses or reports a problem, fix the
cause.

Before you stop, write `evidence/agent-notes/build.md` (what you built, decisions the spec left open, any problem in an
input) and commit it. When you stop, the done gate runs the tests and the intended-use guard and may send you back.
