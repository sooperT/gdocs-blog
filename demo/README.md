# Requirement-led demo

Simple demo showing a requirement-led build process, incorporating design system, accessibility rules, DoD & traceable tests.

An agent (Claude Code) builds one screen from a spec. Each requirement is a test. Standards apply to every build and are
enforced by hooks and by the definition of done. The pipeline writes a release record with the evidence. A person reviews.

- `spec/` the requirements, with acceptance criteria. `spec/variants/` changes one criterion for a run, never the spec file
- `standards/`, `design-system/` the rules for every build
- `platform/` the API doc and a service returning dummy data behind it
- `flow/` the screen. The agent writes `screen.js`.
- `tests/`, `tools/` requirement tests, the definition of done, the pipeline
- `hooks/`, `framework/` the limits enforced while the agent builds
- `evidence/runs/` one folder per run, with its release record

An earlier, larger version is in the git history.
