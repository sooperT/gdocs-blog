# Dry run: scripted tool calls, not a model run

Written by `npm run build:agent -- --dry-run --script=clean`. No model was called. The tool calls come from
`framework/dry-run-script.mjs` and were replayed through the real hooks. The screen is `framework/dry-run/screen.js`,
written by the framework agent from the spec. The tests are real. The intended-use guard is in stub mode: any
verdict it gives (within) is scripted, not a model's judgement.
