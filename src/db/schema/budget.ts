import { sql } from "drizzle-orm";
import { boolean, date, index, integer, jsonb, pgEnum, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { branch } from "./branch";
import { community } from "./community";
import { cycle } from "./cycle";
import { member } from "./member";
import { phase } from "./phase";
import { task } from "./task";

// `voting` is retired: rounds, ranked voting and confirmation were replaced by
// always-open proposals that members back (docs/plans/archive/budget-funds-plan.md
// Phase 2). The value stays in the enum because Postgres cannot drop one; the
// migration moved every row off it, and nothing writes it. What remains is
// `proposals_open` (an event's budget is open) and `confirmed` (it is finished:
// the owner marked it done, or it was confirmed under the old rules).
export const budgetCycleStatusEnum = pgEnum("budget_cycle_status", [
  "proposals_open",
  "voting",
  "confirmed",
]);

// What a proposal is for. `spending` is a member's own proposal in an event's
// budget or the community's. The other two are the community budget's
// proposals *about an event*, listed with the community's and decided by its
// holder, and are the only way an event ever draws on the community's money
// (docs/plans/archive/budget-funds-plan.md D9, D14): `event_allocation` asks for the
// shortfall an event's plan leaves, and `event_deficit` asks the community to
// cover an overspend an event settled with.
export const budgetProposalKindEnum = pgEnum("budget_proposal_kind", ["spending", "event_allocation", "event_deficit"]);

export const budgetProposalStatusEnum = pgEnum("budget_proposal_status", [
  "open",
  "approved",
  "declined",
  "withdrawn",
  "closed",
]);

// Collecting what's on the table before deciding what gets funded — see
// docs/spec.md's "Budget" and docs/plans/development-plan.md's Phase 26/27.
// An event's budget is the event's own: one is made with the event
// (src/lib/budget/cycles.ts's ensureEventBudget), and at most one
// unfinished row can exist per event. Rows with no `cycle_id` are the
// community's own, and are held to one unfinished row per community by
// createBudgetCycle. See docs/plans/archive/budget-funds-plan.md.
// How an event's spending is paid for (docs/plans/budget-overhaul-plan.md §6).
// `pooled`: members contribute towards an ask, and the event's account pays.
// `shared`: no ask; everything spent is split among the people taking part,
// and they settle up with whoever paid.
export const budgetModeEnum = pgEnum("budget_mode", ["pooled", "shared"]);

// A side of a payment in a shared budget: a member, the event's own account,
// or the community's budget (B19).
export const budgetPartyEnum = pgEnum("budget_party", ["member", "pot", "fund"]);

export const budgetCycle = pgTable(
  "budget_cycle",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    communityId: uuid("community_id")
      .notNull()
      .references(() => community.id),
    // Ties to a real Cycle when cycles are on — the same optional-
    // association pattern Task itself already uses.
    cycleId: uuid("cycle_id").references(() => cycle.id),
    title: text("title").notNull(),
    // Array of {label, amount} — the non-negotiable floor, entered by the
    // owner. Amounts are integer cents, like every amount in the module
    // (src/lib/money.ts; whole units until migration 0129).
    fixedCosts: jsonb("fixed_costs").notNull().default([]),
    // Optional: blank means proposals stay open until the owner closes them. An event's
    // budget is made with the event, and there is no honest date to invent for it. See
    // docs/plans/archive/budget-funds-plan.md D2.
    proposalDeadline: timestamp("proposal_deadline", { withTimezone: true }),
    status: budgetCycleStatusEnum("status").notNull().default("proposals_open"),
    // Budget authority is not stored on this row. `budget`
    // PermissionGrants (any number of tasks may carry one) are configured under Settings → Access &
    // permissions, and its task's placement must match this row's
    // `cycleId` (including null === null) for its current holder to own
    // this budget cycle.
    // Set only on confirming (status -> `confirmed`) — see
    // src/lib/budget/voting.ts's confirmBudgetCycle. "A human selection
    // informed by, not bound to, the ranked order" (docs/spec.md's
    // Budget: Confirmation) — a plain jsonb array of proposal ids rather
    // than a join table, matching lineItems/fixedCosts' own "opaque list,
    // read only by whoever's looking" posture elsewhere in this schema.
    confirmedProposalIds: jsonb("confirmed_proposal_ids"),
    // Required whenever confirmedProposalIds deviates from the aggregate
    // ranked order for the same funded count — see
    // src/lib/budget/voting.ts's requiresConfirmationRationale.
    confirmationRationale: text("confirmation_rationale"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => member.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // Whether the event's budget has been wrapped up, which lets closeCycle
    // (src/lib/cycles/lifecycle.ts) skip its warning. Separate from `status`
    // reaching `confirmed` (finished): a budget finishes when settlement begins,
    // and is settled once its books are closed.
    //
    // Settlement replaced "mark done" (docs/plans/archive/budget-funds-plan.md D7): the
    // moment an event's books close. The column keeps its original name rather
    // than being renamed, because a rename is a destructive-looking migration for
    // no behavioural gain; the property is `settledAt`. Set when a budget with
    // nothing owed is settled, or, when it overspent, once the community has
    // decided whether to cover the overspend.
    settledAt: timestamp("owner_marked_done_at", { withTimezone: true }),
    // The ask the owner settles on: what each person is asked to contribute to
    // this event, in cents. An average, not a bill: members pay
    // what they can, which is the point of the sliding scale, and it need not
    // equal what the plan implies. Null until the owner sets one. Per event only;
    // the community's own budget has no ask. docs/plans/archive/budget-funds-plan.md 3b.
    contributionPerMember: integer("contribution_per_member"),
    // Who the plan is spread over, when the holder knows better than the
    // sign-ups (docs/plans/budget-overhaul-plan.md B8). Null: the members
    // coming, else every member.
    peopleOverride: integer("people_override"),
    // The ask as published (B9): `contributionPerMember` above is the average
    // asked; these record what it was set against, so the page can say how far
    // the tiers have moved since. Never a lock. `publishedTiers` is
    // {base, withApproved, everything} in cents per person.
    publishedTiers: jsonb("published_tiers"),
    publishedPeople: integer("published_people"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    publishedBy: uuid("published_by").references(() => member.id),
    // Pooled or shared (§6). Changed only while the budget has no entries.
    mode: budgetModeEnum("mode").notNull().default("pooled"),
  },
  (t) => [
    // One unfinished budget per event. A finished one stays as history, so an event's
    // earlier rounds are not a conflict; only a second *open* one is.
    uniqueIndex("budget_cycle_one_unfinished_per_event")
      .on(t.cycleId)
      .where(sql`${t.cycleId} is not null and ${t.status} <> 'confirmed'`),
  ],
);

// ---------------------------------------------------------------------------
// Sections and lines (docs/plans/budget-overhaul-plan.md B1-B5)
// ---------------------------------------------------------------------------
//
// An event's budget is sections of lines, each line with an estimate and,
// once expenses are entered against it, an actual. What the event needs falls
// out of the totals. A section can be tied to a branch (for grouping) and to a
// task, whose holder manages the section's lines (B2, canManageSection).

export const budgetSection = pgTable(
  "budget_section",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    communityId: uuid("community_id")
      .notNull()
      .references(() => community.id),
    budgetCycleId: uuid("budget_cycle_id")
      .notNull()
      .references(() => budgetCycle.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    position: integer("position").notNull().default(0),
    branchId: uuid("branch_id").references(() => branch.id, { onDelete: "set null" }),
    // The task whose holder manages this section. A deleted task leaves the
    // section to the budget holder.
    taskId: uuid("task_id").references(() => task.id, { onDelete: "set null" }),
    // Added on top of the lines that are not done yet, in basis points
    // (800 = 8%). B5.
    contingencyBp: integer("contingency_bp").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("budget_section_budget_idx").on(t.budgetCycleId)],
);

// `cost` lines add to what the event needs, `income` lines (container rent, a
// deposit coming back) take from it.
export const budgetLineDirectionEnum = pgEnum("budget_line_direction", ["cost", "income"]);

// How a line's estimate is worked out (B3). `amount` is the figure itself;
// `per_person` is amount x the people counted; `per_person_day` is amount x
// people x `days`; `quantity` is amount x `quantity`. The rules follow the
// people counted, so the kitchen's line moves when someone signs up.
export const budgetLineEstimateKindEnum = pgEnum("budget_line_estimate_kind", [
  "amount",
  "per_person",
  "per_person_day",
  "quantity",
]);

export const budgetLine = pgTable(
  "budget_line",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    communityId: uuid("community_id")
      .notNull()
      .references(() => community.id),
    // Kept alongside the section's, so a budget's lines are read in one query.
    budgetCycleId: uuid("budget_cycle_id")
      .notNull()
      .references(() => budgetCycle.id, { onDelete: "cascade" }),
    sectionId: uuid("section_id")
      .notNull()
      .references(() => budgetSection.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    note: text("note"),
    position: integer("position").notNull().default(0),
    direction: budgetLineDirectionEnum("direction").notNull().default("cost"),
    estimateKind: budgetLineEstimateKindEnum("estimate_kind").notNull().default("amount"),
    // Cents: the estimate for `amount`, the rate per person (per day) for the
    // per-person rules, the price of one for `quantity`.
    amount: integer("amount").notNull().default(0),
    quantity: integer("quantity"),
    days: integer("days"),
    // Given rather than bought: counts as zero, and says so.
    gifted: boolean("gifted").notNull().default(false),
    giftedBy: text("gifted_by"),
    // Done means known (B4): the line counts at what was spent on it, and its
    // contingency drops out.
    doneAt: timestamp("done_at", { withTimezone: true }),
    doneBy: uuid("done_by").references(() => member.id),
    // Paying off the loans earlier events took (B7): added to a new event's
    // budget while the community still owes its lenders, never copied by a clone.
    loanPayoff: boolean("loan_payoff").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("budget_line_section_idx").on(t.sectionId), index("budget_line_budget_idx").on(t.budgetCycleId)],
);

// An itemized funding request — any member, at any time, in an event's budget
// or in the community's own (`cycle_id` null). Other members back it
// (budget_proposal_support) and the holder of its scope approves it, up to
// what its backers cover (docs/plans/archive/budget-funds-plan.md D12). There are no
// rounds: `budget_cycle_id` names the event's budget row, or the old round a
// community proposal came from, and is null for a proposal made since.
export const budgetProposal = pgTable("budget_proposal", {
  id: uuid("id").primaryKey().defaultRandom(),
  communityId: uuid("community_id")
    .notNull()
    .references(() => community.id),
  // The scope: an event, or null for the community's own budget. Kept here
  // rather than read through the budget row because a community proposal has
  // no budget row any more.
  cycleId: uuid("cycle_id").references(() => cycle.id),
  budgetCycleId: uuid("budget_cycle_id").references(() => budgetCycle.id),
  submittedBy: uuid("submitted_by")
    .notNull()
    .references(() => member.id),
  title: text("title").notNull(),
  description: text("description"),
  // Array of {label, amount} — the itemized cost breakdown.
  lineItems: jsonb("line_items").notNull().default([]),
  // Sum of lineItems' amounts, recomputed server-side on every write —
  // stored alongside for cheap sorting/display rather than summing
  // jsonb on every read.
  totalAmount: integer("total_amount").notNull(),
  branchId: uuid("branch_id").references(() => branch.id),
  phaseId: uuid("phase_id").references(() => phase.id),
  kind: budgetProposalKindEnum("kind").notNull().default("spending"),
  // The event an `event_allocation` or `event_deficit` is about. The proposal's own
  // `cycle_id` stays null: it sits in the community's list and is decided by the
  // community budget's holder.
  eventCycleId: uuid("event_cycle_id").references(() => cycle.id),
  // The event's plan as it stood when the request was made, so what is approved
  // is what was shown: fixed costs, each approved proposal, the ask, who it was
  // spread across, income recorded, and what had already been allocated.
  planSnapshot: jsonb("plan_snapshot"),
  requestedContributionPerMember: integer("requested_contribution_per_member"),
  expectedContributors: integer("expected_contributors"),
  status: budgetProposalStatusEnum("status").notNull().default("open"),
  // Set when the scope's holder approves or declines it.
  decidedBy: uuid("decided_by").references(() => member.id),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  // The holder's reasoning. Required on a decline; this is what replaced the
  // confirmation rationale a funded set used to need.
  decisionNote: text("decision_note"),
  // What was approved: at most the amount asked, and at most what the backers
  // cover. Null until approved.
  approvedAmount: integer("approved_amount"),
  // The part of a project funded by a loan, in basis points (5000 is half), set
  // by the holder (B7). Only the rest counts towards the ask's tiers.
  loanBp: integer("loan_bp").notNull().default(0),
  submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
});

// "I support this", one per member per proposal, withdrawable — the same shape
// as interest in a programme proposal. The proposer is the first backer
// without a row of their own and cannot support their own proposal. Counts are
// public; who is behind them only to the proposer and the scope's holder (see
// src/lib/budget/proposals.ts).
export const budgetProposalSupport = pgTable(
  "budget_proposal_support",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    proposalId: uuid("proposal_id")
      .notNull()
      .references(() => budgetProposal.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => member.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("budget_proposal_support_member_unique").on(t.proposalId, t.memberId)],
);

// "How much would you contribute?" — it used to be a field on the ranking
// ballot, which is gone. One replaceable figure per member per event budget,
// private to the member and the owner, with its total open to everyone
// (docs/plans/archive/budget-funds-plan.md D16). It informs the plan as a whole and is
// not part of any one proposal.
export const budgetPledge = pgTable(
  "budget_pledge",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    budgetCycleId: uuid("budget_cycle_id")
      .notNull()
      .references(() => budgetCycle.id),
    memberId: uuid("member_id")
      .notNull()
      .references(() => member.id),
    // Cents, like every amount in the module.
    amount: integer("amount").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("budget_pledge_member_unique").on(t.budgetCycleId, t.memberId)],
);

// RETIRED, kept readable as history: nothing writes this any more (ranked voting
// was replaced by backed proposals — see budgetProposalSupport). Its
// contribution signals were copied into budgetPledge by the migration.
//
// A member's full ranking of the cycle's proposals, plus an optional
// "how much would you contribute this year?" signal — one row per
// member per cycle, replaceable until voting closes (no DB-level
// unique constraint; enforced the same select-then-update-or-insert
// way Assemblies' own submitAssemblyResponse already does). No FK on
// the ids inside rankedProposalIds — validated at the application
// layer against the cycle's actual proposal set instead, the same
// posture jsonb id-lists already take elsewhere in this schema
// (Requirement.value's completed_task, budgetCycle.confirmedProposalIds
// above).
export const budgetVote = pgTable("budget_vote", {
  id: uuid("id").primaryKey().defaultRandom(),
  budgetCycleId: uuid("budget_cycle_id")
    .notNull()
    .references(() => budgetCycle.id),
  memberId: uuid("member_id")
    .notNull()
    .references(() => member.id),
  // Ordered array of proposal ids, most-preferred first — must be a
  // permutation of exactly the cycle's current proposal set (see
  // src/lib/budget/voting.ts's requireValidRanking).
  rankedProposalIds: jsonb("ranked_proposal_ids").notNull(),
  // Cents, like fixedCosts/lineItems' amounts — null means "no signal given," not zero.
  contributionSignal: integer("contribution_signal"),
  submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// The ledger (docs/plans/archive/budget-funds-plan.md Phase 3, D5)
// ---------------------------------------------------------------------------
//
// Plans stay plans until someone enters what really happened. The ledger is one
// table of entries scoped to an event or to the community's own budget; a
// scope's balance is the sum of its *confirmed* entries. No double-entry
// accounting, no currencies (amounts are integer cents, as everywhere in the
// module), no payment integration: the app records what people say happened.
// `contribution`, `allocation` and `settlement` are in the enum for the later
// steps of the plan (member contributions, transfers between scopes, closing an
// event's books); nothing writes them yet.

export const budgetEntryKindEnum = pgEnum("budget_entry_kind", [
  "opening_balance",
  "expense",
  "income",
  "contribution",
  "allocation",
  "settlement",
  "adjustment",
  // Money paid back to a member who paid for something out of pocket (B12).
  // It moves cash and settles what they're owed in one, so it is left out of a
  // budget's balance, its spending and every plan total; a reversal of one is a
  // reimbursement too, so a plain "kind <> reimbursement" leaves out both.
  "reimbursement",
  // Money lent to an event to spread a big project over two years (B7): in from
  // a lender, and paid back to them later, often by the next event.
  "loan",
  "loan_repayment",
  // Settling up in a shared budget (§6): one party pays another. `amount` is
  // what was paid, always positive; it moves a scope's cash only when that
  // scope's own account (the event's, or the community's) is a side of it.
  "payment",
]);

// Whether whoever paid an expense has the receipt (B11). Upload comes later.
export const budgetEntryReceiptEnum = pgEnum("budget_entry_receipt", ["have", "missing"]);

export const budgetEntryStatusEnum = pgEnum("budget_entry_status", ["pending", "confirmed", "rejected"]);

export const budgetEntry = pgTable(
  "budget_entry",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    communityId: uuid("community_id")
      .notNull()
      .references(() => community.id),
    // The scope: an event, or null for the community's own budget.
    cycleId: uuid("cycle_id").references(() => cycle.id),
    kind: budgetEntryKindEnum("kind").notNull(),
    // Signed cents: positive is money into this scope, negative
    // is money out of it. An expense is stored negative.
    amount: integer("amount").notNull(),
    // Owner-recorded entries are born `confirmed`; a member's claim is born
    // `pending` and waits for the scope's real holder (D13). A rejected entry
    // keeps its row, so there is a trail.
    status: budgetEntryStatusEnum("status").notNull().default("pending"),
    // The member a contribution or expense concerns: whoever paid an expense
    // out of their own pocket, or whoever paid money in.
    memberId: uuid("member_id").references(() => member.id),
    submittedBy: uuid("submitted_by")
      .notNull()
      .references(() => member.id),
    confirmedBy: uuid("confirmed_by").references(() => member.id),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    // Why it was rejected, or what a reversal corrects.
    decisionNote: text("decision_note"),
    description: text("description").notNull(),
    occurredOn: date("occurred_on").notNull(),
    // Free text: a reference, a seller, an invoice number. No upload for now;
    // this is where an attachment id goes later.
    receiptNote: text("receipt_note"),
    // The approved proposal an expense spends against, so the page can show
    // planned against actual. A reversal carries the same one, so it nets out.
    proposalId: uuid("proposal_id").references(() => budgetProposal.id),
    // The line an expense (or income) is entered against, so each line shows
    // what was spent on it. A reversal carries the same one, so it nets out.
    // A line with entries against it can't be deleted.
    lineId: uuid("line_id").references(() => budgetLine.id),
    // Set by the owner on an expense a member paid out of pocket, so the list
    // can say who is still owed.
    // Set on a member's expenses once they're owed nothing more for this budget.
    reimbursedAt: timestamp("reimbursed_at", { withTimezone: true }),
    // An expense's receipt: have it, or missing. Null for anything else, and for
    // expenses entered before it was asked.
    receipt: budgetEntryReceiptEnum("receipt"),
    // The holder can flag a counted entry to look at again; it still counts.
    flaggedAt: timestamp("flagged_at", { withTimezone: true }),
    flaggedBy: uuid("flagged_by").references(() => member.id),
    flagNote: text("flag_note"),
    // "This line is done": applied to the line when the expense counts, which is
    // at once for the holder or the section's manager, else on confirmation.
    closesLine: boolean("closes_line").notNull().default(false),
    // "Count it towards my contribution instead of paying me back": when the
    // expense counts, a reimbursement and a contribution are written as a pair.
    asContribution: boolean("as_contribution").notNull().default(false),
    // Shared by a reimbursement and the contribution it was offset against, so
    // they are read, and reversed, together.
    offsetId: uuid("offset_id"),
    // Who lent the money, for a loan or its repayment: a member, or a name for
    // someone outside the community. Never `member_id`, which means "paid out of
    // their own pocket" and so would count as owed.
    lenderMemberId: uuid("lender_member_id").references(() => member.id),
    lenderName: text("lender_name"),
    // A payment's two sides (§6): who paid and who was paid. A member side
    // names the member in `memberId` (payer) or `counterpartyMemberId` (payee).
    payerParty: budgetPartyEnum("payer_party"),
    payeeParty: budgetPartyEnum("payee_party"),
    counterpartyMemberId: uuid("counterparty_member_id").references(() => member.id),
    // A payment in the community's own budget that settles up a shared event:
    // the fund paying someone who is still owed, or someone paying the fund.
    aboutCycleId: uuid("about_cycle_id").references(() => cycle.id),
    // Shared by the two halves of a transfer between scopes.
    transferId: uuid("transfer_id"),
    // Entries are never edited or deleted. A correction is an `adjustment`
    // pointing at the entry it undoes.
    reversesEntryId: uuid("reverses_entry_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The community's own budget has exactly one opening balance, entered once.
    uniqueIndex("budget_entry_one_opening_balance")
      .on(t.communityId)
      .where(sql`${t.kind} = 'opening_balance' and ${t.cycleId} is null and ${t.status} <> 'rejected'`),
    // An entry is reversed at most once.
    uniqueIndex("budget_entry_reversed_once")
      .on(t.reversesEntryId)
      .where(sql`${t.reversesEntryId} is not null`),
  ],
);

// The history of a pending entry's edits (B11): whoever entered it can change it
// until it is decided, and each change keeps what it was before.
export const budgetEntryEdit = pgTable(
  "budget_entry_edit",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entryId: uuid("entry_id")
      .notNull()
      .references(() => budgetEntry.id, { onDelete: "cascade" }),
    editedBy: uuid("edited_by")
      .notNull()
      .references(() => member.id),
    editedAt: timestamp("edited_at", { withTimezone: true }).notNull().defaultNow(),
    // The fields that changed, as they were.
    before: jsonb("before").$type<Record<string, unknown>>().notNull(),
  },
  (t) => [index("budget_entry_edit_entry_idx").on(t.entryId)],
);

// ---------------------------------------------------------------------------
// Shared mode (docs/plans/budget-overhaul-plan.md §6)
// ---------------------------------------------------------------------------

// Who shares a shared budget's costs beyond those marked coming, or who is
// left out though coming: the holder's corrections to the list. `included`
// false leaves a coming member out.
export const budgetSharer = pgTable(
  "budget_sharer",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    communityId: uuid("community_id")
      .notNull()
      .references(() => community.id),
    budgetCycleId: uuid("budget_cycle_id")
      .notNull()
      .references(() => budgetCycle.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => member.id),
    included: boolean("included").notNull(),
    setBy: uuid("set_by")
      .notNull()
      .references(() => member.id),
    setAt: timestamp("set_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("budget_sharer_once").on(t.budgetCycleId, t.memberId)],
);

// "I didn't have this" (B18): a member left out of one line's costs, or of one
// expense entered against no line. Exactly one of `lineId` and `entryId`.
export const budgetOptOut = pgTable(
  "budget_opt_out",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    communityId: uuid("community_id")
      .notNull()
      .references(() => community.id),
    budgetCycleId: uuid("budget_cycle_id")
      .notNull()
      .references(() => budgetCycle.id, { onDelete: "cascade" }),
    lineId: uuid("line_id").references(() => budgetLine.id, { onDelete: "cascade" }),
    entryId: uuid("entry_id").references(() => budgetEntry.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => member.id),
    setBy: uuid("set_by")
      .notNull()
      .references(() => member.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("budget_opt_out_line_once").on(t.lineId, t.memberId).where(sql`${t.lineId} is not null`),
    uniqueIndex("budget_opt_out_entry_once").on(t.entryId, t.memberId).where(sql`${t.entryId} is not null`),
    index("budget_opt_out_budget_idx").on(t.budgetCycleId),
  ],
);
