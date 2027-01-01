# Plans

How something is going to be built, and why that way. A plan is a record of what was intended when it was written. It is not a description of Orchard: for that, read [`../spec.md`](../spec.md). When the two disagree, the spec is right.

## Every plan and its state

| Plan | State | What it covers |
|---|---|---|
| [`budget-overhaul-plan.md`](budget-overhaul-plan.md) | In progress | Budgets as sections of lines, expenses, loans and shared costs. A to F are built; G and H are not. |
| [`data-privacy-plan.md`](data-privacy-plan.md) | Built | What GDPR asks for that Orchard doesn't do yet. The privacy notice (A), downloading your data (B), deleting old data (C), leaving and erasure (D), and the operator's guide (E) are built. Two questions (Q4, Q6) are open. |
| [`push-notifications-plan.md`](push-notifications-plan.md) | In progress | Push and notification preferences. A and B are built, C in part; D is unscoped. |
| [`shift-cards-and-avatars-plan.md`](shift-cards-and-avatars-plan.md) | In progress | Member circles and the shift rota. A and B are built; photos (C) and D are not. |
| [`date-locale-plan.md`](date-locale-plan.md) | Planned | Dates written the way a community or member expects. |
| [`groups-and-credentials-plan.md`](groups-and-credentials-plan.md) | Planned | Groups and credentials, for running a much larger event. Design only. |
| [`peachplease-domain-move-checklist.md`](peachplease-domain-move-checklist.md) | Planned | A checklist for moving one deployment's domain. No code. |
| [`spec-audit-remediation-plan.md`](spec-audit-remediation-plan.md) | Paused | Where the code fell short of the spec in October 2026: 9 of 38 findings were fixed by 8 October. Re-check one before starting on it. |
| [`accompaniment-plan.md`](accompaniment-plan.md) | Built | A named person for each new member. Steps 6 to 8 moved to the community voice and public site plans. |
| [`admission-flow.md`](admission-flow.md) | Built | How someone goes from the front door to being a member. |
| [`community-voice-plan.md`](community-voice-plan.md) | Built | The community's own words and look, on pages and in email. Not yet checked in real mail programs. |
| [`day-labels-plan.md`](day-labels-plan.md) | Built | Days named by weekday or period inside an event. |
| [`forms-builder-redesign-plan.md`](forms-builder-redesign-plan.md) | Built | Who a form is for, linked questions, help text. |
| [`getting-started-plan.md`](getting-started-plan.md) | Built | The first-login checklist and walkthrough. |
| [`inline-style-remediation-plan.md`](inline-style-remediation-plan.md) | Built | Inline styles moved to design tokens. Finished as part of the UI consistency plan. |
| [`mcp-interface-plan.md`](mcp-interface-plan.md) | Built | Connecting an agent to Orchard, and what it may do. |
| [`permissions-overhaul-plan.md`](permissions-overhaul-plan.md) | Built | Who can shape tasks and hand out permissions, confirmation, succession, founding setup. |
| [`public-site-plan.md`](public-site-plan.md) | Built | The public pages at `/` and the file store behind them. Only unscheduled ideas are left. |
| [`recipe-box-plan.md`](recipe-box-plan.md) | Built | Recipes members share, suggest and vote on. |
| [`shift-views-plan.md`](shift-views-plan.md) | Built | Shifts as a list, a calendar and standing schedules. |
| [`task-flagging-plan.md`](task-flagging-plan.md) | Built | Tasks flagged for a reason, not for their age. |
| [`task-interface-plan.md`](task-interface-plan.md) | Built | The task page, its edit screen and visible slots. |
| [`ui-consistency-plan.md`](ui-consistency-plan.md) | Built | One look and one set of patterns. The rules are in `docs/ui-guidelines.md`. |
| [`development-plan.md`](development-plan.md) | Superseded | The original numbered phases, all built. Code comments cite them by number. New work gets its own plan. |
| [`recruitment-access-plan.md`](recruitment-access-plan.md) | Superseded | Who can see recruitment. Replaced by the open permissions plan, except its reporting decisions (D1 to D5). |

`tests/docs.test.ts` fails when a plan has no state, or when this table says something different from the plan.

| State | Meaning |
|---|---|
| Planned | Agreed or proposed, nothing built |
| In progress | Some of it is built and the rest is still intended |
| Paused | Some of it may be built, and nobody is working on the rest |
| Built | Done. Anything left over is on the [roadmap](../roadmap.md) |
| Superseded | Another plan or decision replaced it, and this one says which |

## Plans stay where they are

A finished plan is not moved. Its state changes to Built, in the same pull request as the last piece of work. Code comments and tests cite plans by path, some from more than 80 files, so moving one meant a rename across the code and in practice nobody did it: most of this folder had shipped while claiming to be pending. [Decision 0002](../decisions/0002-plans-stay-in-place.md) has the reasoning. [`archive/`](archive/) holds the ones moved before that, and nothing new goes in.

## Writing one

Write a plan when the work spans several pull requests or needs a decision from the product owner first. Smaller work only needs a good pull request description.

- **First lines:** the title, then `**State:** Planned`, then a row in the table above.
- **The principle**, quoted in the product owner's words where there are any.
- **Numbered decisions** (D1, D2 and so on), each with its reason, so code and later plans can cite them. A plan that doesn't say why gets argued again.
- **What is not being done**, and why.
- **As built**, added at the end when the code turns out differently. Don't rewrite the original text.

Commit the plan no later than the first thing that links to it. A decision that outlasts the feature belongs in [`../decisions/`](../decisions/), and anything describing how Orchard works now belongs in the spec.
