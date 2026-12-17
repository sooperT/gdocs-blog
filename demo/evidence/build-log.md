# Build log

Kept by the lead session. Times are UTC.

- 2026-12-17T15:13:39Z Inputs written by the lead: spec, API contract, pretend platform, design system, standards, agent instructions. First commit.
- 2026-12-17T15:18:03Z Three Opus agents started in parallel: build (flow/), guardrails (tests/, tools/), frame (index.html, frame/). Tests are written from the spec without sight of the build.
- 2026-12-17T15:26:01Z Build agent reported done: 7 commits in flow/. It reported one bug it made and fixed (sync button did nothing until commit 651eeeb) and six problems in the inputs. Guardrails and frame agents still running.
- 2026-12-17T15:33:45Z Guardrails agent reported done. Lead reproduced the first full run from commits: 44 of 45 passed. The one failure (CHK-API) was a bug in the check, not the build. Saved as evidence/first-pass.json.
- 2026-12-17T15:41:46Z Frame agent reported done. All three parts integrated. Pod report written from git timestamps and saved runs.
- 2026-12-17T16:00:00Z Independent reviewer agent reported: 2 blockers, 10 should-fix. Its findings and the agents' own are listed in review.json as candidates for the human review. Agent commits now carry an agent name as git author.
- 2026-12-17T16:27:04Z Fix round done by the frame and guardrails agents. 46 of 46 pass, three scenarios caught. Spec, contract and flow unchanged: the open findings on those wait for the owner.
- 2026-12-17T17:56:27Z Owner's ruling: cut to one screen and three requirements, title 'Requirement-led demo'. The lead rewrote the spec, API doc, pretend service, starter wiring, definition of done and agent instructions. The 13-requirement slice stays in git history.
