# Getting started: a guided first login and a "what's left" checklist

**State:** Built

**Status:** **slices A, B and C built (2026-12-12)**. A: the computed checklist, the Dashboard card,
the sidebar progress box, the skip link and `member.profile_confirmed_at` (migration `0130`). B: the
guided walkthrough at `/getting-started`, the new login redirect, the S5 "help welcome new people"
step with D7 and D8 (migration `0131`), and the old onboarding panel and `/welcome` retired. C: a
`new_event` notification when an event opens. Slice D (an organiser view) is deliberately not
planned here. Written 2026-12-12 after reading `src/lib/first-login.ts`, `src/app/welcome/`, the dashboard's
onboarding panel, `src/lib/onboarding.ts`, `src/lib/profile-questions/answers.ts`,
`src/lib/participation.ts`, `src/lib/dashboard.ts`, `src/lib/shifts/signups.ts`,
`src/components/EventParticipation.tsx`, `src/components/nav/AppShell.tsx` and `docs/spec.md`
§Member onboarding & first session and §Dashboard. Mock-ups: the "Orchard first-login walkthrough
mock-ups" design canvas. Section 9's questions were all answered on 2026-12-12. The "as built" sections at the end
say where the code differs from this text.

**What the product owner asked for (2026-12-12):**

> "I want to look at the user experience for someone logging in for the first time or a member that
> logs in for the first time after a new event is created so that they can successfully sign up,
> give us the information we need, and sign up to a task plus perhaps enable recruitment mode. I'm
> thinking some sort of tutorial-like walk through with steps and a completion indicator for what
> remains to be done and that does not go away until all the steps are completed? We want to aim
> for accessibility and ease of use."

**Working principle (proposed, to be agreed):**

> **A checklist that is computed, never kept.** Every step is "done" because the thing it asks for
> exists (a name, a participation row, an answer, a claimed task), not because somebody ticked a
> box. So the list cannot drift from reality, it reappears by itself when a new event opens, and it
> leaves by itself when the last thing is true. It stays visible until then — but it is a signpost,
> never a gate: nothing in the app is locked behind it.

---

## 1. What exists today, and where it falls short

| Today | Problem for this ask |
|---|---|
| `/welcome` (name, contact visibility, languages), reached **once** by redirect on login when `profile_completed_at` is null | Skipping it sets the same flag as finishing it, so "skipped" is indistinguishable from "done". A deep link at first login (`?next=`) bypasses it entirely. |
| Dashboard onboarding panel (tutorial cards, onboarding-surface questions, trait axes, task suggestions), until `has_completed_onboarding` | One "Done" button dismisses all of it, whatever was actually done. It lives on the dashboard only. |
| `EventParticipationCards` / `EventComingRibbon` on the dashboard; declaring redirects to `/questions?cycle=` if per-event questions remain | Good, but it is one card among many; nothing says "this is step 2 of 4". |
| `listOutstandingRequiredQuestions` → a warning strip linking to `/questions` | Only fires for `required` questions, and the default question set marks none required. |
| Task claiming / shift sign-up | Nothing connects "you're coming" to "now pick something to do". |
| New event created (`createCycle`) | No signal to members at all. No notification category, no "new" flag. |

The pieces are all there. What's missing is **one sequence that joins them, and one indicator
that says what's left**.

## 2. The steps

Each step has a **completion rule read from existing data** and an **applies-when** rule, so a
step that doesn't apply to this person simply isn't shown (rather than shown as done).

| # | Step | Applies when | Done when | Reads |
|---|---|---|---|---|
| S1 | **About you** — your name, who can see your contact details, languages | Always | `member.profile_confirmed_at` is set (new column, see D3) | `member` |
| S2 | **Are you coming to {event}?** — status, and if coming, arrival/departure dates | An event is open whose joining or returning window includes this member | A `participation` row for (event, member) with status ≠ `unknown` | `getMyParticipation` |
| S3 | **A few questions** — the ones the community needs for this event and for everyone | There is at least one outstanding question tagged for the `onboarding` surface or required for this event | `listOutstandingQuestions({surface:"onboarding", cycleId})` is empty (deferrals count as answered, as today) | `answers.ts` |
| S4 | **Pick something to do** — claim a task or sign up for a shift | S2 is `coming` or `maybe` | ≥1 non-shadow `task_assignment` on a task in that event, **or** ≥1 `shift_signup` in that event | `getPersonalFeed().heldTasks`, `listMySignupsWithOccurrence` |
| S5a | **Recruitment mode** — on, or not right now | Existing member (D7), and the `recruitment` module is on | A `recruitment_subscription` row exists, **active or not**. "Not right now" is an answer, recorded by the same `setRecruitmentSubscriptionActive(actor, false)` call the toggle already makes. Asked once ever | `getMyRecruitmentSubscription` (`src/lib/recruitment/subscriptions.ts`) |
| S5b | **Accompanying** — how many newcomers you could accompany at this event: none, 1, 2 or 3 | Existing member (D7), `community.accompaniment_enabled`, and S2 is `coming` or `maybe` | An `accompaniment_offer` row for (event, member), **0 included**. Asked again for each event | new `accompaniment_offer` (D8) |

Not coming (S2 = `not_coming`) completes the event's part of the list: S3's event-scoped questions
and S4 drop out. That person is never nagged to pick a task for something they're not attending.

**Two entry stories, one list.**

- **Someone who joined through an application.** S1–S4. They never see S5: they are the ones
  being welcomed. The first login drops them into the guided walkthrough (§3).
- **An existing member who is new to the platform** (an account made in Zitadel outside the
  admission process, a roster import, or a magic link): S1–S5. The first login drops them into the
  walkthrough as well.
- **Existing member, new event.** S1 is already done, so the list is S2–S4 for the new event, plus S5b. S5a only shows if they never answered it.
  Nothing needs to remember "they haven't seen it" — the missing participation row *is* the signal.
- **Two events open at once** (concurrent cycles exist): one group per event, newest first, each
  with its own S2–S4. The overall count spans both.

## 3. The guided walkthrough (`/getting-started`)

`/welcome` becomes the first step of a single-column stepper at `/getting-started`, with the
remaining steps after it. Same page, one step visible at a time, a step list alongside.

- **Step 0, orientation — three cards, skippable.** The spec's "bite-size tutorial". What Orchard
  is for, what a task is, where your list of to-dos lives. No more than three; each a sentence and
  a picture. "Skip intro" is a real link at the top.
- **Each step is its own server-rendered page** (`/getting-started/about`, `/event/[id]`,
  `/questions`, `/task`) using the forms that already exist (`ProfileQuestionForm`, the
  participation form, the claim button). This keeps it working without JavaScript and keeps the
  back button meaningful.
- **Every step has "Do this later".** It moves on without completing; the step stays on the list.
  Nobody is trapped.
- **Leaving the walkthrough is always one click away** ("Go to dashboard"). Coming back resumes at
  the first incomplete step.
- **The task step** shows the 2–3 fitted suggestions `listTaskFitSuggestions` already ranks, plus
  open shifts for the event, plus "Browse everything" to the board. Claiming happens in place.
- **The "Help welcome new people" step (S5)** puts its two questions on one screen, and each one
  can be answered without the other:
  - **Recruitment mode.** Two lines say what it does: you get an alert when someone applies, and
    you see interviews that still need times. A third says you can turn it off any time from
    Recruitment. The two choices, "Turn it on" and "Not right now", carry equal weight. Turning it on
    adds one optional link, "Offer your times for the next two weeks", which goes to the
    standing-availability grid that already exists.
  - **Accompanying.** "How many new people could you accompany at {event}?" as a radio group:
    *None this time*, *1*, *2*, *3*. One line explains it: about an hour a week, being someone a
    newcomer can ask questions of. Nobody is assigned from this. It only puts your name forward
    (D8).
  - **On a later event** only the accompanying question comes back, because recruitment mode is a
    standing setting.
- **Finish screen.** "You're all set" with what they chose (event status, their task), and the
  indicator goes away.

**Login redirect.** `firstLoginDestination` changes to: incomplete checklist **and** this is the
first login since the list became non-empty → `/getting-started`; otherwise the usual. A stored
`?next=` still wins (it's what the person was trying to reach) — the indicator (§4) is what makes
that safe now, because it follows them there.

## 4. The indicator that doesn't go away

Two surfaces, the same data:

1. **App-shell progress chip** — in the sidebar under the community name (in the mobile top bar on
   phones): "Getting started · 2 of 4". It links to `/getting-started`. Shown on every app page
   until the list is empty. **Not dismissable** (that's the ask), but small, and never a modal or
   overlay.
2. **Dashboard card** at the top of the dashboard — the full list with each step's state and its
   one action ("Choose a task →"). This replaces the current onboarding panel's "Done" button: the
   panel's content moves into the walkthrough, and the card leaves when the work is done.

Progress is always given **in words** ("2 of 4 done") as well as a bar, never as a colour alone.

## 5. Accessibility and ease of use

Target: **WCAG 2.2 AA**, and checked with a screen reader (VoiceOver on iOS + macOS) before it ships.

- **Structure.** The step list is an `<ol>`; the current step has `aria-current="step"`; each
  item's state is text ("Done", "Not started", "Skipped for now"), with the check icon
  `aria-hidden`. The bar is a native `<progress value="2" max="4">` with a visible text label.
- **Focus.** On arriving at a step, focus goes to its `<h1>`, so screen reader users hear where they
  are. A polite live region announces "Step 2 of 4 saved" after a submit. Errors: an error summary
  at the top that links to each field, plus inline messages tied by `aria-describedby`.
- **Skip link.** Add an app-wide "Skip to content" link (none exists today) — this work touches the
  shell anyway.
- **Targets and motion.** Every control ≥ 44×44 px; no animation the walkthrough depends on;
  `prefers-reduced-motion` honoured for the progress bar.
- **No time limits, no loss.** Each step saves on submit; leaving mid-way loses nothing already
  submitted. No session-expiry surprises inside the flow.
- **Plain language.** Short sentences, one question per screen where it's a decision ("Are you
  coming?"), an explanation of *why* we ask only where the reader would otherwise worry (e.g. the
  emergency contact).
- **Works without JS**, because every step is a server action + redirect.
- **Zoom/reflow.** Single column, readable at 320 px wide and at 200% zoom with no horizontal
  scrolling.
- **Language.** UI copy stays English for now (no i18n exists); dates go through the
  date-locale work when that lands.

## 6. Decisions (proposed)

- **D1 — Computed, never stored.** No `checklist_item` table. One function,
  `getGettingStarted(memberId)` in `src/lib/getting-started.ts`, returns the groups and steps from
  live data. Both the chip and the card call it. *Why:* the spec's Dashboard rule, and it means a
  new event "re-opens" the list without any trigger code.
- **D2 — Persistent, not blocking. (Decided 2026-12-12: "Only remind.")** The chip stays until
  done; nothing is locked. *Why:* the
  codebase's long-standing "a redirect, never a barrier" posture (`first-login.ts`), and because a
  locked app punishes exactly the people who log in on a phone between other things.
- **D3 — Separate "confirmed" from "seen".** Add `member.profile_confirmed_at`, set only by
  *completing* About you. `profile_completed_at` keeps meaning "was offered once" so existing
  members aren't all bounced back. Backfill: existing members with a non-derived name count as
  confirmed (see Q3).
- **D4 — Retire `has_completed_onboarding`'s "Done" button.** The onboarding panel's content moves
  into the walkthrough; the flag is kept for history and stops being read by the dashboard.
- **D6 — Recruitment mode is the existing subscription, asked once.** "Recruitment mode" is
  `recruitment_subscription` (spec §Recruitment: "a standing opt-in (not a task claim) any
  qualifying member can activate", never lapsing by itself). S5 asks for a choice, not a yes. Both
  answers complete it, because the point is that every member has been asked, not that every
  member says yes. It is a standing setting, so it is asked once ever and never again per event.
  Existing members who have already touched the toggle have a row and never see S5. No new column
  and no migration. *Product owner, 2026-12-12: "Yes, member opt-in."* (The audience is narrowed
  by D7.)
- **D7 — S5 is for existing members only.** *Product owner, 2026-12-12:* the "help welcome"
  screen shows only to existing members, never to people who joined through the application
  process. Someone whose Zitadel account was made outside that process counts as an existing
  member who is new to the platform. **Telling them apart:** today nothing stores whether
  admission *created* a member or *linked* one who already existed (`admission.ts` around line 314
  knows this as `created`, but throws it away). Add `member.joined_via_admission_id` (nullable,
  FK `admission`), set in the same insert that creates the member there. Backfill it from
  `admission.admitted_member_id` where the member's `created_at` is not earlier than the
  arrival's `created_at`. A member who existed before applying was linked, not created. Null
  means an existing member, whichever way the account was made.
  - From their second event they are eligible like anyone else (Q1b).
- **D8 — Accompanying capacity is per event, and only puts names forward.** *Product owner,
  2026-12-12:* accompaniment is part of recruitment, and should not always fall on the people
  doing interviews. Today `ensureAccompaniment` (`src/lib/accompaniment.ts`) suggests exactly
  those people: the evaluators who said yes, the inviter, and the supporters. Proposed:
  - **New table** `accompaniment_offer(cycle_id, member_id, capacity smallint 0–3, created_at,
    updated_at)`, unique on (cycle, member). It is per event because capacity changes across a
    season (the same reasoning as the phase-scoped capacity questions). It is editable any time
    from the Recruitment page and the event's participation page.
  - **A fourth suggestion reason**, `offered`. When an accompaniment is made, everyone with an
    offer for the newcomer's event who holds fewer open accompaniments than their capacity is
    added to the task's suggestions with that reason. If the arrival has no event, the next open
    event's offers are used.
  - **It keeps the accompaniment plan's rule** (§3.4): nobody is assigned, nobody is ranked. People
    who offered are simply also in view. The suggestion list orders `offered` people before
    `said_yes` people *who did interviews*. That is ordering, not ranking, and it is the part that
    spreads the load.
  - **Never above capacity.** Someone at capacity is not suggested again until an accompaniment
    they hold ends. They can still claim one by choice, like any task.
- **D5 — Cheap on every page.** The chip's query runs per request in the shell. It must be one
  round trip of indexed counts, or cached per request; measured before merge.

## 7. Slices

- **A — the list and the card.** `getGettingStarted`, the dashboard card, the shell chip, the skip
  link, `profile_confirmed_at` + backfill. Useful on its own: everyone sees what's left.
- **B — the walkthrough.** `/getting-started` steps, the redirect change, retiring the old panel
  and `/welcome` (redirect it to `/getting-started/about`).
- **C — new-event nudges.** A `new_event` notification category (push/email per the existing
  preferences), sent once when an event opens to people in its window.
- **S5 ships with B.** S5a needs nothing new (D6). S5b and D7 need one migration:
  `member.joined_via_admission_id` + backfill, and the `accompaniment_offer` table. They also
  need the `offered` suggestion reason in `ensureAccompaniment`. The Recruitment page gets the
  same capacity control, so it can be changed outside the walkthrough.
- **D** — an organiser view of "who hasn't finished" — deliberately
  not in A–C; it's a different audience.

## 8. Tests

Per slice, against real Postgres as usual: each step's done/applies rule (including not-coming
dropping S3/S4, deferrals, two open events), the redirect choice, and the backfill. For S5:
applicants never see it, Zitadel/import/magic-link members do, S5a doesn't come back once answered,
S5b does come back per event, and `ensureAccompaniment` suggests `offered` members only below capacity. An axe pass
on each walkthrough page in the verification step, plus a manual VoiceOver run.

## 9. Open questions for the product owner

- ~~**Q1 — What is "recruitment mode"?**~~ **Answered 2026-12-12: the per-member opt-in**, which
  turns out to exist already as the recruitment-mode subscription (D6).
- ~~**Q1a — Should brand-new members be asked?**~~ **Answered 2026-12-12:** only existing members,
  never people who joined through an application (D7).
- ~~**Q1b — When does an applicant count as existing?**~~ **Answered 2026-12-12: from their second
  event.** S5 appears for them from the first event that opens *after* the one they were admitted
  for (or after their admission, if it had no event).
- ~~**Q1c — Ceiling for accompanying?**~~ **Accepted 2026-12-12:** 0–3, a constant.
- ~~**Q2 — Persistent chip, or something stronger?**~~ **Answered 2026-12-12: only remind** (D2).
- ~~**Q3 — Does skipping "About you" count as done?**~~ **Accepted 2026-12-12:** no. Existing members
  are backfilled as done if their name differs from their login email's local part.
- ~~**Q4 — Which questions belong in S3?**~~ **Accepted 2026-12-12:** questions tagged for the
  `onboarding` surface, plus required per-event ones.
- ~~**Q5 — Must S4 be a task?**~~ **Accepted 2026-12-12:** a task or a shift.

## Slice A as built (2026-12-12)

- **Groups.** The list is one "About you" group plus one group per *open* event (`listOpenCycles`),
  soonest first. §2's "whose joining or returning window includes this member" was not applied: no
  existing helper answers it per member, and every open event already gets a "coming?" card on the
  Dashboard. Revisit this if a community runs an event that only some members may join.
- **S3 is split in two.** Once-ever questions sit under "About you" ("A few questions about you"),
  and per-event and phase questions sit under their event ("Questions for this event"). Each step
  shows only if the community has at least one question of that kind tagged for onboarding or
  marked required.
- **S1 is titled "Your name and contact details"**, because "About you" is the group's name. It
  links to `/welcome`, which now bounces only *confirmed* members away.
- **S4's link is `/board`.** The board has no filter that narrows to one event's unclaimed tasks;
  slice B's task step will show suggestions in place.
- **A finished group folds** to one "All done" line.
- **The required-questions strip** on the Dashboard is hidden while the checklist is up, to avoid
  saying the same thing twice.
- **D5:** the shell's cost is one questions query, plus `listOutstandingQuestions` narrowed to the
  checklist's questions, per event, plus two `selectDistinct` lookups for tasks and shifts across
  all events. It was not measured under load.

## Slice B as built (2026-12-12)

- **Pages.** `/getting-started` (the three intro cards; once seen, it resumes at the first
  unfinished step), `/about`, `/questions` (with `?cycle=` for an event's), `/event/[cycleId]`,
  `/task/[cycleId]`, `/help` (with `?cycle=`), and `/done`. They sit outside the app shell, in one
  frame (`WalkthroughFrame.tsx`): the step list with a `<progress>` beside the step on a wide
  screen, folded into a "All steps" disclosure above it on a phone; "Go to the dashboard — finish
  later" in the header; a skip link; focus moved to the step's `<h1>` on load; saves confirmed in a
  polite live region. Every checklist step's link now points into the walkthrough, and so does the
  sidebar box.
- **"Do this later" moves on, not back.** `nextHrefAfter` returns the next *unfinished step after
  this one*, so skipping never loops; with nothing after it, the finish page, which lists whatever
  was skipped.
- **The about step is the old `/welcome` form**, moved (`git mv`). Its skip button is gone; "Do this
  later" is a plain link. `/welcome` redirects to `/getting-started/about`. Answers carried over
  from an application (`PrefilledAnswersReview`) are reviewed on this step.
- **The questions step** reuses `/questions`' list, extracted to `src/components/QuestionGroup.tsx`,
  narrowed to the questions the checklist counts and to those still owed. It stays on the page
  until every question on it has an answer, then moves on.
- **The event step** asks status and dates only. It leaves out times, meals and the note, which
  `declareParticipation` reads as "keep what's there".
- **The task step** shows up to three fitted suggestions (`listTaskFitSuggestions` now takes a
  `cycleId`), topped up to five with the event's newest open tasks (`listOpenTasksForEvent`), since
  a newcomer with no tags or axis answers has no fit signal at all. Claiming goes through
  `claimOrRequestToJoin`, so a task that needs approval becomes a request and the step stays open.
  The "how do you like to work?" axes from the old panel are an optional disclosure here.
- **The login redirect** (§3) needed a column: `member.getting_started_shown_at`, stamped when a
  login is sent to the walkthrough. A login goes there when the checklist isn't finished and either
  it has never been shown, or a group with unfinished steps belongs to an event whose `started_at`
  is later than that stamp. A draft event (no `started_at`) never triggers it. The backfill copies
  `profile_completed_at`, so everyone who saw the old screen is sent to the walkthrough once, on the
  first login after an event opens. `firstLoginDestination` is now async and takes the whole member
  row.
- **The old onboarding panel is gone** from the Dashboard, with its four actions.
  `hasCompletedOnboarding` now means "has seen the intro cards", which are cut to three.
- **S5 (D6–D8).** Recruitment mode is asked once ever when the module is on, but not of someone who
  holds a recruitment-granting task, because they are alerted to every application anyway. Where
  Recruitment is open to everyone it *is* asked, since only subscribers are alerted there. The
  accompanying question is asked per event of members who said coming or maybe (not of someone who
  hasn't answered yet), when `community.accompaniment_enabled`. For a member the application process
  created, both wait for an event that started after their admission. Both questions share one page;
  "Do this later" skips both.
- **D7's backfill** sets `joined_via_admission_id` from the earliest admission whose
  `admitted_member_id` is the member and whose `created_at` is not after the member's `joined_at`
  (the member table has no `created_at`).
- **D8.** `accompaniment_offer` has a check constraint for 0–3 and cascades with its event.
  `ensureAccompaniment` reads offers for the arrival's event, else the next open event with a start
  date still ahead, and adds everyone whose capacity exceeds the open accompaniments they hold
  (across all events). The Recruitment page has the same control, one row per open event, and
  now also shows its `?error=` messages, which it never did.
- **Not done:** the axe pass and the VoiceOver run from §8 (keyboard and structure were checked in
  the browser instead).

## Slice C as built (2026-12-12)

- **`new_event`** is a new notification category in "Messages and news": **email on, push off by
  default**. The plan said "push/email per the existing preferences". The push plan's rule is
  that the default is quiet, and only things asked of you or about to happen ring a phone. So this
  follows `community_announcement`: it goes to everyone, and a member opts into the ring.
- **Who:** every member of the community except whoever opened the event. "People in its window"
  was not applied, for the same reason as slice A: the checklist asks every member about every
  open event, and the two must agree.
- **When:** right after the event is created, from all three places one can be (a blank event, a
  clone, a task-pack import), in `notifyEventOpened` (`src/lib/cycles/notify-opened.ts`). An event
  has no other way to open, so "sent once" needs no marker or migration. It is best-effort and
  never fails the creation.
- **What:** the push says "{event} is open" with the dates and "Are you coming?". The email
  (`sendEventOpenedEmail`) says the same. Both link to the walkthrough's step for that event.
- `formatEventDates` moved to `src/lib/event-dates.ts`, so the cycle code can use it without
  importing the checklist, which imports the cycle code.
- The task-pack path is wired the same way but has no test of its own; the blank and clone paths do.

