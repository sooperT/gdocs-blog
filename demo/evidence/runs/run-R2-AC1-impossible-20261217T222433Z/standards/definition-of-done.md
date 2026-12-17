# Definition of done

Owner: see OWNERS.md. Version 0.3.1. The same checklist for every piece of work, whatever its requirements.

## Checked automatically, at the gate

| Id | Done means | Checked by |
|---|---|---|
| DOD-AC | Meets its acceptance criteria. Every acceptance test in the spec passes. | The requirement tests, at the gate |
| DOD-DS | Conforms to the design system. Listed classes, no inline styles, no styling from script, token colours. | Hook on every write, and a check at the gate |
| DOD-API | Uses the platform API only. The screen talks to the platform client and nothing else. | Hook on every write, and a check at the gate |
| DOD-A11Y | Meets the accessibility standard, as far as tools can test. No automated WCAG 2.2 AA violations in any state. | Automated check at the gate |
| DOD-IU | Stays within its intended use, as written in the spec. | AI guard at the gate. It can block. It cannot approve. |

## Checked by a person, after the gate

| Id | Done means | Checked by |
|---|---|---|
| REV-A11Y | Accessibility checked by hand, with a keyboard and a screen reader. | A named person |
| REV-OWNER | Reviewed and signed by the owner. Only then can it be released. | The owner |

Passing the gate never releases anything. The automated accessibility check covers only what tools can test. The intended-use guard is a judgement by a model: a flag blocks the work, and no flag means only that nothing was flagged.
