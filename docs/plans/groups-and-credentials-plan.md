# Groups, Credentials & Task Curation Plan

**State:** Planned

**Status:** design only. Nothing in this document has been built, migrated, or changed in the
schema. It is the output of scoping Orchard for a much larger event than the one it was built for
(roughly 2000 attendees, of whom a few hundred would hold tasks), and it answers four concerns
that came out of that conversation:

| Concern | Short answer |
|---|---|
| **Scale** — can a task-based system grow from ~35 to a few hundred active people? | Repeat the small unit instead of stretching it: groups of Peach Please size, with the org level seeing only aggregates. Measure before optimising (§8). |
| **Vision** — will purely task-based work lose direction in nebulous areas? | Direction becomes an ownable piece of work with a visible home, not a hidden duty. Task authoring is split from coordination (§3), and charters live in the Library (§7). |
| **Criticality** — some roles can't be claimed by anyone who asks. | A credential system with a scoped confirmer, an expiry and a non-waivable option, plus closing a hole where *any member can currently edit any task's requirements* (§3, §6). |
| **Community fatigue** — too many questions for too many people. | Input-round questions get an audience, resolved live from a derived notion of group membership (§4, §5). |

**Working principle, agreed with the user:**

> **Authority follows tasks. Audience follows involvement.** Who may *do* something is decided by
> the tasks a member holds (permission grants, unchanged). Who gets *told* something is decided by
> how involved a member actually is in an area — computed from the work they hold, adjustable by
> the member, and never carrying any authority.

Keeping those two apart is the main design constraint. A group that quietly granted power would
reintroduce the permanent-role pattern Orchard exists to avoid.

**Not numbered phases.** Per the project's convention, each slice in §9 is a standalone feature.

---

## 1. Current state (verified against the code)

- **Task authoring is not gated at all.** `POST /api/tasks` and proposal activation require only
  that the caller is a member (`requireWriteMember`). `updateTask` has no check on who is editing:
  any member can change another task's branch, `critical` flag, openness, capacity or tags. The
  requirement endpoints (`createRequirement`, `updateRequirement`, `deleteRequirement`) check only
  community membership. The proposals page says so itself ("there's no coordinator role gating this
  yet"). `spec.md` says coordination "fills in the missing metadata and activates" a proposal; the
  code does not enforce that. This was observed in the library and API layers; a UI may hide some
  of these controls, but the API does not stop them.
  *Partly addressed in uncommitted work on `main`:* `updateTask` now refuses an `openness` change by a
  non-Admin on any task that carries a permission grant, and refuses moving an Admins task off
  `community_endorsed`. That covers one field on grant-carrying tasks. Everything else above is still
  open, including `critical`, requirements, branch and capacity, creating tasks, and `openness` on a
  task with no grant (a medic role usually has none).
- **Input rounds are community-wide.** `listCurrentRoundQuestions` returns every question in the
  round to every member, and the Dashboard inbox lists every unanswered one. A `question` has no
  audience. Batching bounds *how often* someone is notified, not *how many* questions they face.
- **Branch "rosters" are derived, not stored.** `branchRosterMemberIds` returns members holding a
  non-shadow, non-done task in the branch. The `Community.branchMembershipModel` setting
  (emergent/explicit) is never read, and there is no `BranchMembership` table
  (`spec-audit-remediation-plan.md` §7, still open). This plan **replaces** that item: explicit
  rosters are not built; derived groups with member overrides are (§4). `spec.md`'s Branch section,
  Configuration model row and `BranchMembership` data-model entry should be revised when that
  lands.
- **`coordination_approved` does not approve the first claim.** `claimOrRequestToJoin` only creates
  a join request when the task already has a holder, so on an empty task the first claimer claims
  instantly. And `requireApprover` requires the approver to *hold the task* (so a pending request
  deadlocks if every holder leaves), counts shadow holders as approvers, and lets any holder
  approve when no coordination slot is filled, whereas `spec.md` says approval is the branch's
  coordination. Being fixed separately (see the `requireApprover` feature); §6's safety-critical
  preset depends on it.
- **`custom` requirements are self-asserted.** They match against `member.tags`, which a member
  edits on their own profile (`roadmap.md`). Fine for "I speak Spanish"; not a vetting mechanism.
- **Manual tiers are a vetting flow, but a coarse one.** A member requests, and an Admin or an
  existing tier member confirms (`tier-requests.ts`). No expiry, no evidence, no confirmer scoped
  to an area, and at bootstrap only Admins can seed one.
- **Already adequate:** `individual_gate` / `group_coverage` / `soft_priority` requirement modes,
  `coordination_approved` and `community_endorsed` openness, the `critical` flag with backstop
  escalation, browse windows, shadow slots (exempt from gates, not counted as coverage), visible
  waivers, and the open-permissions mechanism.

---

## 2. Vocabulary

- **Group** — a named selector over tasks, plus the people involved in matching tasks (§4). Not a
  roster, not a role, no authority. "Group" is a working name; "circle" or "area" would also fit.
- **Branch** — unchanged. The required top-level category of every task, and the scope of
  coordination authority. A branch is effectively one kind of group, but groups can also cut across
  branches.
- **Credential** — a verified fact about a member ("first aid", "food hygiene"), confirmed by
  someone accountable for that kind of vetting, optionally expiring (§6).
- **Task curation** — the work of defining tasks (creating them, activating proposals, setting their
  structural fields), separated from coordination, which is matching people to tasks (§3).

---

## 3. Task curation as its own task

> **Superseded by `permissions-overhaul-plan.md`.** That plan keeps curation as a separate grant
> held by default by the coordination task, adds who-may-attach-which-grant tiers and branch ↔
> module links, and drops single-cardinality grants. The text below is kept for history; where they
> differ, the overhaul plan wins.

### Problem

Anyone can create, activate, restructure, or strip requirements from any task (§1). That is the
wrong default at scale, and it undermines everything in §6: a safety gate that any member can
delete is not a gate.

### Design

Two new permission-grant module keys, mirroring the existing coordination family
(`branch_coordination` + `community_coordination`), because a task always sits in exactly one
branch and so cannot express "every branch" by placement alone:

- `task_curation` — covers tasks in the branch (and event, when cycle-placed) of the granting task.
- `community_task_curation` — covers the whole community, or one event when placed in one.

Multi-cardinality, no rank between co-holders, resolved with the same scope rules as coordination.
A person's authority is the union of the grants they hold.

**What curation gates:**

- Creating a task directly, and activating a proposal onto the board.
- Changing a task's *structural* fields: branch, cycle/phase placement, `critical`, openness
  (including endorsement threshold and browse period), requirements, and any tag that a credential
  guard depends on (§6).
- Deleting a task.
- Moving a task between branches requires curation over both the source and the destination.

**What stays with the task's holders (unchanged):** title, description, effort and magnitude,
capacity (an owner can raise it to ask for help, as the spec says), the next check-in, milestones
(under their existing confirmation rules), notes, subtasks, and every lifecycle action.

**Anyone can still propose a task.** Only activation moves to curators.

**Coordination does not change.** It stays "matching": nominating, waiving, escalation, check-ins.
A community that wants the same people to do both attaches both grants to the same task. Because
this is the common case, the default coordination task in any pack or starter set should carry
both grants if packs can carry grants (to be confirmed at build time; otherwise surface it as a
settings suggestion).

### Rollout without changing anyone's behavior

Open permissions already exist (`open-permissions-plan.md`). The migration inserts an **open**
row for both new keys in every existing community, so nothing changes until a community closes the
module deliberately. The blast-radius copy shown when a community considers leaving it open should
state plainly what it means: *anyone can change a task's requirements or criticality, including
any safety gate.*

New installs are an open question (§10): closed-by-default leaves a fresh community with nobody
able to create a task until someone claims a curation task, the same bootstrap problem Admin has
before `adminsEverClaimed` is set.

### Renewal: grants need a way to lapse

Admin settled on **placement as a renewal marker** (`admin` is now `cycle_variant`): an Admins task
placed in an event still confers community-wide Admin, the new cycle endorses its own, and the
previous cycle's grant keeps working until someone removes it. That supplies a renewal point without
a window in which nobody can reach settings. `community_task_curation` and `community_coordination`
should reuse it rather than invent a second model.

What it does not supply is the departure half. Nothing removes the old holders. The cost is a
standing list of people with live authority from cycles they are no longer active in, which is what
this was meant to avoid. The natural complement is a visible **stale authority** view: holders of a
grant whose task is placed in an older cycle and who hold no grant of that module in the current
one, with a one-click removal for whoever administers it. The holding log added alongside Admin's
change (`permission_holding`) has the "since when" data. It is an audit table and must not decide
capability, but listing for a human to act on is the use its own comment describes.

### Tests worth having

Enforcement at the library layer, not just the UI: a non-curator PATCH to `critical`/openness/
requirements is refused when the module is closed and allowed when it is open; a holder can still
edit their own description and effort; a curator in branch A cannot restructure a task in branch B.

---

## 4. Groups: derived membership

### Selector

A group is defined by a selector over tasks:

- an optional **branch**, and/or
- one or more **tags**, all of which a task must carry.

At least one of the two is required. Examples: `branch = Wellness`; `tag = medical`;
`branch = Wellness AND tag = listeners`. Sub-teams are just narrower selectors, so no parent/child
structure is needed, and a cross-cutting area such as participant wellness can span branches by
using a tag.

A task **belongs to** every group whose selector it matches.

Tags are free text today and will drift ("wellness" vs "well-being"). Group tags should be picked
from the tags already in use (the board already lists distinct tags), and the group editor should
show how many tasks each selector currently matches, so a typo is visible immediately. A curated
tag registry is deliberately not part of this plan.

### Membership is computed

```
member of group  =  involved(member, group)  OR  opted_in
                    AND NOT opted_out
```

- **Involved** means the member holds non-shadow, non-done tasks that belong to the group,
  amounting to at least `threshold` hours per week of load, under the same weekly-load rule as
  *Effort magnitude* in `spec.md` (the implementation should reuse whichever function the
  coordination capacity view uses; locating it is the first task of the slice).
- **Opt-in / opt-out** is a per-member, per-group override stored as a small row, and is always
  the member's own. Opting in lets someone follow an area without holding a task there, which is
  how shift-only participants and newcomers can be kept informed. Opting out silences group-level
  audiences without affecting direct task questions (§5).
- Tasks in closed cycles do not count. Tasks in any open cycle, and cycle-less tasks, do. This is
  computed live; nothing is stored about who is "in".

### Threshold

A community-wide default, overridable per group. **Default 0**, meaning any active non-shadow task
in the group counts, which is exactly what `branchRosterMemberIds` does today, so existing
behavior is preserved. A community that finds that too broad raises it. (Open question §10.)

### Multiple groups

Nothing limits how many groups a member is in; people involved in several are the natural relays
between them. A deliberate liaison is expressible as a task carrying the tags of both groups. The
earlier idea of a setting to *require* group membership is dropped: with derived membership it is
awkward, and the existing Dashboard "no active tasks" path already nudges people toward fitted work.

### Shift workers

Shift workers hold shifts, not tasks, and shifts have no branch or tags today. Counting shift hours
toward a group would be the strongest lever for drawing the larger crowd in, but it needs a link
from shifts to groups. **Deferred** to its own decision (§10); opt-in covers the gap meanwhile.

### Surfaces

- A member's profile lists the groups they are in, why ("holds 3h/week of tasks here" or "you
  joined"), and a one-tap opt-out or opt-in.
- A group page shows its selector, its tasks, its current members, and its charter page if any (§7).
- Community settings: the default threshold, and group management (gated by curation or Admin;
  decide at build time which).
- Groups are the audience primitive for questions (§5), group-scoped messages, and scheduling polls
  for group calls. The existing `branch` outbound-message scope becomes a group scope, and branch
  calls become group calls, keeping branch as the special case it already is.

---

## 5. Audience-scoped input rounds

### Design

Add an audience to each question. Levels, narrowest first:

1. **Task holders** — the people holding that task.
2. **Group** — members of any group the task belongs to (the default), plus the task's holders.
3. **Cycle** — members with Participation `coming` for the task's cycle.
4. **Community** — everyone.

Audience is **resolved live**, never stored as a roster, the same way `outbound_message` resolves
its recipients. A question defaults to level 2, so a question on a Wellness task reaches the
Wellness group without the asker doing anything.

**Widening is a visible act.** A question widened beyond its groups (to cycle or community)
needs a coordination holder's approval, using the same `confirmation follows ownership` shape as
task milestones: it is delivered at group level immediately and widens once approved. This keeps
"anyone can pose a question" true while making the expensive audiences deliberate. A cross-cutting
check-in such as a wellness question to every participant has a clear route and is not throttled by
group scoping. A per-round cap on wide questions is the alternative (§10).

**Opt-out applies to group-level audiences only.** A question about a task you hold always reaches
you, because it is about your own work and not a broadcast. A member who opts out of a group no
longer receives that group's questions or counts toward its audience.

### What changes in the product

- The round page leads with **questions for you**, grouped by group. A collapsed **Also open**
  section shows everything else in the round, read-only by default, so default-open transparency
  survives and nothing becomes invisible, it just stops being pushed.
- The Dashboard inbox count and the round notification count only audience-resolved questions.
- Answers stay visible on the task for anyone, as today.
- Asking UI shows the resolved audience size before posting ("this will reach about 14 people"),
  so a wide question's cost is visible to the person asking.

### Migration

Existing questions get audience `community`, so history reads identically. New questions default to
level 2. The behavior change is deliberate and worth a line in the in-app release notes.

### Open point

Whether members outside a question's audience may answer it (default proposed: they may not answer
choice polls, because that would skew a breakfast count, but may answer free-text ones). §10.

---

## 6. Credentials

### Design

A credential is a **fact about a person that someone accountable has confirmed**. It is separate
from tiers (a standing eligibility level) and from `member.tags` (self-assertion), although it
reuses the request-and-confirm flow already built for manual tiers.

**`credential_type`** (community-defined): name, description, optional validity period in days,
whether evidence is required, whether it may be waived on a task (default **yes**; safety-critical
types set **no**), whether Admins may confirm as a fallback (default **no**), and an optional
`guard_group_id`.

**`member_credential`**: member, type, status (`requested` / `confirmed` / `revoked`), evidence
note, requested-at, decided-by, decided-at, expires-at, revocation reason. *Expired* is computed
(`confirmed` and `expires_at` in the past), never stored as a status, in line with how the rest of
Orchard avoids a second number to keep in sync.

**Requirements.** A new requirement type, `credential`, with value `{ credential_type_id }`. It
plugs into all three existing modes:

- `individual_gate` — you must hold it to claim.
- `group_coverage` — somebody holding the task must have it. "A first-aider on every shift" falls
  out of the existing coverage-gap machinery with no new code.
- `soft_priority` — surfaces the task to credentialed people.

Shadow holders stay exempt from `individual_gate`, which is what makes shadow-first training
under a vetted holder work for safety-critical roles.

**Guards.** A credential type can guard a group. Every task belonging to that group is then
treated as carrying an `individual_gate` requirement for that type, **derived rather than stored**
(so it cannot be forgotten or deleted from a task) and shown on the task as "Required: First aid
(guarded by group Medical)". This is what ensures the tasks that need a certification have it.
Because a guard depends on a task's tags and branch, changing those on a guarded task falls under
curation (§3). Without §3, guarding is decorative.

### Who confirms

A permission-grant module `credential_confirmation`, held through a task like every other grant.
A grant row can name one credential type or cover all of them. That is a natural first use of the
`PermissionGrant.permissionKey` column (reserved, always null today, "null means the whole
module"). **Implementation risk to check at build time:** the existing grant resolvers and the
settings UI assume `permissionKey` is null, so either only the new resolver reads it, or the module
becomes two keys (branch-scoped and community-wide) like coordination and curation. Decide when the
slice starts.

Rules:

- A confirmer cannot confirm their own credential. Another confirmer decides, or, if the type
  allows it, an Admin.
- **No silent fallback to a generalist.** For a type with Admin fallback off and no one holding the
  confirmation task, requests simply wait, and tasks guarded by that credential stay unfillable and
  escalate hard. That is the honest gap rather than a quiet workaround.
- A member can always remove their own credential, as with tiers: giving something up never needs
  anyone's say-so.

### Expiry

Both the member and the confirmers are nudged ahead of expiry, using the existing nudge
machinery. A lapsed credential stops satisfying requirements. A task whose current holder no longer
satisfies a gate is **flagged, not released**: the gap shows on the task and in the coordination
view, and a person makes the decision. This is a small new behavior, since today an
`individual_gate` is checked at claim time and not re-checked afterward.

### Waivers

A waiver on a task guarded by a non-waivable type is refused outright. This answers spec open
question 13 for the highest-stakes case: rather than requiring a second coordinator's sign-off, the
safest roles simply cannot be waived. Ordinary types keep the existing single-coordinator, logged,
visible waiver.

### Visibility and storage

- **Visibility: everyone**, for now. Confirmed credentials are visible on a member's profile and in
  the directory. This can be narrowed later if something private starts to be recorded, and the
  per-type setting it would need is a small addition then, not now.
- **Evidence is minimal.** Orchard stores *who* confirmed, *when*, and the expiry. Any note or link
  is visible only to the member and to confirmers, and the actual document stays wherever the
  member already keeps it. The platform records who attested; it cannot verify a real-world
  certificate, and the UI should not imply it can.
- Whether publishing "who holds X" needs its own consent purpose under the association's data
  governance is a question for that body, not the code (§10).

### A recommended safety-critical preset

For a role like event medic: a credential type (non-waivable, no Admin fallback, validity set), a
guard on the medical group, `coordination_approved` openness, `critical`, and a shadow slot.
Offered as a starting point, not enforced.

---

## 6b. Trust at larger scale: a ladder, not a roster

Orchard's defaults assume a community that mostly trusts its members. In a community of ~2000, an
account created yesterday cannot be given the trust of someone known for years, and the people who
make leadership decisions are the ones who have been involved longest. The answer fits the rest of
the design: trust follows involvement, computed from work done, never from a title.

### Computed versus attested tiers

Two different things have been called "being trusted", and tiers should keep them apart:

- **Earned (computed).** A tier the platform works out from real state: cycles taken part in, tasks
  completed, having held a lead-type task. This is the involvement ladder. Today only `manual` and
  `cycle_type_count` are functional. `tenure`, `completion` and `cohort` are accepted by the schema
  but inert (`syncComputedTiers` only handles `cycle_type_count`), and a ladder needs at least
  `completion` and a "held a task granting X" criterion.
- **Attested (manual).** A tier that is an act recorded by someone accountable. The existing manual-tier
  request and confirm flow already is that.

**Asociado** (a legal member of the association, able to take part in its general assembly) is the
second kind sitting on top of the first. Eligibility is computed (involved enough, as a lead now or
before); membership is an act (apply, be admitted, be recorded). Concretely: a computed tier for
eligibility, a manual tier for membership, and the request for the manual tier gated by the
computed one (a manual tier's request is open to anyone today, so it needs an optional
requirement on the *request*). The legal register of members stays outside the platform, as
`spec.md` already says of board seats. What the platform adds is who asked, who confirmed and when,
and an export. Whether Assemblies should offer a tally that separates asociados from other members
(still advisory, still not the legal vote) is an open question. How Spanish association law treats
the register and the assembly is for the association to confirm; nothing here assumes it.

### Setting a computed tier up: three templates

"Lead" is a role-based idea, so it has to be restated in terms of work. The aim is that a community
sets a ladder up in one short form without learning a rules language. A computed tier is created
from **one of three templates**, each a sentence with a number or two to fill in, and a
**"keep once earned"** checkbox (default on for eligibility tiers, since the people in question "are
or have been" involved):

1. **Been around:** a member for at least *N* months.
2. **Done the work:** at least *X* hours of work in the last *Y* months, optionally in one branch or
   group. (This is the "more than x hours of tasks in that department" idea.)
3. **Held a coordinating task:** holds, or has held, a task granting any of *these* modules. The
   default list is coordination (branch or community), task curation and Admin. (This is the
   "coordinated a department" idea.)

`cohort` and `cycle_type_count` stay as they are. Templates 1 and 2 replace the inert `tenure` and
`completion` criteria, and template 3 is new.

**What "hours of work" has to mean.** The existing contribution view sums `hours_per_week` over the
tasks someone holds or completed. That is a rate, not a quantity: a 5 hours/week task held for one
week and held for a year look identical, and a one-off contributes no hours at all. A threshold needs
**hour-weeks**: `hours_per_week` times the weeks between the assignment's `claimedAt` and its end (the
task's completion, or now), with one-offs counted at a fixed hours-per-bucket value the community can
see. The weekly-load rule in `spec.md`'s Effort magnitude section stays the source of the numbers; this
adds the duration. Whether the one-off values are fixed or configurable is an open question below.

**What template 3 reads.** It reads `task_assignment` joined to `permission_grant` (configured
authority, current holders and completed tasks), not `permission_holding`. That table's own comment
says it is audit-only and must never answer a capability question, and a tier gates capability. The
cost is that a task released before it was finished leaves no assignment row, so "has held" covers
completed and current tasks and not abandoned ones. That is acceptable for a trust measure.

A **tier's description is shown as that sentence**, so anyone can read exactly what earns it, and
progress toward it appears on the member's profile.

### Evidence for whoever confirms

When someone asks for a manual tier such as Asociado, the confirmer should not need to go and look for
what they have done. The request shows an **involvement summary**: cycles taken part in, hour-weeks
by branch or group, tasks completed, coordinating tasks held, and the tiers they already have. This
is read from data the platform already holds. Contribution tracking is private by default, so the
summary is shown to confirmers **because the member made the request**, and the request screen says
so before it is sent.

### Action gates

Tiers gate a few things today (a `tier` requirement on a task, sensitive-answer audiences, who may
start a cycle through a single `cycleInitiationTierId` column, testing-module rollout). There is no
general way to say "only members of tier T may do X". Generalise the cycle-initiation column: a
community setting that maps an **action** to an optional **requirement**, reusing the existing
requirement predicates (`tier`, `completed_task`, `language`, `custom`), with cycle initiation as the
first instance and the default for every action being *no gate*, so small communities see nothing
change. Candidate actions, roughly in the order they matter at scale:

- **Endorsing** a candidacy, and a threshold measured against the people who may endorse rather than
  everyone. Reuses the requirement shape with a marker for "applies to the endorser".
- **Widening a question's audience** (§5) and **sending to wider audiences**.
- **Proposing or opening an Assembly**, and, separately, **voting** in one.
- **Confirming** anything: tier requests, credentials, and curation. These need a gate by default
  because they confer trust on others.
- **Sharing a calendar event community-wide** and **reading the member directory's contact details**.

New members can still claim open tasks, answer questions, propose tasks and learn alongside people,
which is the "growth" participation path the spec already protects. The ladder must never read as a
wall. A member's profile already shows live progress toward a `cycle_type_count` tier; the same
should hold for every computed tier, so the way up is always visible.

### Why this stays a ladder of involvement, not an insider club

A tier gate can entrench people who got there first. The mitigation is the same one the rest of
Orchard uses: the criteria are computed from work anyone can do, they are visible, and the person at
the top can lose them (a computed tier is recalculated, a manual one can be left or revoked). Where a
gate must stay out of reach of newcomers, that is a visible community choice, not an accident.

### Other trust notes

- **Opting in must never grant access.** Group opt-in (§4) is for being informed. It must not unlock
  anything. Authority and sensitive-data access stay with task grants, tiers and per-rule consent.
- **Anonymity is only as real as the crowd.** The anonymous task signal weakens as audiences narrow,
  and group scoping narrows them. Signals on tasks few people can see should say so.
- **Self-service surfaces** (tags, group opt-in) must not feed a gate. Credentials exist for this reason.
- **Single points.** One credential confirmer, curator or Admin is a single point of failure in a
  low-trust community. The short-hold audit (`listShortPermissionHolds`) starts watching authority
  being acquired; where it is surfaced is a separate decision.
- **Open editing at scale.** Open wiki editing with attribution (§7) is fine while the audience is
  small and known.

## 7. Charters and direction (idea, not scoped)

Direction in an area is best treated as **work with a visible home**, in keeping with the rest of
Orchard:

- A **charter** is an ordinary Library (Documentation module) page filed against a group, stating
  what the area is for this year. A task for keeping it current (an `owns_a_thing` steward task)
  gives it an owner.
- The existing wiki already allows anyone to edit community pages while recording who did, which
  is probably enough for most communities. Stewarded pages, where non-steward edits land as
  suggestions the steward confirms (the milestone-confirmation pattern), are noted as a possible
  later addition if open editing proves too loose at scale.
- Tasks derive from the charter. Curators (§3) can prompt "which goal does this serve?" on
  creation. That prompt is a convention before it is a field.
- Honest limit: communications and wellness are nebulous because much of the work is judgment
  between tasks. The platform can make sure someone is on the hook for direction and that it is
  visible, not that direction is good. A worked decomposition of both areas into standing
  outcomes, recurring shifts and per-cycle one-offs is the cheapest way to test the premise before
  building anything for it.

Nothing in this section is part of the build order.

---

## 8. Scale

- **Structural answer:** groups keep the unit that a coordinator or steward handles at roughly the
  size Orchard already works for, and the org level sees only aggregates (branch health already
  works this way). Audience scoping (§5) cuts what a member is shown before pagination has to.
- **Measurement first.** Most list surfaces load everything they list (the round page, Explore, the
  board, the Dashboard feed). Nothing has been measured at a few hundred members. The first step is
  a seeded large dataset (hundreds of members, thousands of tasks) profiled across those pages,
  then pagination or narrower default queries where they hurt. Tracked in `roadmap.md`.
- **Matching:** the platform assumes a coordinator who knows people. At scale, fit-ranking quality
  carries more weight, and automated matching was explicitly deferred. Worth revisiting once real
  usage shows where coordinators run out of attention.

---

## 9. Suggested build order

Each is a standalone feature, tested against real Postgres and verified in Docker as usual.
Anything a member would notice also needs a line in `src/lib/docs/content/releases.ts`.

1. **Task curation (§3, now `permissions-overhaul-plan.md` slice 1).** Smallest, and closes a real
   hole. The rest depends on its integrity.
1b. **Trust ladder (§6b).** Activate the inert tier criteria, gate the request for a manual tier, and
   generalise cycle initiation into action gates, starting with endorsing and confirming. It reuses
   existing requirement predicates and is independent of groups, so it can run alongside curation.
2. **Groups (§4).** Selector, derived membership, overrides, profile and group pages, default
   threshold. Group-scoped messages and polls can follow once it exists.
3. **Audience-scoped questions (§5).** Needs groups. Most direct answer to fatigue.
4. **Credentials (§6).** Needs groups (for guards) and curation (for integrity).
5. **Scale profile (§8).** Independent; can run any time and may reorder the rest.
6. **Charters (§7).** Idea only.

---

## 10. Open questions

- **Curation default for new installs:** open until someone claims it (like Admin before
  `adminsEverClaimed`), or closed with a founding-settings prompt?
- **Who manages groups:** curators, Admins, or either?
- **Default hours threshold:** 0 preserves current branch behavior but means a one-hour task makes
  someone a member (opt-out mitigates that). Should the shipped default be higher?
- **Wide questions:** coordinator approval (proposed) or a per-round cap? Can non-audience members
  answer, and does the answer differ between polls and free text?
- **Shift hours:** should shifts carry a branch or tags so they count toward group membership?
- **Grant keying:** use `permissionKey` for per-type confirmation, or two module keys?
- **Credential data governance:** does publishing who holds a credential need an explicit consent
  purpose under the association's own data-governance process? That decision belongs to the
  community's governing body.
- **One-off hours:** fixed hours per duration bucket for the hour-weeks measure, or configurable
  per community? Fixed is simpler to set up and to explain.
- **Sub-teams at larger scale:** whether narrower selectors prove enough, or a real hierarchy turns
  out to be needed, is left for real use to answer.

## 11. Decisions already made

- **"Lead" is expressed as work, with three templates** (§6b): time as a member, hour-weeks of work
  (optionally in a branch or group), and having held a coordinating task, each with "keep once
  earned". Communities set a computed tier up from a short form, not a rules language.
- **Asociado is a manual tier whose request is gated by a computed eligibility tier.** The board
  confirms. The platform shows the confirmer an involvement summary and keeps a record; the legal
  register stays outside it.
- **First action gates:** endorsing, confirming, and widening a question's audience.

- Credential visibility is **everyone**, to be narrowed later if private information starts being
  recorded.
- Evidence storage is minimal (who, when, expiry; any note stays private to the member and
  confirmers).
- Hours threshold is a community default with a per-group override.
- Charter stewardship is an **idea**, not part of this plan's scope; open wiki editing with
  attribution is the starting point.
- Explicit branch membership as a stored roster is **not** being built; derived groups replace it.
