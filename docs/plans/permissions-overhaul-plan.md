# Permissions Overhaul Plan

**State:** Built

**Status:** design, being built slice by slice on `feat/permissions-overhaul`. Built so far: slice 6 (admin bootstrap), slice 1 (curation grant and gates; migration `0141`, `src/lib/curation.ts`) slice 2 (grant tiers and branch links; migration `0142`, `src/lib/grant-attach.ts`, `src/lib/branch-permission-modules.ts`) slice 3 (multi-cardinality everywhere; no migration), slice 4 (autocomplete field and the settings overview; no migration), slice 7 (confirmation and admin succession; migration `0143`, `src/lib/tasks/confirmation.ts`, `src/lib/admin-succession.ts`) and slice 8 (founding setup walkthrough; migration `0145`, `src/lib/founder.ts`, `src/lib/founding-setup.ts`, `/setup`). Everything else is still design. It supersedes
§3 (task curation) of `groups-and-credentials-plan.md`, which now points here.

**Principle (unchanged):** *authority follows tasks.* Nobody holds a role. A person can do
something because they hold a task that carries the grant, and the grant's reach comes from where
that task sits. This plan keeps that, closes the gaps, and moves the day-to-day handing-out of
grants from the admin to the people who coordinate each area.

---

## 1. Current state (verified against the code, 2026-12-13)

### Tasks are almost entirely ungated

Every task action needs only `requireMember` / `requireWriteMember` (`src/lib/api.ts:27`): a
logged-in member who is not in View-as.

| Action | Gate today |
|---|---|
| Create a task directly (`createTask`, `src/lib/tasks/crud.ts:176`; `POST /api/tasks`) | Any member. Bypasses proposals entirely. |
| Activate a proposal (`activateProposal`, `src/lib/proposals/crud.ts:138`) | Any member. The spec says branch coordination does this; the code does not check. |
| Edit title, description, branch, event, phase, tags, effort, capacity, `critical` (`updateTask`, crud.ts:419) | Any member, on any task. |
| Change openness on a task that carries a grant | Admin (crud.ts:520-534). |
| Move a task carrying a single-cardinality grant to another event | Admin. |
| Add/edit/remove requirements and dependencies (`requirements.ts`, `dependencies.ts`) | Any member. A safety gate any member can delete is not a gate. |
| Delete (`deleteTask`, crud.ts:574) | Creator only, and only while unclaimed. Coordinators and admins cannot. |
| Attach permission grants (`updateTaskPermissionGrantsAction`, `tasks/[id]/actions.ts:823`) | Admin. |
| Milestones confirm/done/delete, subtasks | Current holder. |
| Approve a join request, nominate, waive, signal, escalate | Coordination (or holders where nobody coordinates). |

### Grants

- `permission_grant(module_key, task_id)` (`src/db/schema/permission-grant.ts:63`), 15 modules
  (`src/lib/permissions.ts:10-26`). Scope comes from the granting task's placement: cycle-placed
  means that event; cycle-less means community-wide, or branch-wide for `branch_coordination`.
- **One task per scope for 9 of the 15 modules.** `MULTI_CARDINALITY_MODULES` (permissions.ts:251)
  lists the six exceptions. `setPermissionGrant` (:725) silently *replaces* the existing task, so
  a holder can lose authority without anyone noticing.
- **Only an admin attaches grants** (before slice 2), either from Settings → Access & permissions
  (`settings/tabs/PermissionsTab.tsx`, one row per module with a modal) or from the task edit page's
  checkbox list (`src/components/tasks/PermissionGrantFields.tsx`, one checkbox per module).
- **Budget was the one module a task could not carry (until slice 2).** `TASK_GRANTABLE_PERMISSION_MODULE_KEYS`
  (permissions.ts:33) filters it out; `copyPermissionGrants` (:953), pack export, pack import
  (`task-packs/import.ts:368`) and pack files (`file.ts:107`) all skip it. The reasons (comments at
  permissions.ts:29-32): a cloned or imported event must never appoint a budget owner, and a generic
  checkbox or forged POST must not become a second route to the owner. The second reason exists
  only because the task form was a weak path; once grant attachment is properly gated it goes away.
  The first reason is real but applies to other modules too.
- **Branches carry no grants.** Kitchen authority follows the event (`src/lib/kitchen/access.ts`),
  not the branch. Nothing links a module to a branch.
- **Coordination** is any task carrying `branch_coordination` or `community_coordination`
  (`src/lib/coordination.ts:153/164`). Today it is "matching" only: nominating, waiving, join
  approval, escalation, check-ins. It cannot shape tasks or hand out grants.

---

## 2. Design

### 2.1 Curation: a separate grant that coordination holds by default

Two new module keys, mirroring the coordination pair:

- `task_curation`: covers tasks in the granting task's branch, across every event; when the
  granting task is placed in an event it covers that whole event instead, any branch (placement
  decides scope, exactly as for `branch_coordination`).
- `community_task_curation`: covers the whole community (or one event when placed in one).

Multi-cardinality, no rank between co-holders, same scope resolution as coordination. A person's
authority is the union of what they hold.

**Why separate, when the same people will usually hold both:** every gate checks *curation*, never
coordination. A community that later wants to split "matching people" from "shaping tasks" moves
the curation grant to a different task. That needs no code change and no re-audit of gates. Folding
curation into coordination would make that split a code change touching every call site below.

**Default:** every coordination task also carries the matching curation grant (§4). In the UI the
two read as one thing until someone separates them.

**What curation gates:**

- Creating a task directly, and activating a proposal onto the board.
- Structural fields: branch, event/phase placement, `critical`, openness (including endorsement
  threshold and browse period), requirements, dependencies.
- Deleting a task, claimed or not. A creator can still delete their own unclaimed task.
- Moving a task between branches needs curation over both the source and the destination.
- Attaching or removing grants on tasks in scope, limited by §2.2.

**What stays with the task's holders (unchanged):** title, description, effort and magnitude,
capacity (an owner can raise it to ask for help), next check-in, milestones, notes, subtasks and
every lifecycle action. Curators can edit these too.

**Anyone can still propose a task.** Only activation moves to curators.

### 2.2 Who may attach which grant

**Built (slice 2, `feat/permissions-overhaul-s2`).** The table and rules below are enforced by `resolveGrantAttach` / `canAttachGrant` in `src/lib/grant-attach.ts` on the task edit action and on proposal activation, and the branch ↔ module links are editable in Settings → Access & permissions → Branch links. Two choices the plan left open: the sensitive tier asks `requireAdmins`, so the Admins bootstrap counts (a community with no held Admins task still lets every member set itself up); and curation that is merely *open to everyone* does not count for attaching grants (it would widen what only an admin could do; plan §4), only granted curation does, as for deletion.

Each module gets one of three grant tiers:

| Tier | Modules | Who attaches it |
|---|---|---|
| **Sensitive** | admin, support (View-as), backstop, budget, conflict_team, announcements | Admin only. Never copied by event cloning, pack export or pack import. |
| **Branch-linked** | Any non-sensitive module the admin has linked to a branch (e.g. kitchen → Fruit) | Curators of that branch, on tasks in that branch. Community curators and admins anywhere. |
| **Unlinked** | Every other non-sensitive module | Community curators and admins. |

- The admin keeps the **branch ↔ module links**. This is the only thing that has to come from
  someone who knows how the community is set up; everything below it is decided in the branch.
- A curator can attach a grant only to a task inside their own curation scope. The grant's reach
  is still the task's placement, so a Fruit curator handing out kitchen on a Fruit task gives
  kitchen authority for that task's event, exactly as today.
- Coordination and curation grants themselves: branch curators may attach `branch_coordination`
  and `task_curation` within their branch (to hand off or share the role). Only community curators
  and admins attach the community-wide pair.
- Budget loses its special case: it becomes an ordinary sensitive module. The "no second path"
  concern is met by the gate, and the clone/import guarantee now covers all six sensitive modules.
  `holdsBudgetGrant` vs `isBudgetOwner` (money confirmation needs a real holder) is unaffected.

**New storage:** `branch_permission_module(community_id, branch_id, module_key)`, PK on all three,
changes logged to `settings_change` as the other permission settings are. The tier itself is a
constant in `permissions.ts`, like `NON_OPENABLE_MODULE_KEYS`, not a setting.

### 2.3 Every module allows several tasks

**Built (slice 3, `feat/permissions-overhaul-s3`).** `MULTI_CARDINALITY_MODULES` and
`setPermissionGrant` (with its scope advisory locks and the move-collision check in
`updateTask`) are gone; `addPermissionGrant` is the one attach and `permission_grant` needed no
migration (it never had a unique key). The pieces §7 listed: the backstop is set-based
(`resolveBackstopHolders`, `isBackstopForScope`, `notifyBackstopOfHardFlag` to every holder, the
task page and board name all of them; outgoing holders no longer count), and the budget's money
paths are atomic (guarded `UPDATE ... WHERE status = <expected>` inside the transaction that
posts the transfer for confirm/reject entry and payment, approve/decline/close proposal, plus a
row lock and re-check in `settleEventBudget`, a lock-then-look-again in `reverseEntry`, and a
per-scope lock in `payBack`; the loser gets a `ConflictError`; interleaving tests in
`tests/budget-co-holders.test.ts`). Smaller finds: `isShiftManagerForScope` and
`requireShiftManagerForScope` took only the first manager, so a second holder was refused (now
membership), recruitment's "pick one" reads (filing task for the interview poll and the
accompaniment task, the poll organizer) are deterministic, `listMyAnnouncementCycles` is
`DISTINCT`, `listConflictTeamMemberIds` is deduplicated, and the "managed by" lines join names.
The edit page shows "Already granted by X; both tasks will hold it" instead of
"checking this moves it here" (slice 4 keeps it as a hint on the Permissions option); the proposals page
no longer warns. The two deprecated shims (`allowsMultipleGrants`, `setPermissionGrantAction`) were
deleted by slice 4. Pre-existing and left alone: the recruitment hub's
`evaluatorCount` counts distinct holders across all scopes, not per scope.

Drop single-cardinality. `setPermissionGrant`'s replace path goes; adding a grant never removes
another. Where a module has real "the owner" behavior, decide per module (§6):
co-holders all act, notifications go to all of them, and the UI shows a plain warning ("Budget is
already held by *Treasurer 2027*; both tasks will hold it") instead of a silent replacement.

### 2.4 Autocomplete instead of checkboxes

**Built (slice 4, `feat/permissions-overhaul-s4`).** `PermissionGrantFields` is a `ChipTypeahead` on the task edit page and the proposal activation form (shown to anyone who can attach at least one module); Settings → Access & permissions is the overview (holders, placements, links to tasks), with open toggles, Branch links and admin-only attach of the sensitive tier. The old Replace flow and `setPermissionGrantAction` are gone.

- **On a task:** one "Permissions" field of chips with a typeahead. It offers only the modules the
  viewer may attach *on this task* (per §2.2), each with its one-line hint from `permissions.ts`.
  Read-only chips for grants the viewer cannot remove. Replaces `PermissionGrantFields`. No generic
  combobox exists in `src/components/ui`; build one following
  `src/app/(app)/kitchen/RecipeTypeahead.tsx` (client-side, options as props).
- **Settings → Access & permissions** becomes an overview and the admin's tools:
  who holds each module and where, a branch-links editor ("Fruit may hand out: kitchen ×,
  [add…]"), open-to-everyone toggles, and admin-only attach for the sensitive tier. Attaching
  ordinary grants mostly moves to the task page.
- The same rules apply on proposals: a curator activating a proposal sees the same field.

### 2.5 Autonomy safeguards

- Every grant change and structural edit goes to the existing change log with actor and scope.
- A task's holders are notified when a grant is added to or removed from their task, or a
  structural field changes, so they can push back.
- Curation cannot reach outside its scope and cannot touch the sensitive tier, so no curator can
  grant themselves or anyone else admin, money or View-as.

### 2.6 Endorsement and confirmation are the community's choice

Which tasks are chosen by endorsement, and which need their holders to confirm they are carrying
on, are decided by the community, task by task. Code does not require either for any module. Both
are structural fields, so changing them needs curation over the task (or admin, for a task that
carries a sensitive grant).

**Endorsement (built, but admin's enforcement does not hold).** `community_endorsed` openness
exists with candidacy, endorsements, a threshold and a browse window (`src/lib/tasks/
endorsements.ts`). Admin is the only module that tries to require it, and the attempt fails:

- Attaching the admin grant does not check the task's openness
  (`updateTaskPermissionGrantsAction`, `tasks/[id]/actions.ts:823`), so an open task can carry
  admin and be claimed through the ordinary claim path.
- `community.adminsEverClaimed` is only set when an *endorsement* confirms a holder
  (`endorsements.ts:136-155`). An ordinary claim never sets it, so `requireAdmins`
  (`settings/admins.ts:60`) stays in its bootstrap state and lets **every member** through. The
  holder looks like the admin; in fact everyone is.
- A threshold of 0 confirms a candidate instantly, so "endorsed" can also mean zero endorsements.

**Change:**

- `requireAdmins` counts any holder of an admin-granting task, whatever its openness. The
  `openness = 'community_endorsed'` filter and the "cannot change an Admins task's openness" refusal
  (`crud.ts:535`) are removed.
- The bootstrap latch is set by the first holder of an admin-granting task, however they got it
  (claim, endorsement, nomination or waiver), not only by endorsement. This fixes the
  everyone-is-admin state above and can ship before the rest of the plan.
- The founding setup (§4.1) suggests endorsement for the Admins and coordination tasks it creates;
  the community can change that.

**Confirmation (new).** A task gets a "holders confirm they are continuing" setting. The community
sets a default period (for example 12 months) and can override it per task.

- Each task is confirmed on its own, even when one person holds several: every task carries its
  own responsibility.
- Reminders start a month before the due date; the task shows "awaiting confirmation" to whoever
  curates or coordinates its scope.
- A missed confirmation makes the holder outgoing (`task_assignment.isOutgoing`, which handovers
  already use). They keep the task but lose any grant it carries, and the task reopens for
  candidates through its normal openness. One rule decides this everywhere (`holdsGrants` in
  `src/lib/grant-pause.ts`, applied by every grant resolver, the admin latch and the founder
  stand-in): a holder has a task's authority unless they are a shadow, their grants are paused,
  or they lapsed or were displaced; a holder who merely stepped back (`isOutgoing` alone) keeps
  it until they actually leave, so a handover never leaves a gap.
- Confirming is one click, on the task and from the notification. It does not re-run endorsement.
- Reuse `task.nextCheckinAt` and the existing check-in reminders where they fit, instead of adding a
  second reminder system.

### 2.7 Admin succession by event

Admin is community-wide however its task is placed, so placement can only mark *renewal*, not
scope. The intended rule (not what the code does today):

- **One open event at a time.** An admin-granting task may sit in at most one open event. Attaching
  admin to a task in an open event, or moving such a task into one, is refused while another open
  event has an admin-granting task. That removes the overlap question.
- **Succession.** Once a newer event's admin-granting task has a holder, admin-granting tasks in
  older events stop conferring admin. "Newer" means the event that started later.
- **An event without an Admins task changes nothing.** A reunion weekend leaves the current admins
  in place; the next event that appoints admins replaces them.
- **No gap.** The old grant keeps working until the new one has a holder, even after the old event
  closes.
- **Cycle-less admin tasks** are not superseded by events. They rely on confirmation (§2.6) if the
  community turns it on.
- Today the previous event's admin grant keeps working until someone removes it (comment at
  `permissions.ts:127-146`). This is a behavior change and needs a release note.

Coordination and curation do **not** use succession: their placement *is* their scope, so a
weekend event's coordinator and next summer's are different jobs. They rely on confirmation where
the community wants it. This includes `community_coordination` and `community_task_curation`: an
event-placed one covers that event only, so succession would need a separate permission, which
would confuse more than it helps. Decided: confirmation only.

**Built (slice 7, `feat/permissions-overhaul-s7`).** Choices the plan left open:

- **Clock and notices.** The clock is per assignment (`task_assignment.last_confirmed_at`, defaulting to the claim time; existing assignments were backfilled to the migration's `now()`), with one-shot markers for the two notices. `task.nextCheckinAt` is not reused: it is a parked task's single "look again on" date, and its reminders are attention levels, not notifications. The job (`runConfirmationJob`, registered beside the other five-minute jobs) follows the nomination-reminder pattern instead: notify through `notify()` under a new `task_confirmation` category (push off, email on by default).
- **Lapse is the handover state, plus a marker.** A miss sets `isOutgoing`, and `confirmation_lapsed_at` tells it from a holder stepping back. Lapse comes a day after the due-date notice (never before the holder has had the notice, however late the job runs). A lapsed holder's seat reads as open (`seatedCount` in `lifecycle.ts`, used by every capacity check) and they stop approving join requests; a lapsed endorsed task gets a fresh 14-day browse window if it has none running. The holding log closes their episode on lapse and reopens it on restore.
- **Restoring.** Confirming after a lapse restores the holder only if the task still has capacity for them without them (nobody else took the seat); otherwise it is refused and they stay outgoing. They cannot un-mark themselves as outgoing by hand.
- **Switching it on** starts every current holder's clock; otherwise a long-held task would be overdue at once. Cloning an event copies the two settings. Packs do not.
- **Succession** compares events by `start_date` (falling back to `started_at`; an event with neither is never superseded). "Open" is `closed_at IS NULL`, so a draft event counts. The one-open-event refusal is in `addPermissionGrant` and in `updateTask` (moving into an event); `requireAdmins`, `isAdminHolder` and the tier-request confirmers read `listConferringAdminTaskIds`.
- **Review fixes (`0147_permissions_review_fixes`).** Succession is stamped (`task.admin_superseded_at`, set once when a newer event's admin task first gets a holder, never cleared); moving an admin-granting task between events and changing the start date of an event that holds one need `requireAdmins`. A voluntarily outgoing holder is asked to confirm like anyone (stepping back keeps authority, not a way out of the clock). A finished task asks nothing.
- **Not done:** log entries for the two confirmation settings and holder notifications of changes belong to slice 5; objections (7b) are separate; the dashboard has no personal "confirm" card, the notification and the task page carry the action.

### 2.8 Objections to a holder (decided: option E)

**What exists today.** Nothing lets a member object to someone holding, or standing for, a task.
Endorsement is support-only: you can endorse a candidate but not oppose one. Things that come close:

| Mechanism | Who sees it | Does it hold anything up? |
|---|---|---|
| Anonymous task signal (`tasks/signals.ts`, spec "Anonymous task signal"): four fixed choices, no text | Coordination for the branch | No. A nudge nobody has to answer. |
| Escalation | Every coordinator | No. Puts a task on the shared queue. |
| Conflict report (spec "Conflict management") | Conflict team, with recusal | No hold. Acknowledged within a window (24h default), then a conversation. |
| Recruitment community-check concern (spec around line 1213) | Mediation body; objector shielded | **Yes, indefinitely.** A standing concern holds the arrival until mediation clears, upholds, overrules (majority or quorum plus a note) or asks for more. No timer ever decides. |

Recruitment is the only place an objection blocks, and it is the slow case the question worries
about: it waits on a mediation body that nobody holds by default.

**Options for an objection at confirmation (or at any time):**

- **A. Signal only.** An objection is a richer task signal sent to coordination (and the mediation
  body, if one exists). Confirmation goes ahead. Light, never stalls, easy to ignore.
- **B. Hold, as recruitment does.** A standing objection blocks confirmation until mediation
  settles it; the holder is outgoing meanwhile. Takes objections most seriously, but can leave a
  task without authority indefinitely, and depends on a responsive mediation body.
- **C. Hold with a clock, status quo meanwhile.** The holder keeps the task and its authority while
  an objection is reviewed. If it isn't settled by a community-set deadline, a community-set default
  applies (carry on, or reopen the task). Never stalls, but a timer decides, which recruitment
  deliberately refused.
- **D. Back to the community.** An objection (or a community-set number of them) turns the
  confirmation into a fresh endorsement round, with the current holder as a standing candidate and
  others free to stand. The holder keeps authority until the round closes. It needs no mediation
  team, and the browse window bounds it in time. It asks "does this person still have support?",
  which is what endorsement is for. Risks: in a small community it can feel like a public vote on a
  person, and a single objector can force a round.
- **E. Split by kind.** The objector picks *about the work* ("not doing it", "not a good fit") or
  *about conduct or safety*. Work objections follow D. Conduct objections go to the existing
  conflict process, and the conflict team gains one new power: pausing the holder's grants (not the
  task) until they resolve it. Fast where speed matters, community-led otherwise, and it reuses what
  exists.

**Decided: E (2026-12-13).** Most objections are about fit and are best answered by whether the community still
backs the person (D). The rare serious one should not wait for an endorsement round, and the
conflict team is already the trusted, recusal-aware body for it. Whatever is chosen:

- The objector's identity follows recruitment's shielding: visible to whoever settles it, never to
  the holder by default.
- An objection needs a short reason, unlike a signal, because someone has to act on it.
- The community chooses how many work objections trigger a round (default 1? 2?) and whether
  objections can be raised at any time or only in the month before a confirmation is due.

**The authority rule (§2.6 and here).** A paused, lapsed or displaced holder keeps the task and loses *every* grant it carries, in every module, and a holder who merely stepped back keeps theirs until they leave; there is one predicate for it (`holdsGrants`), not a check per module.

**Built (slice 7b, `feat/permissions-overhaul-s7b`).** `src/lib/tasks/objections.ts`; tables `holder_objection` and `objection_round`, columns on `task_assignment` (`grants_paused_at`, `grants_paused_objection_id`, `displaced_at`), `browse_interest.objection_round_id` and `community.work_objection_threshold`. Choices the plan left open:

- **A one-off round, not a change of openness.** A task need not be `community_endorsed`: `objection_round` carries its own window (14 days) and threshold (the task's, else 2), and its candidacies are `browse_interest` rows tagged with the round, which the ordinary browse-window close-out ignores. While a round runs, `expressCandidacy`/`endorseCandidacy` use it instead of the task's openness. Nothing is seated early.
- **One round per task**, covering every holder who has reached the threshold; a second holder reaching it while it runs joins it.
- **Close.** A holder with enough endorsements continues (objections "answered by the round"). One without is outgoing with `displaced_at` set, which, like a lapse, opens their seat (`seatedCount`) and cannot be undone by hand; endorsed challengers are then seated while there is room. A round in which nobody is endorsed leaves the seat open.
- **Conduct.** A conflict report (reporter = objector, holder excluded) when anyone other than the holder and objector is on the team; else mediation; else admins (real holders, never the "everyone is admin" bootstrap). The conflict team settles by resolving the report, which also settles the objection and lifts the pause; mediation and admins settle with `resolveObjection`. The pause belongs to the objection that set it.
- **Pause is per task**, one `grant_pause` row (task, member) every resolver reads (`holdsGrants`, `src/lib/grant-pause.ts`), covering admin (including succession, so a paused newer admin does not suppress an older one), curation, coordination, backstop, budget, kitchen, recruitment, mediation, conflict team, support, announcements, feedback review, event scheduling, spatial planning, shifts, restricted-answer access and the nav pins. It does not pause the task itself, accompaniment or budget-section access (those follow holding the task, not a grant). Acting for the task (approving join requests, nominating, waiving, including as the coordination slot) does follow `holdsGrants`, after the final review. `tests/grant-pause.test.ts` walks `src/lib` and fails when a file joins `task_assignment` to a grant without it.
- **Who sees what.** The holder is told a round opened/closed or that their grants are paused, never who raised it or the handler's reason. Work objections are read by nobody but the objector (the round settles them).
- **Review fixes (`0147_permissions_review_fixes`).** (H5) A holder endorsed again closes the round with nobody else seated; endorsed challengers fill only the seats displaced holders free. The round's threshold is the task's own or `community.objection_round_threshold` (2), never below 1; `work_objection_threshold` is at least 1 (DB check); opening a round also tells the scope's coordinators and curators. (M1) The pause is a `grant_pause` row keyed on (task, member), so release and re-claim do not clear it. (M2) View-as never shows a holder their own case. (M3) The task API carries no pause state. (M4) An open conflict-team or mediation module counts as no team, so conduct concerns fall through to admins. (M5) A real admin other than the holder and objector can always lift a pause (seeing only the pause); a pause lasts at most `community.grant_pause_max_days` (30), with a reminder three days before and a log entry when it lifts by itself; an expired concern cannot pause again. (H3) A paused, lapsed or displaced holder cannot approve join requests, nominate or waive: those use `holdsGrants`, which also means a paused coordination-slot holder no longer waives (the earlier "not paused" list above no longer includes the slot).
- **Not done:** an "objections raised only near a confirmation" mode (decided against); a community queue page for mediation and admin routes (they are on the task page).

---

## 3. Enforcement

All checks live in the library layer (`src/lib/tasks/*`, `src/lib/proposals/crud.ts`,
`src/lib/permissions.ts`), never only in the UI. A shared helper, along the lines of
`requireCurationFor(actor, task)` / `canAttachGrant(actor, task, moduleKey)`, resolves:

1. Module open to everyone → allowed.
2. Actor holds community curation covering the task's event (or community-wide) → allowed.
3. Actor holds branch curation covering the task's branch and event → allowed, and for grants only
   if the module is branch-linked to that branch and not sensitive.
4. Admin → allowed (admin keeps full reach for structure and is the only route for sensitive
   grants).
5. Otherwise `ForbiddenError`.

Call sites to change: `createTask`, `updateTask` (structural fields only), `deleteTask`,
`activateProposal`, requirement and dependency writes, `updateTaskPermissionGrantsAction`, the
`POST`/`PATCH /api/tasks` routes, and the Settings grant actions. The MCP interface (not yet merged)
only proposes tasks, so it needs nothing beyond this.

---

## 4. Rollout without changing anyone's behavior

- Migration adds the two enum values and `branch_permission_module`.
- For every existing grant of `branch_coordination` / `community_coordination`, attach
  `task_curation` / `community_task_curation` to the same task.
- **Existing communities:** insert an **open** row for both curation keys. Nothing changes until a
  community closes curation deliberately, and when it does, its coordinators already hold it.
  The close-confirmation copy states what open means: *anyone can create tasks, change a task's
  requirements or criticality, and delete tasks.* Settings shows a standing nudge while it is open.
- **New communities:** curation starts **closed**. A founding setup walkthrough (§4.1) creates the
  first event and the first permission-holding tasks, so nobody is ever left unable to create a
  task.
- Existing single-cardinality grants stay as they are; dropping the limit only stops future
  replacements.
- Budget keeps being skipped on clone and import because it is in the sensitive tier, so that
  behavior is preserved, not reintroduced. The whole sensitive tier is skipped there now
  (`SENSITIVE_PERMISSION_MODULE_KEYS`), and importing a pack that carries any other grant needs a
  real Admins holder (`isAdminHolder`).
- **Closed is only as closed as Admin is.** Two behaviours that read oddly and are deliberate
  (security review M4): curation counts as open when *either* of its two keys is open, so closing
  one while the other stays open changes nothing; and Admin is the last step of every gate, but
  `isAdmin` is true for every member in the Admins bootstrap (no admin task held yet) or while
  Admin is open to everyone. Until Admins is really held, a "closed" curation module still lets
  everyone in. Acts that must not follow either rule use real curation (`isRealCuratorFor`:
  deletion) or a real admin holder (`isAdminHolder`: deletion fallback, pack import with grants),
  which ignore the open flag and the bootstrap. Settings should say so when it shows curation as
  closed (not yet built).
- Pack defaults: a coordination task in a pack carries both grants.

### 4.1 Founding setup walkthrough

A guided flow for whoever creates a community, in the style of the getting-started walkthrough
(`getting-started-plan.md`: computed steps, a visible "what's left", never a lock on the rest of
the app). It should take a few minutes. Every step shows sensible defaults that can be accepted as
they are, and each links to the full settings tab for later.

**Asked during setup** (things that are awkward to change once people are using the community, or
that the permission model depends on):

1. **Basics:** community name, time zone, language and date display.
2. **How you're organised:** branches, and whether you run events (`cyclesEnabled`); if so, create
   the first event. Membership model (cohort, rolling or fixed).
3. **What you use:** which modules to turn on (budget, kitchen, shifts, recruitment, spatial
   planning, event scheduling).
4. **Who holds what:** the basic permission-holding tasks from a preset list the founder can trim:
   Admins, community coordination (+ community curation), one coordination task per branch
   (+ curation), and one task per enabled module that needs an owner (budget, kitchen and so on).
   For each, whether it is chosen by endorsement and whether holders confirm yearly, with
   endorsement suggested for Admins and coordination. Then which branch may hand out which modules
   (§2.2), suggested from the modules just enabled.
5. **Claim:** the founder claims Admins and community coordination, or leaves them open for
   candidates. Until someone holds them, the founder is treated as admin and curator, so the
   walkthrough is never blocked.

**Shown as a quick review, not asked** (one screen, "these are the defaults; change any now or
later"): confirmation period, staleness days, nomination response days, input round interval,
recruitment admission rules, and accompaniment. Each row links to its tab.

**Left for later entirely:** branding and logos, SSO, forms, call defaults, privacy fields. The
getting-started checklist can point at them once the community is running.

Existing communities can open the same walkthrough from Settings to fill gaps. Its steps are
computed, so it only shows what is missing.

**As built (slice 8).** Choices the plan left open:

- **The founder** is the earliest member (joined date, then id): no column to maintain, and sign-up is the only way a first member exists. `community.founding_bootstrap` (new, default false) marks a community created by `getOrCreateCommunity`; every existing row is false.
- **The bootstrap is narrowed, for new communities only.** In a founding community, until an Admins task has a holder only the founder passes `requireAdmins` (today it is every member), and the founder is also a community-wide curator until a cycle-less Community coordination or Community task curation task has had a holder (latched in `community.curators_ever_claimed`, like `adminsEverClaimed`, so a later pause or lapse never brings it back). The two halves end independently. Communities with the flag false keep the old every-member bootstrap unchanged. `isAdminHolder` and `isRealCuratorFor` still ignore it.
- **Computed steps** (`computeFoundingSetup`): basics = time zone set and name not the placeholder; organisation = at least one branch, and an event if events are on; modules = a module is on, or Admins is held (none on is a legitimate answer, so it is inferred); who holds what = an Admins task and community coordination (or a coordination task in every branch) exist; claim = both held. The review is not a step.
- **Founder claim** uses `claimTask` directly, even on an endorsement-chosen task: nobody exists to endorse at the start. It is for the founder only, and only while the matching half of the stand-in is in force. Later holders go through the endorsement.
- **Confirmation (joined at the merge with slice 7):** the per-task choice calls `setTaskConfirmation` (off by default; only endorsement is suggested, for Admins and coordination), and the review's confirmation row shows the community default period and links to Settings, Operations. A community language is not a setting yet, so the basics do not ask for one. Staleness days and the input round interval have no Settings screen, so their review rows do not link. Membership model is now settable through `updateCommunity`.

---

## 5. Suggested slices

Each is a standalone feature, tested against real Postgres, verified in Docker, with a line in
`src/lib/docs/content/releases.ts` where members would notice it.

1. **Curation grant and gates.** Enum values, migration with defaults and open rows, the helper,
   gates on create/activate/structure/requirements/dependencies/delete. Closes the real hole.
2. **Tiers and branch links (built).** Sensitive tier constant, `branch_permission_module`, curators
   attaching grants, budget joins the ordinary path, clone/import filter generalised to the tier.
3. **Multi-cardinality everywhere.** Remove the replace path, per-module owner review (§6),
   co-holder warnings.
4. **Autocomplete and Settings overview.** Typeahead component, task-page field, proposals, the
   reworked Access & permissions tab with the branch-links editor.
5. **Notifications and log surfacing (built)** for grant and structural changes (§2.5). Grants were
   already logged by add/remove; they are now keyed by the task, clone, pack import and the
   backstop task log too, structural edits log as `task_structure` (migration 0144, an enum
   value; no new table), and holders get one `task_changed` push per action. A "Changes"
   disclosure on the task page reads the same rows.
6. **Admin bootstrap fix** (§2.6): the latch set by any first holder, and the openness filter
   removed. Small, independent, and worth shipping first because today every member can pass
   `requireAdmins` in communities whose admin was claimed without endorsement.
7. **Confirmation and admin succession** (§2.6, §2.7). **Built** (`feat/permissions-overhaul-s7`): see the note at the end of §2.7.
7b. **Objections** (§2.8). Needs 7; the conduct route needs the conflict-team grant pause. **Built** (`feat/permissions-overhaul-s7b`, migration `0146_holder_objections`): see the note at the end of §2.8.
8. **Founding setup walkthrough** (§4.1, built, `feat/permissions-overhaul-s8`). Needs slices 1 and 2.
   New communities now start with curation closed. See "As built" below.

Slice 1 can ship alone. Slice 2 needs 1. Slices 3 and 4 are independent of each other.

---

## 6. Open questions

- **Holder pushback:** is notification enough, or should a holder be able to revert a structural
  change to their own task?

## 7. Decisions made

- Curation is a **separate grant**; the coordination task holds it by default, so a community can
  split the two later without code changes.
- Sensitive tier: **admin, support, backstop, budget, conflict_team, announcements**, admin-only
  and never cloned.
- The admin sets **branch ↔ module links**; branch curators hand out linked modules inside their
  branch.
- **No module is limited to one task.** Reviewed per module (2026-12-13): most need only copy
  changes or a deterministic/deduplicated read. Two need real work in slice 3: **backstop**
  (`resolveBackstopHolder` picks one arbitrary holder and only that one has authority or is
  notified; becomes set-based, every holder acts and is notified) and **budget** (confirm/reject
  entry, approve/decline/close proposal and settle check status then write without a guard, so
  two holders could double-post; each gets an atomic status guard). Moving a grant-bearing task is
  claimed to need Admin in a `crud.ts` comment but is not checked; slice 1 gates it by curation.
- **Endorsement and confirmation are set per task by the community**, never required by code for
  any module. Admin's openness filter goes.
- **Confirmation is per task**: a person holding several confirms each, because each carries its
  own responsibility. The community sets the period and which tasks need it.
- **Admin-granting tasks sit in at most one open event**, and a newer event's admin supersedes older
  ones once it has a holder. An event without an Admins task changes nothing.
- **Objections are split by kind** (§2.8): work objections turn confirmation into an endorsement
  round with the holder keeping authority meanwhile; conduct or safety objections go to the conflict
  team, which can pause the holder's grants until it is resolved. Objectors are shielded.
- **Objection details:** the number of work objections that trigger a round is a community setting,
  default **2**; objections can be raised **at any time**, not only near confirmation; with no
  conflict team held, a conduct objection goes to the **mediation body**, then to **admins**, never
  to an endorsement round.
- **Coordination and curation, community-wide included, renew by confirmation only**, never by
  event succession: their placement is their scope.
- **New communities start with curation closed** and a founding setup walkthrough (§4.1) that
  covers basics, organisation, modules and the permission-holding tasks, with the remaining
  important defaults shown as a one-screen review. Existing communities start open.
- Grants are attached with an **autocomplete** on the task, not a checkbox per module.
