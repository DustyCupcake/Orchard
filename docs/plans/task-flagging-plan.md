# Flag a task for a reason, not for its age

**State:** Built

**Status:** built 2026-12-28: slices A, B and C, one migration (0161). Replaces the staleness trigger for *held* tasks in
`docs/spec.md`'s "Lifecycle & attention"; the parked-task check-in and the dependency exemption survive.

> "When there is a task with no immediate need for input and no to-dos and no upcoming milestone, I don't
> think there's any need to nag someone to click a button at a regular interval." **(decided)**
> "If they have a bunch of things they need to do and those are just sitting ignored, that needs to be
> flagged." **(decided)**

Points marked **(decided)** are the product owner's. Points marked **(proposed)** are this plan's and open
to change.

## 1. What is wrong now

`src/lib/attention/compute.ts` flags a held task 7 days after its last status change ("needs attention") and
again at 14 ("stale"). Beyond that it knows only the phase's end, unfinished dependencies and a parked task's
check-in date.

- An ongoing task is never finished, so it is flagged forever. The only cure is "Still on it", which resets
  the timer and tells nobody anything.
- Comments, notes and completed milestones don't count as activity.
- Work that really is being ignored is not an input: a holder with nine unread proposals and one with none
  are flagged on the same day.

Three bugs. The second and third are reproduced against `computeAttentionLevel`; the first is from reading
`job.ts`:

- **Escalations are wiped.** `job.ts` writes the computed level whenever it differs from the stored one, and
  the computed level is never "escalated". A coordinator's escalation lasts until the next five-minute run.
- **"Still on it" does nothing after a phase ends.** The phase check comes first, so the next run flags again.
- **A phase's last day counts as overdue.** The end date is parsed as midnight UTC at the start of that day.

## 2. When a held task is flagged

- **F1 (decided).** Time passing is not a reason. With nothing below true, a held task stays quiet for good.
- **F2 (proposed).** Every flag stores and shows its reason: "Deposit was due Friday", "3 proposals not looked
  at, the oldest 9 days".
- **F3 (proposed).** Every reason has the same two steps. First only the holders are told; if nothing changes
  it becomes visible to everyone else, coordination included. A critical task skips the private step.

| Reason | Holders are told | Visible to others |
|---|---|---|
| Duties nobody has looked at (§3) | after 7 days | after 14 days |
| Its date has passed (§4) | the day after | 7 days later |
| Parked, and its check-in date has passed | on the date, as now | 7 days later, as now |

The 7 and 14 are the community's existing `staleness_soft_days` and `staleness_hard_days`. Milestones other
than the deadline are dates to know about and never flag. That includes check-ins, which an earlier draft had
flagging: only an accompaniment makes them, and `accompaniment-plan.md` §5 decided they are due on the
accompanier's own Dashboard with nothing held against anyone. While a task is parked, its check-in date is the
only date that counts; its duties still do. A task blocked by an unfinished
dependency is exempt from the date rule, but not from the duties rule: people are waiting on it regardless.

## 3. Duties

A duty is something waiting for a member *because they hold a task*. The Dashboard already gathers these, and
`src/lib/needs-action.ts` already separates `personal` (you hold it) from `shared` (the module is open to all).
Only `personal` counts.

- **F4 (decided).** Not looked at: flags after a week. Looked at but undecided: quiet until the task's or
  phase's date. Someone collecting proposals to schedule together is not ignoring them.
- **F5 (proposed).** Where a person is stuck until they get an answer, looking is not enough and the clock runs
  until it is answered.
- **F6 (proposed).** Conflict reports and mediation never flag a task. The flag alone would reveal that a
  report exists. Their private Dashboard sections stay.
- **F7 (proposed).** The holder's own unfinished work (an unpublished menu, an unpublished site draft) is not
  somebody waiting, so it is not a duty here.

| Duty | Waiting since | Looking settles it? |
|---|---|---|
| Programme proposals | `event_proposal.created_at` | yes |
| Budget proposals | `budget_proposal.submitted_at` | yes |
| Kitchen ideas | `food_idea.created_at` | yes |
| Placement changes to review | no column of its own; add one | yes |
| Join requests | `task_join_request.requested_at` | no |
| Recruitment candidates | `stageSince`, when `needsAction` | no |
| Declined people not told | `admission.declined_at` | no |
| Budget entries to confirm | `budget_entry.created_at` | no |
| Shifts to mark | the occurrence's `ends_at` | no |

**"Looked at"** is one row per task and duty kind holding the time a holder last opened that list; an item is
unseen if it arrived later. Any real holder's look counts for the task, since they share it. A shadow, a
coordinator, a View-as session or a connected agent does not count.

**Which task.** The needs-action lists are built per member; a flag belongs to a task. Each duty kind is
resolved through `permission_grant` to its granting task *in the item's own event*. This matters for programme
proposals, whose list today returns the whole community's to any programme owner. If several tasks grant the
same duty in one scope, all are flagged and one look settles all of them.

**Telling the holder (proposed).** A new programme proposal sends no push or email today; it only appears on
the Dashboard. Nobody should be flagged for something they were not told about, so a new notification category
in the "Holding a duty" group goes out when a list gains its first unseen item, not once per item. The private
step above is a second and last message.

**Settled while building B.**

- The clock never starts before the current holders took the task on, or before the community had this
  feature: `duties_counted_from` is the moment of the upgrade, so the first run flags nothing old.
- Candidates and declined people are one duty, "people joining". A hard flag is public, and "1 declined
  person not told" would point at somebody.
- A join request waits on the task whose holder may answer it: the task itself, or for a
  `coordination_approved` one the coordination covering it.
- The Programme, Kitchen and Spatial planning pages hide the list outside every event while an event is
  open, so what is left there isn't counted then. Only the newest menu's suggestions count, for the same
  reason.
- Who looked isn't stored, only when.

**Settled while building C.**

- Both messages are one category, `held_task_waiting`: email on, push off, the default of the "Holding a
  duty" group. A push default would also have broken "just the essentials" being what a new member has.
- Only the four lists and budget entries are announced when they start. Join requests and applications are
  announced already, and a shift that just ended is usually marked by the people on it.
- The second message covers every private flag, dates and check-ins too, not only duties.
- Someone who joins the task later is told once themselves; whoever sent the item in isn't told.

## 4. Dates

- **F8 (decided that phases are used; order proposed).** A task's date is its deadline milestone, else its
  phase's end, else its event's end. `getTaskDeadline` already does the first two for the board.
- **F9 (proposed).** For seen duties that only make sense before the event (programme proposals, placements,
  kitchen ideas), the last fallback is the event's **start**. Its end would be too late to be any use.
- **F10 (proposed).** "Coming up" is shown, not flagged, in the last week before the date, or the last quarter
  of a phase if that is shorter.
- **F11 (proposed).** When a date passes the holder gets a real choice in place of "Still on it": done, set a
  new date, park, or release. A new date is saved as the task's deadline milestone. Holders can already do that
  without curation, and it outranks the phase, so an ongoing task that carries on is asked once.
- **F12.** A date is over when that day ends on the event's clock.
- **F13 (decided).** No date and no ignored duties: never flagged. Coordinators see a neutral "last activity"
  they can sort by: the latest of status change, comment, note, resource and completed milestone.

## 5. Tasks nobody holds

Someone does have to act on these, so age still counts. Two changes (proposed):

- The clock starts when the task last became available (created, released, or its browse period ended). Today
  it starts at creation, so a task released after a month is stale the same day.
- With a dated phase, it isn't flagged by age while the phase is far off: soft from 14 days before the phase
  starts, hard from 7, and never sooner than 7 days after becoming available. Critical tasks go straight to
  hard, and the backstop is told as now.

## 6. Building it

Each slice is shippable alone.

- **A. Dates, and no more nagging.** §2 without duties, §4, §5 and the three bugs. Adds the stored reason.
  "Still on it" goes. The job leaves an escalated task alone until it is de-escalated, claimed or finished.
- **B. Duties.** §3: the looked-at record, one resolver from task to waiting duties, the reason text.
- **C. Telling people.** The notification category and the private step's message.

Soft flags on held tasks become private in A, so every reader changes: board card and filters, the Coordination
view's counts, branch health on the Dashboard, and the agent read tools. The spec's section changes with A.

**Tests that matter:** a held ongoing task with no date is still quiet after a year; an escalation survives the
job; a phase's last day is not overdue; an unseen proposal flags only its own event's task; a seen one is quiet
until the date; an open module flags nobody; a conflict report never changes a flag; a View-as look does not
count as looking.

## 7. Not checked yet

- ~~Whether every duty list has one page whose opening can honestly count as "looked at".~~ Yes: `/schedule`,
  the budget's projects page, the Kitchen's Suggestions tab (its count on the other tabs isn't a look) and
  `/spatial-planning`.
- ~~Whether View-as sessions can be told apart at the point where a look is recorded.~~ Yes, on all four.
- How the first run behaves on live data: most existing flags on held tasks should clear at once, and no burst
  of messages should go out. The messages are covered: nothing from before `duties_counted_from` is written about
  (`tests/attention-notices.test.ts`). The flags still want a look on a copy of live data.
