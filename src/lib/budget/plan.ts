import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { budgetCycle, budgetPledge, member } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { AppError, ConflictError } from "../errors";
import { requireModuleEnabled } from "../modules";
import { getCommunity } from "../settings";
import { getBudgetCycle } from "./cycles";
import type { Tiers } from "./estimates";
import { holdsBudgetGrant, requireBudgetOwner } from "./owner";
import { getBudgetSections } from "./sections";
import { requireEventTakingPart } from "./proposals";

type Member = typeof memberTable.$inferSelect;

// An event's plan is its sections' lines plus whatever has been approved
// (docs/plans/budget-overhaul-plan.md B1, B8). What the event will cost is what
// the lines say it will, and the ask per person follows from that total, as
// three tiers: the base, with the approved proposals, with everything proposed.

export interface EventPlan {
  /** What the sections need (with contingency, less income), plus unplanned spending. */
  baseTotal: number;
  /** The sum of everything approved so far, each at the amount it was approved for. */
  approvedTotal: number;
  /** baseTotal + approvedTotal. */
  planTotal: number;
  /** Members declared "coming", or null when the budget isn't tied to an event. */
  attendeeCount: number | null;
  /** Who the plan is spread over: the holder's figure, else those coming, else every member. */
  contributorCount: number;
  /** The "with approved proposals" tier: planTotal per person, rounded up to a whole unit; null with nobody to spread it over. */
  perMember: number | null;
  /** Open proposals still waiting on a decision, and what they would add if approved in full. */
  pendingCount: number;
  pendingTotal: number;
  tiers: Tiers | null;
}

export async function getEventPlan(actor: Member, budgetCycleId: string): Promise<EventPlan> {
  const budget = await getBudgetCycle(actor, budgetCycleId);
  if (budget.cycleId === null) {
    throw new AppError("A plan belongs to an event's budget");
  }
  const sections = await getBudgetSections(actor, budgetCycleId);
  return {
    baseTotal: sections.baseTotal,
    approvedTotal: sections.approvedTotal,
    planTotal: sections.baseTotal + sections.approvedTotal,
    attendeeCount: sections.people.coming,
    contributorCount: sections.people.counted,
    perMember: sections.tiers?.withApproved ?? null,
    pendingCount: sections.waitingCount,
    pendingTotal: sections.waitingTotal,
    tiers: sections.tiers,
  };
}

// ---------------------------------------------------------------------------
// The published ask (B9)
// ---------------------------------------------------------------------------

export const publishAskInput = z.object({
  // In cents per person; null takes the ask back.
  amount: z.number().int("The ask is in whole cents").nonnegative("The ask is an amount, zero or more").nullable(),
});
export type PublishAskInput = z.infer<typeof publishAskInput>;

/**
 * The holder states the average contribution needed. It records the tiers and
 * the people counted at that moment, so the page can say how far things have
 * moved since; it never locks anything.
 */
export async function publishBudgetAsk(actor: Member, budgetCycleId: string, input: PublishAskInput) {
  const { amount } = publishAskInput.parse(input);
  const budget = await getBudgetCycle(actor, budgetCycleId);
  if (budget.cycleId === null) throw new AppError("Only an event's budget has an ask");
  if (budget.mode === "shared" && input.amount !== null) {
    throw new ConflictError("This budget is shared: there is no ask, what is spent is split among the people sharing it");
  }
  await requireBudgetOwner(actor, budget);
  if (budget.status !== "proposals_open") {
    throw new ConflictError("This budget is finished — it can't be changed any more");
  }
  const plan = amount === null ? null : await getEventPlan(actor, budgetCycleId);
  const [row] = await db
    .update(budgetCycle)
    .set({
      contributionPerMember: amount,
      publishedTiers: plan?.tiers ?? null,
      publishedPeople: plan?.contributorCount ?? null,
      publishedAt: amount === null ? null : new Date(),
      publishedBy: amount === null ? null : actor.id,
    })
    .where(eq(budgetCycle.id, budgetCycleId))
    .returning();
  return row;
}

export interface PublishedAsk {
  amount: number;
  /** The tiers when it was published; null for an ask set before tiers existed. */
  tiers: Tiers | null;
  people: number | null;
  publishedAt: Date | null;
  publishedBy: string | null;
}

export function publishedAskOf(budget: typeof budgetCycle.$inferSelect, publishedByName: string | null): PublishedAsk | null {
  if (budget.contributionPerMember === null) return null;
  return {
    amount: budget.contributionPerMember,
    tiers: (budget.publishedTiers as Tiers | null) ?? null,
    people: budget.publishedPeople,
    publishedAt: budget.publishedAt,
    publishedBy: publishedByName,
  };
}

// ---------------------------------------------------------------------------
// Pledges
// ---------------------------------------------------------------------------

export const setBudgetPledgeInput = z.object({
  // In cents. Null withdraws the pledge; 0 is a real answer ("I can't this time").
  amount: z.number().int().nonnegative().nullable(),
});
export type SetBudgetPledgeInput = z.infer<typeof setBudgetPledgeInput>;

// "How much would you contribute?", one replaceable figure per member per
// event (D16). It informs the plan as a whole and is not part of any proposal.
export async function setBudgetPledge(actor: Member, budgetCycleId: string, input: SetBudgetPledgeInput) {
  requireModuleEnabled(await getCommunity(actor), "budget");
  // Re-checked here, not just in the schema, so a direct lib caller is held to
  // it too — the same defense-in-depth the rest of this module applies.
  if (input.amount !== null && (!Number.isInteger(input.amount) || input.amount < 0)) {
    throw new AppError("A pledge is an amount, zero or more");
  }
  const budget = await getBudgetCycle(actor, budgetCycleId);
  if (budget.cycleId === null) {
    throw new AppError("Pledges belong to an event's budget");
  }
  await requireEventTakingPart(actor, budget);

  if (input.amount === null) {
    await db
      .delete(budgetPledge)
      .where(and(eq(budgetPledge.budgetCycleId, budgetCycleId), eq(budgetPledge.memberId, actor.id)));
    return null;
  }

  const [row] = await db
    .insert(budgetPledge)
    .values({ budgetCycleId, memberId: actor.id, amount: input.amount })
    .onConflictDoUpdate({
      target: [budgetPledge.budgetCycleId, budgetPledge.memberId],
      set: { amount: input.amount, updatedAt: new Date() },
    })
    .returning();
  return row;
}

export interface BudgetPledges {
  /** What everyone has pledged. Open to every member. */
  total: number;
  /** How many members have pledged anything, including a pledge of 0. */
  count: number;
  /** The viewer's own pledge, or null. */
  mine: number | null;
  /** Who pledged what. Only a real holder of the budget grant gets this; everyone else null. */
  entries: { memberId: string; name: string; amount: number }[] | null;
}

// The total is open to every member and each amount is private to the member
// and the owner (D8). The rule lives here, so a page cannot show an amount by
// forgetting a check. Individual amounts are a real holder's, never the open
// module's "everyone is an owner" (D13): being able to propose is open, seeing
// what a neighbour offered to give is not.
export async function getBudgetPledges(actor: Member, budgetCycleId: string): Promise<BudgetPledges> {
  const budget = await getBudgetCycle(actor, budgetCycleId);
  const rows = await db
    .select({ memberId: budgetPledge.memberId, name: member.name, amount: budgetPledge.amount })
    .from(budgetPledge)
    .innerJoin(member, eq(member.id, budgetPledge.memberId))
    .where(eq(budgetPledge.budgetCycleId, budgetCycleId))
    .orderBy(asc(member.name));

  const holder = await holdsBudgetGrant(actor, budget);
  return {
    total: rows.reduce((sum, r) => sum + r.amount, 0),
    count: rows.length,
    mine: rows.find((r) => r.memberId === actor.id)?.amount ?? null,
    entries: holder ? rows : null,
  };
}
