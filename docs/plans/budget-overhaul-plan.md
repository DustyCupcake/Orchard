# Budget overhaul: sections of lines, an ask in tiers, and a shared mode for settling up

**State:** In progress

**Status:** planned 2026-12-12. **Slice A (cents) built 2026-12-12** (migration `0129`, merged). **Slice B (sections,
lines and tiers) built 2026-12-12** on `feat/budget-sections` (migration `0133`). **Slice C (expenses against lines,
who's owed) built 2026-12-12** on `feat/budget-expenses`, cut from B (migration `0134`). **Slice D (import and
export) built 2026-12-12** on `feat/budget-import`, cut from C (no migration). **Slice E (projects and loans) built
2026-12-12** on `feat/budget-projects`, cut from D (migration `0135`). **Slice F (shared mode) built 2026-12-12** on
`feat/budget-shared`, cut from E (migration `0136`). Migrations renumbered 0133–0136 when B–F were merged into local main, after main's own 0130–0132. See the "as built" sections at the end. Slices G–H not started. Replaces
[`archive/budget-ledger-and-settle-up-plan.md`](archive/budget-ledger-and-settle-up-plan.md) (2026-12-08), which kept
the old proposal-and-backing frame and read "ad-hoc" as a bill splitter. That plan's cents, import/export, editable
pending entries, loans and settle-up arithmetic carry over here; the rest of it is dropped.
Prototypes of the screens (member, holder, section manager, add an expense, shared mode), with invented names
and figures shaped like the 2026 budget: https://claude.ai/artifact/HWhu4F3N2jRMAbMNKXmSXY (private to the owner).

Written after reading the 2026 camp budget workbook (kept outside the repo; it names members, so nothing from it is
copied here beyond shapes and rounded figures), the Budget section of `docs/spec.md`, `src/lib/budget/*`,
`src/db/schema/budget.ts` and the budget screens under `src/app/(app)/[cycleScope]/budget/`.

**Not numbered phases.** Each slice in §9 is a standalone feature.

**What the product owner asked for (2026-12-12), in their words where it matters:**

> "Let's look at what we want from the budget tracker rather than going on the old spec that had some weird ideas
> that we got stuck on."

- Costs that are necessary for the event happen, some guessable ahead, from different sources.
- "Sections that can be associated with tasks so that each bit can have someone managing the amounts", e.g. food
  estimated per person and then updated by the kitchen.
- Optional projects on top, "proposed and endorsed". The overall holder "just manages and checks things".
- Nail down estimates to know what to ask for, as a range: "if everyone contributes this much we get base costs
  covered. If everyone contributes this much we can cover all the projects". No hard lock: "we will always be
  getting updated numbers".
- An expense is entered against a line item and can declare the line done, "in which case it can update from
  estimated to known cost".
- Ad-hoc mode: "for when the community budget is not used or only there as a back-up and everything just gets
  settled among those that pitch in … everyone must pay back the people who did the expenses. Unlike our usual mode
  which is that people pay in whatever they can and we declare what we need the average contribution to be."
- "Right now it is difficult to use and difficult to understand for both the person holding the budget task and
  everyone else."

Answers given the same day to the first draft's questions are recorded as decisions below (B-numbers), marked
**(agreed)**; the rest are **(proposed)**.

---

## 1. Why the current module is hard to use

It grew around one mechanism (members propose, supporters back with a set amount of money each, the owner approves)
and everything else hangs off it: fixed costs are a JSON list only the owner edits and that can never receive an
expense; an expense attaches only to an approved proposal; the ask is a typed number with no link to the plan;
pledges sit beside the ask without feeding it; event funding and deficits from the community budget are their own
proposal kinds. A member opening the page sees proposal cards, backing counts and a plan total, and cannot answer the
two questions they came with: *how much should I put in* and *how am I paid back*. The holder cannot answer *where
are we against the estimate*.

The workbook works the other way round, and that is the shape to build: **sections of lines, each with an estimate
and an actual, and the ask falls out of the totals.**

## 2. What the workbook does that this must cover

- Sections are mostly branches but not only: three branch sections plus Barrio support, Marketing, Leave No Trace,
  last year's loan payoff, Projects, and a reserve for future projects or emergencies.
- A contingency percentage per section (8% in 2026).
- Estimates that are rules: kitchen at €9 per person per day; contributions as people × an average.
- Income besides contributions: renting out part of the container, a refundable propane deposit, loans.
- Loans: big projects half funded by loan to spread their cost over two years; last year's loans paid off first;
  what is still owed carries to next year.
- Gifted items: a line at zero, marked gifted.
- Several expenses per line.
- Per expense: date, what, amount, who paid (a member or the camp's own account), receipt yes/no, reimbursed or
  "deducted from contribution".
- Cents (21 of 36 expense rows).
- Its failure mode is the argument for the app: the expense log and the plan's actuals column disagree by about
  €1,450 because they were kept in step by hand, and the reimbursement list is marked incomplete. **One entry, and
  every total follows from it.**

## 3. Concepts

| Concept | What it is |
|---|---|
| **Budget** | An event's budget (one per Cycle, as now) or the community's own fund. Has a **mode**: *pooled* (today's, the default) or *shared*. |
| **Section** | A named group of lines, optionally tied to a branch and to a **task**. The task's holder manages the section. Has a contingency %. |
| **Line** | One cost (or income) with an **estimate** and, once expenses arrive, an **actual**. Can be *done*, *gifted*. |
| **Project** | An optional addition anyone proposes, others endorse, the holder approves. Its lines sit in the Projects tier. Can be part loan-funded. |
| **Tiers** | The average contribution needed for *base*, *base + approved projects*, *everything proposed*. |
| **Published ask** | The holder's stated average contribution, with the tiers it was set against. A snapshot, never a lock. |
| **Entry** | Something that happened with money: a contribution, an expense, income, a reimbursement, a loan or repayment, a payment between members. |
| **Owed** | Per person, what they fronted less what they have been paid back or offset. |

## 4. Decisions

- **B1. A budget is sections of lines; fixed costs stop being a separate thing.** *(agreed)* Existing fixed costs
  migrate to lines in one "General" section. Sections default from the event's branches when the budget is made; the
  holder adds, renames, reorders and removes sections. A clone copies sections and lines (estimates, not actuals).
- **B2. A section can be tied to a task; that task's holder manages it.** *(agreed, for now)* They add, edit and
  remove the section's lines, mark lines done, and enter expenses against them. The overall holder can do all of
  that everywhere. This uses the existing task-holder relationship rather than a new grant. The wider question of
  how permissions are granted and shown is deliberately **out of scope** (the owner wants to revisit it as its own
  project); B2 must not make that harder, so the check lives in one helper (`canManageSection`).
- **B3. A line's estimate is an amount or a rule.** *(proposed)* Rules: *per person* (rate × people counted),
  *per person per day* (rate × people × days), *quantity* (unit × count). A rule recomputes whenever the people
  counted change, so the kitchen line follows sign-ups. A line can be **gifted** (counts as zero, shows "gifted" and,
  optionally, by whom) or **income** (container rent, a deposit returning).
- **B4. Done means known.** *(agreed)* Whoever enters an expense against a line can tick "this line is done";
  the section manager or holder can also mark a line done or undo it. A done line counts at its actual (the sum of
  its counted expenses) and its contingency drops out; a line not done counts at the larger of its estimate and
  what has been spent so far, so an overspend shows before the line is closed. The plan therefore gets more exact,
  and the ask can fall, as the event approaches.
- **B5. Contingency is per section, applied to lines that are not done.** *(proposed)* Default 0; the holder sets it.
- **B6. Projects: proposed by anyone, endorsed by members, approved by the holder.** *(agreed)* Endorsement is a
  plain "I'd like this", one per member, withdrawable, with the count open to everyone. The community setting of
  money-per-supporter ("backed up to") is removed. The holder approves (optionally for less) or declines with a
  note, as now.
- **B7. Loan share is set per project, default 0%.** *(agreed)* Loans are for particularly big projects. A project
  with a loan share contributes only the non-loan part to its tier; the loan part becomes a planned **loan income**
  line and, when the money is lent, a `loan` entry with a lender. Outstanding loans carry to the community fund
  when the event settles and appear as a **loan payoff** line in the next event's base section ("pay last year's
  loans before taking new ones", as the workbook does).
- **B8. The ask is shown as tiers.** *(agreed)* With *P* the people counted (those coming, else every member; the
  holder can override it with the number they expect to contribute) and *I* the planned income (not loans, which are
  in B7's terms already):
  - **Base** = (Σ base sections, with contingency − *I*) ÷ *P*
  - **With approved projects** = base + Σ approved projects' non-loan part ÷ *P*
  - **Everything proposed** = the above + Σ waiting projects' non-loan part ÷ *P*

  Beside them: what has come in so far against each tier, and the average contribution so far.
- **B9. The holder publishes the ask; it is never a lock.** *(agreed)* Publishing records the average asked, the
  three tiers and *P* at that moment. The page shows the published ask to everyone, and, to the holder, when the
  tiers have moved more than a set amount since it was published ("base has gone up €14 per person since you asked").
  No proposal deadline, no rounds: removed.
- **B10. Members report their contribution; the holder confirms.** *(agreed)* "I've paid my contribution: €X,
  reference …" from the budget page, pending until the holder confirms; the holder can also record one directly.
  Who paid what stays visible only to the member and the holder, as now. Totals and the count of contributors are
  open.
- **B11. Expenses: entered once, against a line.** *(agreed)* Fields: what, amount (cents), date, line (or
  "unplanned"), who paid (*me*, *the event's account*, or *another member*, for the holder entering on someone's
  behalf), receipt (*have it* / *missing*, upload later), "this line is done". **Trust rule:** an expense entered by
  a section's manager in their own section, or by the holder, counts at once, and the holder can flag it; anyone
  else's waits for the holder to confirm. A pending entry can be edited by whoever entered it, with the history
  kept; a counted one is corrected by a reversal, as now.
- **B12. Reimbursement is an entry, not a flag.** *(proposed, from the 12-08 plan)* Partial allowed. "Offset against
  my contribution" writes a reimbursement and a contribution as one linked pair, so no cash is claimed to have moved
  and both totals come out right. Each member sees what they are owed; the holder sees everyone's, with a
  "mark paid back" action.
- **B13. Pledges are removed.** *(agreed for now, see Q1)* The published ask and the tiers do the job a pledge
  tried to do. Existing pledge rows are left in place until the clean-up slice and then dropped.
- **B14. Amounts are cents, behind one money helper.** *(from the 12-08 plan, L1)* Parsing accepts "74,95" and
  "74.95"; display is locale-aware; one community currency (EUR default), no conversion ever.
- **B15. Import and export.** *(from the 12-08 plan, L9)* Paste or CSV in for lines and expenses, with a preview
  listing every row's problem before anything is written; CSV out of lines (planned/actual), the ledger and who's
  owed, for the holder; each member can export their own rows.
- **B16. What is kept unchanged:** one budget per event made with its Cycle (and the fixed-cost carry-over now only
  on clone); the community fund; settling a closed event's balance into the fund at close; who-sees-the-money rules
  for entries; closed events leaving dashboards (except settling).
- **B17. What is removed:** fixed costs as a JSON list (→ lines), the backing setting and its arithmetic, proposal
  deadlines, pledges, the ranking-vote table and `confirmed_proposal_ids` / `confirmation_rationale` (leftovers of
  the first version). The *event allocation* and *event deficit* proposal kinds become one plain action: the holder
  asks the community fund for an amount, and the fund's holder approves or declines it (no backing).

## 5. Roles and what each sees

| | Everyone in the event | Section manager | Budget holder |
|---|---|---|---|
| Headline: published ask, tiers, collected so far | ✓ | ✓ | ✓ + "moved since published" |
| Sections: estimate, spent, done count, manager | ✓ (read) | own section editable | all editable |
| Lines | ✓ (read) | own section | all |
| Projects | propose, endorse | propose, endorse | approve, decline, set loan share |
| My contribution, "I've paid" | ✓ | ✓ | ✓ + record for others |
| Add an expense | ✓ (waits) | ✓ (counts in own section) | ✓ (counts) |
| What I'm owed | own | own | everyone's |
| To-do strip | – | own: lines with no estimate, overspent lines | expenses to confirm, flagged entries, people owed, sections with no manager, contributions to confirm |
| Ledger, import/export | own rows | own section's expenses | all |

The page leads with the two questions a member brings (what to put in, how they're paid back) and puts management
below or behind a tab. The holder's view is the same page with a to-do strip at the top and edit controls showing.

## 6. Shared mode

**What it is.** No ask and no contributions. Everything spent is shared among the people who took part, and
everyone settles with whoever fronted the money. Planning lines are optional (a shared event can still have
sections and estimates, e.g. to say "expect about €60 each").

- **B18. Shares are equal by default, with per-line opt-out.** *(agreed)* Each line (or an unplanned expense) is
  split equally among the participants (those marked coming, editable on the page) who have not opted out of it
  ("I didn't eat"). Cents are split with the remainder handed out a cent at a time in a fixed order, so shares sum
  exactly.
- **Balance** per person = what they fronted − their share − payments they made + payments they received.
- **Who pays whom:** match the largest debtor with the largest creditor, repeatedly; deterministic, so everyone sees
  the same suggestions. A payment is recorded by the payer and confirmed by the receiver.
- **B19. The community fund as backup.** *(agreed)* (a) The fund can pay for things directly, as one more payer.
  (b) When someone who fronted money is still owed after the event settles, the fund's holder can pay them what is
  outstanding; the debt then moves from the people who didn't pay to the fund (§7).
- **Who sees entries:** in shared mode every participant sees every entry and every balance (splitting in private
  cannot work). This is stated where the mode is chosen and the mode can only be changed while the budget has no
  entries.
- **Where a shared event lives:** a Cycle with its budget in shared mode, chosen when the event is made (and on the
  budget page while it has no entries). Whether small outings want a lighter container than a Cycle is left open
  (Q3).

## 7. Open balances and expectations (to be designed with care)

The owner's framing: contributions are open so that members without the means can still take part fully; but
someone who only takes and does not participate is a problem the community needs a way to name and address. Both
must hold. The proposal keeps two things strictly apart:

1. **Contributing less than the ask, or nothing, to a pooled event is never a debt.** Nothing is recorded against
   anyone for it. A member can add a private note to the holder ("can't this time", "contributing in kind: I'm
   bringing the generator"), which the holder sees beside their (absent) contribution.
2. **An open balance is a real, specific obligation:** an unpaid shared-mode share, money owed to another member, a
   community loan, or what the fund paid out on someone's behalf (B19b). It names an amount and who it is owed to.

**Visibility.** An open balance is seen by the member who owes, the member (or fund holder) owed, and the holder of
that budget. Never public, never on a profile, never counted anywhere members can see.

**Support versus taking.** A member who can't cover a shared share can say so privately before or at settle-up;
the fund's holder can cover it as support, which closes it with no balance at all. The difference the app can see
is whether someone asked.

**Patterns.** The community writes its expectations in Settings (shown on the contribution form and on shared
events) and sets a threshold: an open balance older than N days, or open balances in N events, or (for pooled
events) attending N events in a row with no contribution and no note. Crossing it sends a private notice to the
holder of a task the community names for this (e.g. a care or finances-care task); nothing is automatic beyond
that notice. They talk to the person; the app records that it was raised and a short outcome note, visible to them
and the member. **This section needs its own conversation before slice G is built** (Q2).

## 8. Data model (sketch)

- `budget_cycle` (the budget): + `mode` (`pooled` | `shared`), + `people_override` int, + published ask
  (`published_ask_cents`, `published_tiers` jsonb, `published_people`, `published_at`, `published_by`).
  − `fixed_costs`, `proposal_deadline`, `confirmed_proposal_ids`, `confirmation_rationale`,
  `contribution_per_member` (→ published ask) after migration.
- **new** `budget_section`: budget, name, position, `branch_id?`, `task_id?`, `contingency_bp` (basis points),
  `tier` (`base` | `project`; a project's lines live in a section owned by the project).
- **new** `budget_line`: section, label, note, position, `direction` (`cost` | `income` | `loan_income`),
  `estimate_kind` (`amount` | `per_person` | `per_person_day` | `quantity`), `amount_cents`, `rate_cents`, `days`,
  `quantity`, `gifted`, `gifted_by?`, `done_at`, `done_by`.
- **new** `budget_line_opt_out` (shared mode): line, member.
- `budget_proposal` → projects: keeps title, description, proposer, status, decision, approved amount; + `loan_bp`;
  its line items become `budget_line`s in its own section. `budget_proposal_support` → endorsements (same table).
- `budget_entry`: amounts → cents; + `line_id`, + `paid_by` (`member` | `pot`), + `receipt` (`have` | `missing`),
  + `flagged_at/by/note`, + `counterparty_member_id` (payments between members); kinds + `reimbursement`, `loan`,
  `loan_repayment`, `payment`. `reimbursed_at` is kept, set when a member's owed amount for that expense reaches 0.
- **new** `budget_entry_edit`: history for edits to pending entries.
- **new** (slice G) `money_concern`: member, raised_at, reason snapshot, raised_to task, outcome note.
- Dropped in the clean-up slice: `budget_pledge`, `budget_vote`, the old columns above.

Migration: every amount ×100; each budget's fixed costs → a "General" section's lines; each approved or waiting
spending proposal → a project with its line items as lines; entries' `proposal_id` kept (and `line_id` set when the
proposal had one line); `contribution_per_member` → a published ask with no tiers recorded.

## 9. Slices

Each is standalone, tested against real Postgres, manually verified in a browser against its own database, and
lands with its own CHANGELOG entry and release note.

- **A. Cents.** B14. The migration, the money helper, every amount input, display, API route and test fixture.
  Done when a €74.95 expense round-trips through form, ledger, reversal, settlement transfer and export unrounded.
- **B. Sections, lines and tiers.** B1–B5, B8, B9, the new overview page (member and holder views), the section page.
  Fixed costs migrate. Done when the 2026 plan, entered as sections, shows the same base total as the workbook and
  the kitchen line moves when someone signs up.
- **C. Expenses against lines, who's owed.** B10–B12, the trust rule, done-from-expense, receipt flag, the holder's
  to-do strip, a member's "what I'm owed" (extending `/budget/contributions` to "My money"). Done when the 2026
  expense rows, entered against lines, give the workbook's realisation per line and list the same people as owed.
- **D. Import and export.** B15. Done when the 2026 In-and-Out sheet pastes in with only its two known-bad rows flagged.
- **E. Projects and loans.** B6, B7, B17's fund request. Done when a project with a 50% loan share adds half its
  cost to its tier, the loan is recorded against a lender, and after settling, the next event opens with a loan
  payoff line.
- **F. Shared mode.** §6. Done when four people add six expenses with opt-outs and the suggested payments settle
  every balance to exactly zero, and the fund can make an unpaid member whole.
- **G. Open balances and expectations.** §7, after its own conversation.
- **H. Clean-up.** Drop pledges, votes, the backing setting and the old columns; update `docs/spec.md`'s Budget
  section in full (each earlier slice updates the parts it changes); move this plan to `archive/`.

Order: A → B → C → D → E → F → G → H. B and C are the ones that make the module usable; A is their prerequisite.

## 10. How it gets checked

- Library tests per slice in the `tests/budget-*.test.ts` style, against real Postgres via `scripts/test.sh` (files
  as separate arguments).
- **The 2026 workbook as acceptance fixture**, with member names replaced by placeholders; the real file is not
  checked in.
- Property tests for shared mode: shares always sum to the amount; balances sum to zero; suggested payments settle
  everyone exactly.
- Privacy tests: a member who is neither the holder nor the person concerned sees totals only; in shared mode a
  non-participant sees nothing; an Admin who is none of these is an ordinary member.
- Manual verification in a browser against a separate database, both as holder and as an ordinary member.

## 11. Open questions

- **Q1. Pledges.** Dropped for now (B13). A pledge was "I expect to put in about €X", given before the ask is set;
  the ask in tiers gives people a number to respond to instead. Revisit if the holder wants a sense of what people
  can give *before* publishing the ask.
- **Q2. §7 in full:** the threshold's shape, who the care task is, what the notice says, and whether "came, gave
  nothing, no note" belongs in it at all.
- **Q3. Is a Cycle the right container for a small shared outing** (a dinner, a work day)? Proposed yes for now,
  since it brings participation, closing and history.
- **Q4. Permissions.** B2 uses task holders directly; the general rethink of how permissions are granted and shown
  is a separate project the owner wants to return to.
- **Q5. Receipts upload.** Have/missing now; uploads when the uploads work elsewhere in the app allows.

## 12. Not in scope

No payment integration or bank import; no multi-currency; no recurring expenses; no receipt OCR; feeding the
kitchen's shopping list costs into the food line automatically (a natural follow-up once lines exist).

## Slice A as built

- Amounts are integer cents in the database, the library and the API (`/api/budget-*` keeps its field names; no caller
  existed to break). `src/lib/money.ts` holds parsing (`parseMoney`, `parseMoneyOrThrow`, `parseOptionalMoney`),
  display (`formatMoney`, `moneyInputValue`) and `roundUpToWholeUnit`.
- A lone separator followed by exactly three digits is read as a thousands separator ("12.505" is 12,505), never as a
  third decimal; four or more decimals are refused.
- Per-person figures (the plan per member, the suggested ask) still round up to a whole unit.
- No currency symbol yet: B14's community currency moves to slice B, where the new page first shows one.
- Line items from the editor arrive as typed text and are converted in the Server Action, so a bad amount is refused
  by name instead of the row being dropped.
- `community.fund_support_per_backer` was converted too, though B17 removes it in slice H.

## Slice B as built

- **Tables.** `budget_section` (name, description, position, optional branch, optional task, `contingency_bp` in
  basis points) and `budget_line` (label, note, position, `direction` cost/income, `estimate_kind`
  amount/per_person/per_person_day/quantity, `amount` in cents (the rate for a rule), `quantity`, `days`, `gifted`,
  `gifted_by`, `done_at`/`done_by`). `budget_entry.line_id` ties an expense to a cost line and income to an income
  line; an entry has a line or a proposal, never both, and a reversal copies the line. `budget_cycle` gains
  `people_override` and the published ask's `published_tiers`, `published_people`, `published_at`, `published_by`
  (`contribution_per_member` stays the published average).
- **Migration `0133`** turns each budget's `fixed_costs` into lines: one section per branch the items named (in order
  of first appearance, only if the branch is still in the community) and "General" for the rest, rather than B1's
  single General section, since the branch was the only grouping the old list had. `perAttendee` becomes per person,
  a quantity becomes quantity × price. The `fixed_costs` column stays, unread, until slice H.
- **Arithmetic** is pure, in `src/lib/budget/estimates.ts`: a gifted line counts 0; a done line counts at what was
  spent; otherwise the larger of estimate and spent. Contingency is the section's percentage of its open cost lines,
  rounded up to the cent. A section's planned total is costs + contingency − income. The base adds spending against
  no line and takes off income against no line. Each tier is its total ÷ *P*, rounded up to a whole unit, never
  below zero; approved proposals count at the amount approved, waiting ones at the amount asked.
- **People counted** (*P*): the holder's override, else those marked coming, else every member. Per-person lines use
  the same *P* as the tiers, so they move together.
- **Who does what.** `canManageSection` is the holder, or a (non-shadow) holder of the section's task. A section
  manager changes that section's lines, description and contingency and marks its lines done; only the budget holder
  adds, renames, reorders, ties (branch, task) and removes sections, publishes the ask and sets *P*. A section can be
  tied only to a task of the same event or a standing one. A line or section with entries can't be removed, and a
  line with entries can't switch between cost and income. All of it needs the budget open.
- **New budgets** get an empty section per branch, by name, plus "General"; a clone copies sections and lines as
  estimates (nothing done), and a section's task follows that task's clone (a standing task stays, another event's
  task is dropped).
- **The published ask** records the tiers and *P* when published. The holder sees "base has gone up/down N per person
  since you asked" once the base tier has moved by at least one whole unit (B9's "set amount", fixed for now).
  Clearing the ask clears all of it.
- **Pages.** The overview (`AskCard`, `SectionsCard` in `PlanOverview.tsx`) replaces fixed costs, the pledge form,
  "plan so far" and "planned by branch". Each section has its own page (`/budget/sections/[id]`) with its lines,
  their rule written out ("9 × 31 people × 6 days"), spent, counts-as, status, contingency and the add/change forms.
  The entry form asks "Which line is it for?", grouped by section; the ledger shows the line. The edit page keeps
  only the title and the deadline.
- **Funding requests and allocation** use the new plan total, which already takes income off, so the shortfall is
  plan − ask × people − allocated, and the suggested ask is the "with approved" tier.
- **Deferred:** the community currency (B14) still has no symbol: adding it to the overview alone would have made the
  overview and the Money tab disagree, so it is its own small change. The proposal deadline stays until slice E
  replaces proposals with projects. Pledges are gone from the pages, but their table, functions and API route stay
  until slice H. Done-from-an-expense is slice C's.
- **The 2026 workbook** is the acceptance test in `tests/budget-sections.test.ts`, entered as sections with invented
  line names: 6,910.57 base over 31 people, 223 each. The workbook's own SUM is 22.08 lower, because its Blossom
  contingency cell holds text and is skipped; its projects (2,100) are slice E's.

## Slice C as built

- **Migration `0134`**: `budget_entry` gains `receipt` (have/missing), `flagged_at`/`flagged_by`/`flag_note`,
  `closes_line`, `as_contribution` and `offset_id`; a `reimbursement` entry kind; and `budget_entry_edit` (the
  before-values of each change to a pending entry). No `paid_by` column: an expense with no member was paid from the
  account, as before. No `counterparty_member_id`: payments between members are shared mode's (slice F).
- **Old "paid back" marks are not converted.** Postgres can't use an enum value in the transaction that adds it, and
  the migrator runs every pending migration in one, so `0134` can't write reimbursement entries for expenses marked
  `reimbursed_at` earlier. Instead such an expense is left out of what is owed (it was settled the old way), and
  `reimbursed_at` is no longer set; slice H can convert and drop it. This differs from §8.
- **Owed** (`owedFrom`, `getOwed`): per member, the counted expenses they paid for (net of reversals, less old
  paid-back ones) minus the reimbursements to them. A reimbursement is negative and is left out of the balance, the
  spending, the plan and the close-time warning; its reversal is a reimbursement too, so one `kind <> 'reimbursement'`
  covers both. `getBudgetMoney` adds the total owed (naming no one). Paying back never exceeds what is owed.
- **Offset (B12)**: "count it as their contribution" writes a reimbursement and a contribution sharing an
  `offset_id`; reversing either half reverses both. It can be asked for on the expense (applied when it counts) or
  chosen by the holder when paying back.
- **Trust rule (B11)**: an expense counts at once for the real holder (`holdsBudgetGrant`) or for the holder of the
  section's task entering it against that section's line (`managesLineSection`, deliberately not `canManageSection`,
  whose `isBudgetOwner` an open module grants to everyone). Only they can say the event's account paid. Everyone
  else's waits. "This line is done" is stored on the expense and applied when it counts, so a rejected claim never
  closes a line.
- **Flags, receipts, edits**: the holder flags a counted entry with a note (still counts) and clears it; receipts are
  have/missing on expenses; whoever entered a pending entry edits amount, text, date, receipt and line.
- **Settling refuses while anyone is owed**, except when the community's holder closes an ownerless event's books.
- **Pages**: the expense form asks who paid, the receipt, "this line is done" and "count towards my contribution"
  (marking the sections the person manages); the entry list shows receipts missing, flags, paid back and offsets,
  with flag and change forms; a "Who is owed" card with a pay-back form; the to-do strip on the overview; and
  `/budget/contributions` became **My money**. New API routes: `/api/budget-owed` (GET, POST to pay back),
  `/api/budget-entries/[id]` (GET edits, PATCH a pending entry), `/api/budget-entries/[id]/flag`; the `reimburse`
  route is gone.
- **The 2026 workbook** is the acceptance test in `tests/budget-expenses.test.ts`: its In-and-Out rows (names
  invented), entered against lines, give its column B per line, and the people still owed are the five its
  Reimbursements sheet and "Reimbursed?" column leave unpaid. Its playspace figure counts the shade pole bowls twice
  (also under Wood); the test says so. The loan row is slice E's.

## Slice D as built

- **No migration.** Import and export read and write through the existing functions: `previewImport` and
  `importRows` (`src/lib/budget/import.ts`) and `exportBudgetCsv` (`src/lib/budget/export.ts`). Each imported row
  goes through `recordEntry` (and `payBack` for a row marked reimbursed, `createBudgetLine` and
  `createBudgetSection` for a plan), so the trust rule and every check are the form's own.
- **Two steps, no staging table.** The preview writes nothing; the import reads the same text again with the
  preview's choices (a line per row, a row ticked or not) and refuses the whole import if any ticked row has a
  problem. The page is a client component calling two Server Actions; `POST /api/budget-cycles/[id]/import` (with
  `dryRun` for the preview) does the same over the API.
- **Problems and warnings.** A problem leaves a row out and can't be ticked (an unreadable date or amount, no amount,
  money both in and out, a payer who isn't a member, a row the person couldn't enter by hand, money in that looks like
  a loan until slice E). A warning leaves it out unless ticked: same kind, amount and date as an earlier row, or as an
  entry already in the ledger, so pasting a sheet twice imports nothing the second time.
- **The two known-bad rows** of the 2026 In-and-Out sheet are the loan (money in with no one named, a problem) and
  the second 386 on 3 July, which looks like the build fruit and veg entered twice (a warning; the workbook counts
  both, so the test ticks it). The plan named "two known-bad rows" without saying which; these are the two the
  sheet itself gives reason to doubt.
- **Lines are guessed.** The sheet's categories are coarser than the plan's lines, so a row whose category isn't a
  line's name gets the line sharing the most words with its description and category; a row matched only by its
  category follows the line most of that category's other rows matched by their own words. On the 2026 sheet 29 of
  35 rows land on the treasurer's line; the six that don't are filed under a different heading in the sheet (the
  cords under Power, the cart under Marketing, and so on). The guess is shown and can be changed per row.
- **Columns** are found by header, case and punctuation ignored, in English and a few Dutch words; dates day first
  or ISO; "Paid by" matches a member's full name, then a unique first name, then the event's or community's own name
  or a word like "pot" for the event's account. "Deducted from contribution" in a Reimbursed column becomes the
  offset of B12; "yes" becomes a pay-back.
- **A section's manager now sees their sections' entries** on the Money tab and in the CSV, as §5's table has it
  (`managedLineIds`, used by `listBudgetEntries`). Before this they saw only their own.
- **CSV out**: lines (estimate, actual, counts as, left, done), the ledger (oldest first, with section, line, paid
  by, receipt, status) and who is owed. Amounts are plain decimals with a point; a text cell starting with `=`, `+`,
  `-` or `@` is prefixed with `'` so a spreadsheet doesn't run it; the file starts with a byte-order mark so Excel
  reads accents. `GET /api/budget-cycles/[id]/export?what=lines|ledger|owed`; links on the Money tab.
- Event budgets only: the community's own budget has no lines to import against.

## Slice E as built

- **Migration `0135`**: entry kinds `loan` and `loan_repayment`; `budget_entry.lender_member_id` and `lender_name`;
  `budget_proposal.loan_bp` (basis points, default 0); `budget_line.loan_payoff`. DDL only, as Postgres can't use a
  new enum value in the transaction that adds it.
- **Backing stops limiting anything (B6).** Approval defaults to, and is capped by, what was asked. The per-backer
  setting is gone from Settings and no longer read; its column, `backingFor` and the support table stay until H, so
  the views keep their shape with `backedUpTo` always null. Event proposals are called projects on the page ("Propose
  a project", the Projects tab); the community budget's stay proposals. "Support this" became "I'd like this".
  Funding requests and overspends show no endorsement controls: nothing waits on them.
- **Loan share (B7)** is the holder's, set from the project card while it waits or once approved
  (`setProjectLoanShare`, `POST /api/budget-proposals/[id]/loan-share`), or with the approval (`loanBp`). Event
  projects only. The tier SQL counts `amount − round(amount × loan_bp / 10000)`; the borrowed part is returned
  beside it (`approvedBorrowed`, `waitingBorrowed`) and shown in the tier's detail, **not** as a planned loan-income
  line as B7 put it: a line would have to be kept in step with every change to the share or the approved amount,
  and the tier arithmetic already leaves the borrowed part out, which is all the line was for.
- **Loans are ledger entries** the event's real holder records (`recordEntry`, or `POST /api/budget-cycles/[id]/loans`):
  a lender, exactly one of a member or a name; optionally the approved project it pays for; never a line. A
  repayment names the lender too, can go against a cost line (the payoff line), and can't exceed what that lender is
  still owed across the whole community (names match whatever their case). Lenders are kept apart from `member_id`,
  so a loan is never in what a member is owed, and neither kind counts as income or contribution; repayments count
  as spent, loans as `borrowed`. Reversal works as for any entry.
- **The debt is the community's** (`loansFrom`, `getCommunityLoans` in `src/lib/budget/loans.ts`): lent − repaid per
  lender across every event. "Carried" is what is owed for loans made to events that have settled. Totals are open
  to everyone; per-lender figures go to the community budget's holder, the event's holder, and each lender for their
  own. A lender also sees their loan entries in the event's ledger now.
- **The payoff line** is added when a new event's budget is made (`addLoanPayoffLine`, from `ensureEventBudget`, so
  both a blank event and a clone): "Loan payoff" in the General section, for the amount carried, unless another open,
  unsettled event already has an undone one. A clone never copies the old event's payoff line. A budget made
  before the borrowing event settled gets none; the holder can add a line by hand. This is the known limit.
- **The fund request (B17)** asks for an amount (default the shortfall) with an optional reason, needs no published
  ask or plan, and is decided by the community budget's holder with no backing. The `event_allocation` and
  `event_deficit` proposal kinds stay as they are until H; only the backing went.
- **Import** still leaves a loan row out: the sheet's loan row names no lender, and a loan needs one. The holder
  enters it on the Money tab's Loans card instead.
- **Tests**: `tests/budget-projects.test.ts` (the 2026 playspace at 50%, lenders and the repayment cap, who sees
  what, the payoff line after settling, the fund request); the backing tests in `budget.test.ts` and
  `budget-settlement.test.ts` now say what replaced the cap.

## Slice F as built

- **Migration `0136`**: enums `budget_mode` (`pooled`, `shared`) and `budget_party` (`member`, `pot`, `fund`);
  `budget_cycle.mode` (default pooled); entry kind `payment`, with `payer_party`, `payee_party`,
  `counterparty_member_id` and `about_cycle_id` on `budget_entry`; tables `budget_sharer` (the holder's corrections to
  who shares, one per member) and `budget_opt_out` (a member out of a line, or out of one expense entered against no
  line; partial unique indexes keep each once). DDL only.
- **Choosing the mode** (`setBudgetMode`, `POST /api/budget-cycles/[id]/mode`): the event holder's, on the overview,
  only while the event has no entries and the books are open, and not to shared while an ask is published. Not at
  event creation as §6 put it: the event form knows nothing of budgets, and the budget page is where the choice is
  explained. A clone starts in the mode of the event it copies. Shared removes the loan payoff line (nothing is on it
  yet) and pooled puts it back if loans are carried; a shared budget is never given one.
- **Who shares** (`sharerIds`): participation `coming`, then `budget_sharer` overrides; setting someone back to what
  their participation says deletes the override, so a later change of mind about coming still counts.
- **Opt-outs** (`setOptOut`): per cost line, or per original expense with no line (an expense on a line is opted out
  of through the line). Your own, or the holder's for anyone. Nobody left: the item is split among everyone sharing.
- **Parties.** Everything is worked out over parties `m:<id>`, `pot` and `fund` (`computeShared`). An expense a member
  paid is theirs; an expense the event's account paid, and all income (treated as received by the account), are the
  pot's. Each original, net of its reversals, is split in date order with `splitEvenly`, the odd cents continuing round
  the sorted member ids from one item to the next. **Balance = paid − share + payments made − payments received**:
  §6 has the last two signs the other way round, which would double a debt instead of clearing it.
- **After the books close** the pot's figures merge into the fund's: settling sent the account's money to the
  community's budget, so what the people sharing owed the account, they now owe the fund. B19(a) is covered by the
  ordinary fund request plus paying from the account, rather than the fund paying lines directly. B19(b) is
  `recordPayment` from `fund`, by the fund's holder only, after settling, up to what that member is owed; the debt then
  shows as owed to the fund by whoever hasn't paid. If the event ends with its account short and the community
  declines to cover it, the shortfall stays with the account and is not shared out: a known edge, as a shared
  event's account only spends what it was given.
- **Payments** are `payment` entries, `amount` positive. A side that is the event's account lives in the event's
  scope; one that is the fund lives in the fund's scope with `about_cycle_id` set, so the fund's balance moves and
  the event's settled books don't. Cash moves only when the scope's own account is a side (`cashEffect`), and in
  shared mode an expense a member paid moves none. Either side records; it counts at once when recorded by the side
  that was paid (an account's holder for an account), by an account's holder for a payment from it, or by the event's
  holder between two members, and otherwise waits for whoever was paid (`confirmPayment`/`rejectPayment`, which
  `confirmEntry`/`rejectEntry` hand payments to). A payment can't be reversed; record one back the other way. A
  pending payment between two members doesn't hold up settling.
- **What shared turns off**: the ask (`publishBudgetAsk`), contributions, `asContribution`, loans and repayments,
  `getOwed`/`payBack` (nothing is owed by the account), the holder's "people are owed" to-do, and the budget's place
  in My money. Settlement skips the still-owed check.
- **Who sees it**: `getSharedBalances` gives everything to the event's holder, the fund's holder, everyone sharing and
  anyone with a party, and the total only to anyone else. `listBudgetEntries` shows a sharer every entry.
- **The page**: a "How is this event paid for?" card for the holder while nothing is entered; in shared mode the
  Shared costs card replaces the ask: your balance, payments waiting (with "It arrived" / "It didn't" for whoever
  was paid), the suggested payments with "I paid this" / "I got this" / "Pay from the community's budget", everyone's
  balance, "What I didn't have", the holder's who-shares and leave-out controls, and a form for any other payment.
  The Money tab drops contributions, who's owed and loans. API: `GET /api/budget-cycles/[id]/shared`, `POST` to
  `…/sharers`, `…/opt-outs`, `…/payments`.
- **Not done**: My money leaves shared budgets out rather than showing a shared balance there; the CSV export's "who
  is owed" is the pooled reading; import can't bring payments in.
- **Tests**: `tests/budget-shared.test.ts` (the split's sums for every amount and group size, suggestions settling
  random balances exactly, four people with six expenses and opt-outs settling to zero, confirmation and who may
  record, privacy, who shares, what shared refuses, mode and the payoff line, a clone, the account as a payer, the
  fund making Bob whole and Alice owing the fund, the account's place passing to the fund).
