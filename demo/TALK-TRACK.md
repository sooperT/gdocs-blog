# Talk track

Notes to talk through, box by box. None of this is on the page: the page shows only the files.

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

## A criterion no screen can meet

- On R2 there is a drop-down on R2-AC1: as written, or all in capitals. That version asks for the clinical content exactly as served and all in capitals. The content has lower-case letters, so both cannot hold.
- The spec file is not changed. The variant is applied for that run only, and the release record says which variant it ran against.
- Run it. The agent builds the screen, tries to stop, and the tests send it back. It tries capitals: still fails, now not word for word. It tries to edit the spec: the path guard refuses. It writes the problem in its notes for the owner.
- The spec it reads does not say the criterion is impossible; the agent finds that out itself. After three send-backs the gate lets it stop. The run is recorded as failed: 3 of 4, DOD-AC failed, intended use not run, not released.
- The point: an agent cannot pass by changing the rules. A bad requirement comes back to a person.
- The status line gives the real time the run took, next to the replay time. A dry run takes seconds; a live run takes minutes.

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
