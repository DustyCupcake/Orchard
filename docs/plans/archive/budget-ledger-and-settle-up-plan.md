# Budget: a ledger that can carry the camp's books, and a settle-up mode for everything else

**Status:** planned 2026-12-08, nothing built. Written after comparing the 2026 camp budget workbook
(kept outside the repo; it names members, so it is not copied here) against what the Budget module does today.
The module's design record is [`archive/budget-funds-plan.md`](archive/budget-funds-plan.md); this plan builds on it
and says below which of its decisions it changes (D8 and D13, in §5) and which it leaves alone.

> The current budget holder is not sure doing the budget in the app entirely is a good idea, because a
> spreadsheet is more flexible. **(context, not a decision)**
> "An ad-hoc mode for events that allows everyone to put in expenses and then calculates who needs to reimburse
> whom, what amount. It would not even necessarily be a different mode, because the camp budget could just be
> another element in that, and people can say that they sent money to another member instead of the
> contribution." **(the direction, agreed to be looked at; the shape below is a proposal)**

**Working principle (proposed, to be confirmed):**

> **The app is the source of truth for what happened, and the spreadsheet stays available for what-ifs.**
> Everything the workbook does by hand today (linking an expense to a plan line, adding up who is owed, tracking
> loans, netting a purchase against a contribution) the app should do from one entry, once. The app does not have
> to match the workbook's freedom to restructure; it has to never make the holder retype something, and to let
> them take the numbers out whenever they want.

**Not numbered phases.** Per the project's convention, each slice in §6 is a standalone feature.

---

## 1. What the workbook does that the app does not

Five sheets: **Budget** (a plan grouped by branch with a planned column, a "realisation" column, 8% contingency per
branch, a per-person-per-day kitchen rate, planned income), **In and Out** (one row per expense or income:
date, category, description, amount, who paid, receipt yes/no), **Reimbursements** (a hand-kept list), **Contributions**
(one anonymous row per person) and a category list.

Verified against the code, in order of how much each one matters:

| # | Gap | Where it bites in the code |
|---|---|---|
| 1 | **An expense cannot attach to a plan line.** The workbook's whole point is plan against actual per line. In the app an expense can only be tied to an *approved proposal* (`recordEntry`, `ledger.ts`); fixed costs, where a holder enters a plan top-down, can never receive actuals. | `budget_entry.proposal_id` is the only link; `getBudgetMoney` reports planned-vs-spent per proposal only |
| 2 | **Whole units only.** `amount` is an integer in every table and in the `fixedCosts` / `lineItems` JSON, and `recordEntryInput` is `z.number().int()`. 21 of the 36 rows in the 2026 ledger sheet have cents. Splitting a bill three ways needs cents too. | `src/db/schema/budget.ts` (documented as a deliberate posture), `formatAmount` = `toLocaleString()`, no currency anywhere |
| 3 | **No "who is owed what".** Reimbursement is a flag on one expense (`reimbursed_at`) and an "Owed to X" tag per entry. Nothing adds up per person, and there is no partial payment. The workbook's reimbursement list was marked "incomplete list"; the ledger sheet shows five members owed roughly €900 who are not on it. | `markEntryReimbursed`, `LedgerSection.tsx` |
| 4 | **No loans.** The camp lends itself money across years: money in from a member, repaid later, a balance carried into next year, large projects half-funded by loan. The app has contributions and income, and nothing that is owed back. | no `loan` anywhere in `src/` or the spec |
| 5 | **Planned income is missing.** The plan is costs only; the container rent-out, a refundable deposit and loans are income lines in the workbook. The page's "left to cover" subtracts income *already recorded*, never income expected. | `getEventPlan` |
| 6 | **Entries cannot be corrected.** Never edited, never deleted; a typo is a reversal plus a new entry. Right for a confirmed entry, heavy for a pending one or for a holder's own data entry. | `reverseEntry` |
| 7 | **Netting a purchase against a contribution.** One member's €181.50 purchase was "deducted from contribution". The app can record the expense and the contribution but not that no cash moved. | no link between the two |
| 8 | **Getting data in and out.** 36 rows by hand, one form each; no paste or CSV in, no CSV out. | none |
| 9 | **Smaller:** a line cannot be both per-attendee and multiplied by days (`lineItemInput` refines them as exclusive), so €9 × people × days is pre-multiplied by hand; no contingency percentage; receipts are a free-text note with no had/missing flag; no planned reserve line ("Peach Bank"). | `lineItemInput`, `receiptNote` |

**What the workbook gets wrong, which is the argument for doing this.** Its ledger sheet totals €6,029.48 out; its
realisation column says €4,571.79, because the "added to budget realisation?" column is empty on every row and
the two sheets are kept in step by hand. The headline surplus ignores the loan taken in, the loans repaid, and the
reimbursements still owed. Dates are text, one amount is typed with a comma and is text, and two rows of exactly
€386 on the same day (one "build", one "event", different payers) look like a possible duplicate. None of that is
carelessness; it is what a second place to type a number does. These are findings from reading the workbook and are
to be checked with the holder, not treated as verified accounting.

**What the app already does better, and must not lose:** contributions are tied to a person and a purpose and the
holder alone sees who paid (the workbook anonymises by number to get the same effect); the previous event's fixed costs
carry forward; members record their own expenses and see what became of them; every change leaves a trail.

## 2. The model that makes the camp and the ad-hoc case the same thing

Today a budget scope (an event's, or the community's own) is the only counterparty in the ledger: every entry is
"into" or "out of" it, with an optional member attached. That is why a reimbursement is a boolean on an expense and
a loan has nowhere to live.

**Proposed: a ledger is money moving between parties, and a party is a member or the scope's pot.** The camp's "paid by
the camp" (the workbook's pseudo-person) is the pot.

| What people say | Moves | Today |
|---|---|---|
| "I paid my contribution" | member → pot | `contribution` |
| "I bought the table" | member fronts it; the pot (or a set of members) owes the member | `expense` + `member_id` |
| "I was paid back" | pot → member | `reimbursed_at` flag |
| "I lent the camp 337" | member → pot, owed back | nothing |
| "The camp repaid my loan" | pot → member | nothing |
| "I sent Sam 40 instead of paying the camp" | member → member | nothing |
| A shared bill split three ways | one member fronts it; three members owe their share | nothing |

From that, two numbers fall out for any scope: **each party's net position** (what they are owed or owe), and **the
fewest payments that settle everyone**. The camp's reimbursement list, the loan ledger and the ad-hoc "who pays whom"
are three views of those two numbers, so they are built once (slice D).

**The pot's balance keeps its current meaning** (confirmed entries, counted when the holder confirms them, which is
what `getBudgetMoney` does today), so settlement of an event into the community's budget (`settlement.ts`) and the
allocation machinery are untouched. What is new is a second, separate quantity: **owed**, which is cash and
obligations kept apart, as the holder already keeps them in the workbook.

## 3. Decisions

Each is marked **(proposed)** until the product owner agrees. Later documents cite them by number. They are numbered **L1–L10** so they cannot be confused with the archived plan's D-numbers, which this plan cites as "archived D8".

- **L1. Amounts are integer minor units (cents) everywhere in the module, behind one money helper.** *(proposed)*
  Not `numeric`, not a second "ledger-only" unit: a plan in euros against actuals in cents would need a
  conversion at every comparison. One migration multiplies every stored amount by 100, including the `fixedCosts` and
  `lineItems` JSON, `plan_snapshot`, pledges and the ask. The helper owns parsing ("74,95" and "74.95" both work, and
  the text the sheet got wrong cannot happen), formatting (locale-aware via the date-locale plan's locale, with a
  community currency, default EUR) and the split arithmetic below. Why not stay whole-unit and round: splits and
  reimbursements of real receipts do not round, and the holder's objection is exactly that the app is less exact
  than the sheet.
- **L2. An expense can name a plan line.** *(proposed)* A line is a fixed-cost line or one of an approved
  proposal's line items; each gets a stable id (today they are anonymous `{label, amount}` objects in JSON). The
  expense stores the line id; the existing `proposal_id` stays and is implied when the line belongs to a proposal.
  Plan against actual is then per line and per branch (the rollup `budgetByBranch` already exists for the plan side).
  An expense with no line is allowed and shows as "unplanned", because real purchases do not always match the plan.
- **L3. Reimbursement becomes an entry, not a flag.** *(proposed)* A `reimbursement` entry (pot → member) reduces what
  that member is owed, may be partial, and is balance-neutral for the pot (the expense already counted when it was
  confirmed). `reimbursed_at` is kept and filled in when a member's owed amount reaches zero, so nothing that reads
  it breaks and there is no data migration beyond backfilling entries for already-marked expenses.
- **L4. Loans are two entry kinds, `loan` and `loan_repayment`, between a member and the pot.** *(proposed)* A loan is
  money in that is **not** a contribution and **not** income: it raises the pot's cash and creates an obligation, so
  it does not count toward the ask and does not flatter the surplus. Outstanding loans per lender are carried across
  events through the community's own budget, which is where the workbook already carries them. Open question Q4.
- **L5. Offsetting a purchase against a contribution is one action that writes the pair.** *(proposed)* It records a
  `reimbursement` and a `contribution` for the same member and amount, linked by one `transfer_id`
  (the column already exists for paired entries). The member's contribution count and their owed amount both come out
  right and no cash is claimed to have moved.
- **L6. A pending entry can be edited by whoever entered it, until it is decided.** *(proposed)* The holder's own
  confirmed entries stay immutable; a correction is still a reversal. What changes is only that a member who
  mistyped an amount, or a holder entering 36 receipts, is not forced through a reversal of something nobody has
  relied on yet. Edits to a pending entry are kept in a small history so "never edited without a trace" still holds.
- **L7. Planned income lines.** *(proposed)* Fixed costs gain a sibling list of planned income (label, amount, kind:
  income, deposit, loan). They feed "left to cover" and the plan total; they are not entries and move no money.
- **L8. Shared mode is a setting on a budget, not a second module.** *(proposed)* `mode: managed` (today's
  behaviour, and the default) or `shared`. Shared changes three things and nothing else; see §5.
- **L9. Export is a first-class feature, not an afterthought.** *(proposed)* CSV of the ledger (with line, branch,
  payer, receipt flag, status) and of the per-person balances, for the holder, and for each member their own rows.
  This is the direct answer to "a spreadsheet is more flexible": the holder can always slice the app's numbers in one.
- **L10. Money still never moves through the app.** *(unchanged from the archived plan)* The app records what people
  say happened. "Settle up" shows who should pay whom and records that they did; it does not pay anyone.

## 4. What the settle-up computes

For a scope, per party: `net = what they are owed − what they owe`, from confirmed entries only, reversals netted.

- An **expense** paid by member M with participants P₁…Pₙ and shares s₁…sₙ (summing to the amount) credits M with the
  amount and debits each Pᵢ with sᵢ. In a managed budget the single participant is the pot, which is today's behaviour.
- **Equal split** divides in cents and hands the remainder, one cent at a time, to participants in a fixed order
  (payer last), so shares always sum exactly. Other split types: by shares (2 adults, 1 child) and exact amounts.
  The default participants are the members who declared themselves coming (`participation`); an expense may add or remove.
- A **reimbursement, loan, repayment or member payment** moves a net position between two parties.
- **Fewest payments:** repeatedly match the largest creditor with the largest debtor and transfer the smaller of
  the two. This is not guaranteed minimal in the worst case (that problem is NP-hard) but is within one payment of it
  for the group sizes here, and it is deterministic, which matters more: the same inputs must show the same
  suggestions to everyone. A test pins the tie-break rule.
- A suggested payment is only a suggestion until someone records it; recording it creates a pending
  `payment` that the **receiver** confirms ("yes, I got it").

## 5. Shared (ad-hoc) mode: what changes

A weekend away, a birthday dinner, a work day with a shopping run: a handful of people, no holder, nobody needing to be
asked. Three changes, each reversing something the managed budget deliberately does:

1. **Who sees entries.** Managed: only the holder and the member concerned (archived D8). Shared: every participant sees
   every entry, because splitting a bill in private cannot work. Totals are unchanged; the setting is stated plainly
   where a budget is switched to shared, and can only be set while the budget has no entries, so nobody's earlier
   privacy is changed after the fact. *This amends D8 for a budget that opts in; it does not change it for any other.*
2. **Who confirms.** Managed: a real grant-holder confirms (archived D13). Shared: the payer's entry counts at once; any
   participant it is split with can *flag* it, which marks it and shows it at settle-up but removes nothing; the
   budget's creator can reverse it with a note. Payments between members are confirmed by the receiver. *D13 still
   governs money in a managed budget, and the `holdsBudgetGrant` checks do not move.*
3. **What the screen offers.** Shared hides proposals, backing and the plan/ask (nothing to decide) and leads with
   "Add an expense" and "Who pays whom".

**How an ad-hoc event exists.** An event's budget is made with its Cycle today (`ensureEventBudget`), and the
community's own budget is a single standing one. The proposal is an ad-hoc event **is** a lightweight Cycle,
with a Cycle type such as "Outing", whose budget is created in shared mode. That reuses participation ("who is coming"),
the member list, closing and history for free. Open question Q1 is whether a Cycle is too heavy for "dinner on Friday".

**The camp is the same thing with a pot.** A managed budget is a shared one whose pot is a party, with a holder who
confirms, a plan, an ask and proposals. The members who sent money to each other "instead of the contribution" are
recorded as member payments and appear in both people's balances.

## 6. Slices

Each is standalone, tested against real Postgres, manually verified, and lands with its own CHANGELOG entry.
The order is by value to the camp, and each leaves the app releasable.

**Slice A: Cents.** L1. The migration, the money helper, every `z.number().int()` on an amount, every display, the
API and MCP routes that accept amounts (their contract changes from whole units to minor units or decimals; to be decided
with the API consumers, and the untracked `mcp-interface-plan.md` should be read first), and the existing tests'
fixtures. Largest blast radius, least visible, and everything below needs it. Done when: a €74.95 expense round-trips
through the form, the ledger, a reversal, the settlement transfer and the export without rounding, and every existing
budget test still passes on scaled fixtures.

**Slice B: Getting data in and out, and fixing a typo.** L6 and L9. Edit-while-pending with history; paste-from-
spreadsheet and CSV import for expenses (date, category, description, amount, payer, receipt), with a preview that
lists every row's problems before anything is written; CSV export of the ledger and balances. Done when: the 2026
In-and-Out sheet imports in one paste with no hand correction apart from the two flagged rows.

**Slice C: Plan against actual.** L2 and L7, the smaller items of gap 9 that belong to the plan (a days multiplier, a
contingency percentage per branch, a planned reserve line). Stable line ids, an expense picks a line, the page shows
planned / spent / left per line and per branch, planned income lines feed "left to cover". Done when: the 2026 plan
entered as fixed costs shows a realisation per line that matches the sheet's.

**Slice D: Parties, reimbursements, loans, settle-up.** L3, L4, L5 and §4. New entry kinds, the per-member
balance, the "owed" view for the holder, the partial-reimbursement flow, a member's own "My balance" across budgets
(extending `/budget/contributions`), loans carried across events through the community's budget. Done when: from the 2026
ledger the app lists the same members as owed, with the same amounts, as an independent sum of the sheet, and
marking them paid clears them.

**Slice E: Shared mode.** §5, on top of D. The setting, shared visibility, flagging, receiver-confirmed payments,
the Outing Cycle type and a shared-mode screen. Done when: four people add six expenses with different splits and
the page's suggested payments settle every net to zero exactly.

**Slice F: Receipts.** A had/missing flag now; upload later, since `receiptNote` already marks where an attachment id
goes. Can ship with C. Left out of the main sequence because the workbook itself records only yes/no.

## 7. How it gets checked

- Library tests per slice, in the existing `tests/budget-*.test.ts` style, against real Postgres via `test.sh`
  (separate files as separate arguments, per the zsh note in the project memory).
- **The 2026 workbook as the acceptance test.** Its figures are the real case: 36 ledger rows, nine payers, loan in and
  out, one offset, one carry-over. A fixture built from it **with member names replaced by placeholders** is checked
  in; the real file is not.
- Property tests on §4: any set of expenses and splits sums to zero across parties, shares always sum to the amount,
  and the suggested payments settle every party to exactly zero.
- Privacy tests, as before: a non-participant of a shared budget, a non-holder of a managed one and an Admin who is
  neither all see totals and nothing else.
- Manual verification in a browser against a separate database, as for every earlier feature.

## 8. Open questions for the product owner

- **Q1. Is a Cycle the right container for an ad-hoc event?** The alternative is a budget with no Cycle, which the
  schema allows only once (the community's own). Lightweight Cycles reuse everything but may feel heavy for a dinner.
- **Q2. Who owns a shared budget?** Proposed: its creator, with no grant involved. That is the first budget with no
  permission-grant authority; it needs to be an explicit exception in the spec.
- **Q3. Currency.** One community currency (default EUR) set in settings, or per budget? Proposed: per community, no
  conversion, ever.
- **Q4. Where do loans live when a camp is closed?** Proposed: on the community's own budget, as the workbook does,
  repaid from whichever event has the money. Needs a call on whether a lender can see only their own loan or the
  whole list (proposed: own only, holder sees all).
- **Q5. Does the holder who prefers the workbook accept this?** The honest test is slice B plus the 2026 import: if
  they can paste the sheet in and get every number they had, with the three they could not (owed per person, loans,
  realisation per line), the objection is answered. If not, the gap is worth hearing before slice C.
- **Q6. The API.** The budget routes take whole units. Changing to cents is breaking for any caller; who calls them?

## 9. What this does not do

No payment integration, no bank import, no multi-currency or exchange rates, no recurring expenses, no receipt
OCR, and no change to how proposals are backed or approved. The roadmap's "tag a line item to a task" is a separate
idea that this plan does not touch; L2's stable line ids are a prerequisite it would also need.

When a slice ships, update `docs/spec.md`'s Budget section (the ledger, "who sees the money", settlement) and the
CHANGELOG, and move this plan to `archive/` in the same commit as the last slice.
