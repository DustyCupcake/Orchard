import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { budgetProposal, cycle } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { AppError, ConflictError, ForbiddenError } from "../errors";
import { formatMoney } from "../money";
import { requireModuleEnabled } from "../modules";
import { getCommunity } from "../settings";
import { getContributionSummary } from "./contributions";
import { getBudgetCycle } from "./cycles";
import { getBudgetMoney } from "./ledger";
import { holdsBudgetGrant } from "./owner";
import { getEventPlan } from "./plan";
import { listBudgetProposalViews, requireEventTakingPart } from "./proposals";
import type { BudgetProposalView } from "./proposals";

type Member = typeof memberTable.$inferSelect;
type ProposalRow = typeof budgetProposal.$inferSelect;

// An event asks the community's own budget for money (docs/plans/budget-overhaul-
// plan.md B17): the event's holder asks for an amount, and the holder of the
// community's budget approves it (for that or less) or declines it. There is no
// backing any more (B6). The amount suggested is the shortfall — the plan less
// what members are asked for, the income and earlier allocations — but the
// holder can ask for any amount, with a note saying why.
//
// The request still carries a snapshot of the plan, so what is approved is what
// was shown. It sits among the community budget's proposals, labelled with its
// event; on approval it moves money at once, as a paired transfer.

export interface AllocationOutlook {
  /** What the event still needs from the community budget: the plan less what members are asked for, income recorded, and what has been allocated. */
  shortfall: number;
  /** Approved allocations so far. */
  allocated: number;
  /** The plan the shortfall is worked out from. */
  planTotal: number;
  /** ask × the people it is spread across; null until an ask is set. */
  askedInTotal: number | null;
  /** Income recorded so far. */
  income: number;
  /** Whether the viewer can make a request right now, and if not, why. */
  canRequest: boolean;
  reason: string | null;
  /** The request waiting for backing and a decision, if there is one. */
  open: BudgetProposalView | null;
  /** The most recent one that was decided, so the owner can see what became of it. */
  latest: { status: ProposalRow["status"]; requested: number; approved: number | null; note: string | null } | null;
}

async function allocationsFor(eventCycleId: string) {
  return db
    .select()
    .from(budgetProposal)
    .where(and(eq(budgetProposal.kind, "event_allocation"), eq(budgetProposal.eventCycleId, eventCycleId)))
    .orderBy(desc(budgetProposal.submittedAt));
}

// What the event still needs from the community's budget. Everything it reads is
// open to every member (the plan, the ask, income, what has been allocated), so
// the figure itself is not private; making the request is the holder's.
async function shortfallFor(actor: Member, budgetCycleId: string) {
  const budget = await getBudgetCycle(actor, budgetCycleId);
  const plan = await getEventPlan(actor, budgetCycleId);
  const summary = await getContributionSummary(actor, budgetCycleId);
  const money = await getBudgetMoney(actor, budgetCycleId);
  const allocated = (await allocationsFor(budget.cycleId!))
    .filter((p) => p.status === "approved")
    .reduce((sum, p) => sum + (p.approvedAmount ?? 0), 0);
  const askedInTotal = summary.askedInTotal;
  // The plan counts income already (its income lines, and income recorded
  // against no line), so only the ask and earlier allocations come off it.
  const shortfall = askedInTotal === null ? 0 : Math.max(0, plan.planTotal - askedInTotal - allocated);
  return { budget, plan, summary, money, allocated, askedInTotal, shortfall };
}

export async function getAllocationOutlook(actor: Member, budgetCycleId: string): Promise<AllocationOutlook> {
  requireModuleEnabled(await getCommunity(actor), "budget");
  const { budget, plan, money, allocated, askedInTotal, shortfall } = await shortfallFor(actor, budgetCycleId);
  if (budget.cycleId === null) {
    throw new AppError("Only an event's budget asks the community's budget for funding");
  }

  const holder = await holdsBudgetGrant(actor, { cycleId: budget.cycleId });
  const rows = await allocationsFor(budget.cycleId);
  const openRow = rows.find((r) => r.status === "open") ?? null;
  const open = openRow ? ((await listBudgetProposalViews(actor, null)).find((v) => v.proposal.id === openRow.id) ?? null) : null;
  const decided = rows.find((r) => r.status === "approved" || r.status === "declined") ?? null;

  let reason: string | null = null;
  if (!holder) reason = "Only a holder of the event budget can ask the community's budget for funding.";
  else if (budget.status !== "proposals_open") reason = "This budget is finished.";
  else if (open) reason = "A request is already waiting for a holder of the community budget.";

  return {
    shortfall,
    allocated,
    planTotal: plan.planTotal,
    askedInTotal,
    income: money.income,
    canRequest: reason === null,
    reason,
    open,
    latest: decided
      ? { status: decided.status, requested: decided.totalAmount, approved: decided.approvedAmount, note: decided.decisionNote }
      : null,
  };
}

// What a request says about itself, for the community budget's holder: the
// requester's reason first, then the plan it was made against.
function allocationDescription(d: {
  note: string | null;
  planTotal: number;
  ask: number | null;
  expectedContributors: number | null;
  askedInTotal: number | null;
  allocated: number;
  shortfall: number;
  amount: number;
}) {
  const reason = d.note ? `${d.note}${/[.!?]$/.test(d.note) ? "" : "."} ` : "";
  const allocated = d.allocated > 0 ? `, and ${formatMoney(d.allocated)} has already been allocated` : "";
  if (d.ask === null) {
    return `${reason}The plan comes to ${formatMoney(d.planTotal)}, after its income${allocated}; no ask is published yet. This asks for ${formatMoney(d.amount)}.`;
  }
  const people = `${d.expectedContributors ?? 0} ${d.expectedContributors === 1 ? "person" : "people"}`;
  return (
    `${reason}The plan comes to ${formatMoney(d.planTotal)}, after its income. Members are asked for about ${formatMoney(d.ask)} each over ${people} ` +
    `(${formatMoney(d.askedInTotal ?? 0)})${allocated}. That leaves ${formatMoney(d.shortfall)}; this asks for ${formatMoney(d.amount)}.`
  );
}

export const allocationRequestInput = z.object({
  // Cents. Defaults to the shortfall.
  amount: z.number().int().positive("Ask for an amount above zero").optional(),
  note: z.string().trim().max(500).nullable().optional(),
});

// The event's owner asks the community's budget for an amount (B17), the
// shortfall unless they say otherwise. One request waits at a time.
export async function requestEventAllocation(
  actor: Member,
  budgetCycleId: string,
  input: z.input<typeof allocationRequestInput> = {},
) {
  const parsedInput = allocationRequestInput.parse(input);
  const outlook = await getAllocationOutlook(actor, budgetCycleId);
  const budget = await getBudgetCycle(actor, budgetCycleId);
  if (!(await holdsBudgetGrant(actor, { cycleId: budget.cycleId }))) {
    throw new ForbiddenError("Only a holder of the event budget can ask the community's budget for funding");
  }
  await requireEventTakingPart(actor, budget);
  if (!outlook.canRequest) {
    throw new ConflictError(outlook.reason ?? "A request can't be made right now");
  }

  const { plan, summary, money, allocated, shortfall } = await shortfallFor(actor, budgetCycleId);
  const amount = parsedInput.amount ?? shortfall;
  if (amount <= 0) {
    throw new AppError("Nothing is short by the plan: say how much to ask for");
  }
  const [eventRow] = await db.select({ name: cycle.name }).from(cycle).where(eq(cycle.id, budget.cycleId!));
  const eventName = eventRow?.name ?? "the event";

  const approved = await db
    .select({ id: budgetProposal.id, title: budgetProposal.title, approvedAmount: budgetProposal.approvedAmount })
    .from(budgetProposal)
    .where(and(eq(budgetProposal.cycleId, budget.cycleId!), eq(budgetProposal.status, "approved")));

  const [created] = await db
    .insert(budgetProposal)
    .values({
      communityId: actor.communityId,
      cycleId: null,
      budgetCycleId: null,
      kind: "event_allocation",
      eventCycleId: budget.cycleId,
      submittedBy: actor.id,
      title: `Funding for ${eventName}`,
      description: allocationDescription({
        note: parsedInput.note ?? null,
        planTotal: plan.planTotal,
        ask: summary.ask,
        expectedContributors: summary.expectedContributors,
        askedInTotal: summary.askedInTotal,
        allocated,
        shortfall,
        amount,
      }),
      lineItems: [{ label: `Funding for ${eventName}`, amount }],
      totalAmount: amount,
      planSnapshot: {
        baseTotal: plan.baseTotal,
        approved: approved.map((p) => ({ proposalId: p.id, title: p.title, approvedAmount: p.approvedAmount })),
        planTotal: plan.planTotal,
        askPerMember: summary.ask,
        expectedContributors: summary.expectedContributors,
        askedInTotal: summary.askedInTotal,
        incomeRecorded: money.income,
        allocatedSoFar: allocated,
        shortfall,
        takenAt: new Date().toISOString(),
      },
      requestedContributionPerMember: summary.ask,
      expectedContributors: summary.expectedContributors,
    })
    .returning();
  return created;
}
