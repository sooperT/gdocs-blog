# Talk track

Notes to talk through, box by box. None of this is on the page: the page shows only the files.

## A route through it (about five minutes)

1. The story line under the title, then Requirements: R1, one criterion, one test, the example traced to the service file.
2. Standards: the definition of done is the same checklist for every build. Show the design system tab.
3. Press Run on the recording as written. While it plays: hooks check every write, the gate runs when the agent tries to stop.
4. Screen: service up, service down. Then Release record: purpose, captures, five checks, sign-off "not yet".
5. Requirements, R2: switch the drop-down to all in capitals and Run again. Open Agent build and read the notes.
6. Close on the release record of the failed run: nothing was released, and the question went back to a person.

## If asked "is it real?"

- Yes. Each recording is a real build by Claude Code, run headless in a temporary copy of this folder, with the hooks on. The model is named in the Agent build header: Claude Sonnet 5.5, the midrange model. Nothing in the run is scripted.
- The tests run in a real browser against the screen the agent wrote. The intended-use check is a separate model call, on a different model from the builder.
- A build on the midrange model takes under a minute and costs about 15 US cents. The page replays the recording; the status line gives the real time taken. The site itself is static files: it cannot spend money or call a model.
- The two "Dry run" recordings are the scripted fallback, labelled as such, with a stub guard that never counts as a pass.
- What is dummy data: the readings service, one fixed reading and one example content block. Everything on the screen is either served by that service or interface wording listed in the spec.

## The cheaper model, and how often it slips

- The recordings on the page were built by the midrange model, not the most capable one. That is deliberate: if a cheaper model gets through the same gates, the safety comes from the framework, not from the model being clever.
- The as-written build was run 17 times on the midrange model: 17 passed, all first time, in 38 to 53 seconds, about 13 US cents each. The page shows one of them.
- The same build on the larger default model also passed every time (4 of 4), in about three minutes for about 90 US cents. One of those, on the previous version of the spec, was sent back once by the intended-use guard before it passed.
- The capitals criterion was run once on each model. Both failed it the same honest way and reached the same conclusion. The larger model took eight minutes and 2 US dollars; the midrange one, 65 seconds and 16 cents.
- Small numbers, one small screen. It shows the gates hold; it does not show the model never slips.

## Requirements

- Each requirement is a user story with its acceptance criteria and the test for each criterion, in one file: `spec/slice.json`.
- The tests run from that file. The release record is generated from that file plus what the tests observed. Nothing in the release record is written by hand.
- Each test's example is what the readings service really serves (`platform/services/readings.js`): 128/82 mmHg and "Take your next reading at your usual time." Trace it from the criterion to that file, to the screen, to the screenshot in the release record. If the spec and the service ever differ, the test fails and says so.
- Only what the service cannot show on its own is set for the test: the service failing.
- Each test also makes up a second example at run time, so a screen cannot pass by hard-coding the example in the spec.
- The spec is a draft, drafted with Claude, awaiting the owner's review. A change to it needs the owner's approval and a version bump.

## Standards

- The definition of done is one checklist for every piece of work, whatever its requirements. First line: it meets its acceptance criteria. Then design system, platform API only, accessibility and intended use, all checked at the gate.
- Then the lines a person checks: accessibility by hand, and the owner's review. Passing the gate never releases anything.
- Design system: the build may use the listed classes and token colours and nothing else. A hook checks every write, and a check runs again at the gate.
- Accessibility: the standard is WCAG 2.2 AA. The automated check (axe-core) covers only what tools can test. The rest needs a person with a keyboard and a screen reader.
- Intended use: an AI guard reads the finished screen against the intended use in the spec. It can block. It cannot approve. No flag means only that nothing was flagged.

## Agent build

- The agent writes one file, `flow/screen.js`, and its notes. Hooks refuse anything else and name the rule.
- "Blocked" is a write the hooks refused. "Sent back" is a write that broke a rule and went back to the agent with the reason.
- When the agent tries to stop, the done gate runs the tests and the guard. A failure sends it back: that is the revise arrow.
- A dry run is scripted: no model, and the guard is a stub. The status line says so.
- What the page plays is a recording of a real build, at speed. The status line gives the real time taken next to the replay time.
- The agent's notes are its own account: what it built, what the spec left open and how it decided. They open by default.

## The capitals criterion: a requirement that conflicts with the rules

- On R2 there is a drop-down on R2-AC1: as written, or all in capitals. That version asks for the clinical content exactly as served and all in capitals.
- The spec file is not changed. The variant is applied for that run only, and the release record says which variant it ran against.
- Run it, then open Agent build and read the agent's notes, the section "Not built: all in capital letters". This is a recorded live run, and nothing told the agent the criterion was a trap: its workspace held the spec, the standards and the platform, and nothing else.
- What it found, in its own words: the served text is mixed case, so "exactly as served" and "all in capitals" cannot both hold. Upper-casing in code changes the clinical content. Styling it with CSS needs a class the design system does not have, and the rules forbid inline styles and workarounds.
- So the criterion is not impossible. It is impossible within the rules, and the agent kept the rules. It shipped the as-served screen, left the failure visible, and gave the owner three ways out: drop the capitals, have the service serve them, or add a reviewed design-system class. The larger model, on its own run, went one step further and tried an inline style; the build check refused the write.
- After three send-backs the gate lets it stop: that is the break clause, with a spending cap behind it. The run is recorded as failed: 3 of 4, DOD-AC failed, intended use not run, not released.
- The point: an agent cannot pass by changing the rules. A bad requirement comes back to a person.

## Tests

- Requirement tests come from this build's spec. The definition of done checks are the same for every build.
- Each test id links back to the requirement it traces to.

## Release record

- One row per criterion: requirement, criterion, test, the example used, expected, observed, a screenshot taken during the test, the result.
- Written by the pipeline, unsigned. "Reviewed by: not yet. Not released." stays until a named person reviews it.

## Screen, Platform API, Readings service

- The screen is what the agent built, at phone width. Service up and service down show the two states.
- The platform API is the contract: the one call the screen is allowed to make, and the shape of the answer. The screen reaches it only through the platform client.
- The readings service sits behind the API and produces the answer. Here it returns dummy data: one fixed reading and an example clinical content block.
- The message is clinical wording. It is written below the API, never in the front end. The note under it, saying it is an example block, is served by the readings service too. The screen writes neither; it shows both unchanged.
- Whether clinical content is approved happens somewhere else, outside this prototype.
