import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { budgetCycle, budgetEntry, budgetSection, cycle, member, taskAssignment } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { requireModuleEnabled } from "../modules";
import { getCommunity } from "../settings";
import { getBudgetCycle } from "./cycles";
import { owedFrom } from "./ledger";
import { holdsBudgetGrant } from "./owner";
import { getBudgetSections } from "./sections";
import { membersOf } from "../members/current";

type Member = typeof memberTable.$inferSelect;
type EntryRow = typeof budgetEntry.$inferSelect;

// The to-do strip at the top of an event's budget (plan §5): what the holder
// has to act on, and what each section's manager should look at in their own
// sections. Everyone else gets nothing. Money uses the real holder
// (holdsBudgetGrant), never isBudgetOwner, as everywhere in the ledger.

export interface HolderTodo {
  expensesToConfirm: number;
  contributionsToConfirm: number;
  flagged: number;
  missingReceipts: number;
  owed: { count: number; total: number };
  /** Sections no task holder manages, so only the holder keeps them. */
  sectionsWithoutManager: string[];
}

export interface ManagerTodo {
  sectionId: string;
  name: string;
  /** Cost lines with nothing estimated and nothing gifted. */
  noEstimate: string[];
  /** Lines not done that have spent more than their estimate. */
  over: { label: string; by: number }[];
}

export interface BudgetTodo {
  holder: HolderTodo | null;
  managed: ManagerTodo[];
  /** Every section the actor manages through its task, whether or not it needs anything. */
  managedSectionIds: string[];
}

export async function getBudgetTodo(actor: Member, budgetCycleId: string): Promise<BudgetTodo> {
  requireModuleEnabled(await getCommunity(actor), "budget");
  const budget = await getBudgetCycle(actor, budgetCycleId);
  if (budget.cycleId === null) return { holder: null, managed: [], managedSectionIds: [] };
  const plan = await getBudgetSections(actor, budgetCycleId);

  const holderTasks = await db
    .select({ taskId: taskAssignment.taskId, memberId: taskAssignment.memberId })
    .from(taskAssignment)
    .innerJoin(budgetSection, eq(budgetSection.taskId, taskAssignment.taskId))
    .where(and(eq(budgetSection.budgetCycleId, budgetCycleId), eq(taskAssignment.isShadow, false)));
  const heldTaskIds = new Set(holderTasks.map((t) => t.taskId));
  const mineTaskIds = new Set(holderTasks.filter((t) => t.memberId === actor.id).map((t) => t.taskId));

  const managedSectionIds = plan.sections.filter((s) => s.section.taskId && mineTaskIds.has(s.section.taskId)).map((s) => s.section.id);
  const managed: ManagerTodo[] = plan.sections
    .filter((s) => s.section.taskId && mineTaskIds.has(s.section.taskId))
    .map((s) => ({
      sectionId: s.section.id,
      name: s.section.name,
      noEstimate: s.lines
        .filter((l) => l.line.direction === "cost" && !l.line.gifted && !l.line.doneAt && l.estimate === 0)
        .map((l) => l.line.label),
      over: s.lines.filter((l) => !l.line.doneAt && l.actual > l.estimate).map((l) => ({ label: l.line.label, by: l.actual - l.estimate })),
    }))
    .filter((t) => t.noEstimate.length > 0 || t.over.length > 0);

  if (!(await holdsBudgetGrant(actor, { cycleId: budget.cycleId }))) return { holder: null, managed, managedSectionIds };

  const rows = await db
    .select()
    .from(budgetEntry)
    .where(and(eq(budgetEntry.communityId, actor.communityId), eq(budgetEntry.cycleId, budget.cycleId)));
  const reversed = new Set(rows.filter((r) => r.reversesEntryId).map((r) => r.reversesEntryId!));
  const counted = (r: EntryRow) => r.status === "confirmed" && !r.reversesEntryId && !reversed.has(r.id);
  // A shared budget owes nobody: people settle up with each other (§6).
  const owed = budget.mode === "shared" ? [] : [...owedFrom(rows).values()].filter((o) => o.owed > 0);

  return {
    managed,
    managedSectionIds,
    holder: {
      expensesToConfirm: rows.filter((r) => r.status === "pending" && r.kind === "expense").length,
      contributionsToConfirm: rows.filter((r) => r.status === "pending" && r.kind === "contribution").length,
      flagged: rows.filter((r) => r.flaggedAt && counted(r)).length,
      missingReceipts: rows.filter((r) => r.kind === "expense" && r.receipt === "missing" && counted(r)).length,
      owed: { count: owed.length, total: owed.reduce((sum, o) => sum + o.owed, 0) },
      sectionsWithoutManager: plan.sections
        .filter((s) => !s.section.taskId || !heldTaskIds.has(s.section.taskId))
        .map((s) => s.section.name),
    },
  };
}

export interface MyOwedGroup {
  /** The event, or null for the community's own budget. */
  scopeCycleId: string | null;
  title: string;
  fronted: number;
  paidBack: number;
  owed: number;
  waiting: number;
  /** The expenses they paid for and what has been paid back, oldest first. */
  entries: EntryRow[];
}

/**
 * What the actor is owed, across every budget (B12, "My money"). Their own
 * rows by construction: expenses they paid for and what was paid back to them.
 */
export async function listMyOwed(actor: Member): Promise<MyOwedGroup[]> {
  requireModuleEnabled(await getCommunity(actor), "budget");
  const mine = await db
    .select()
    .from(budgetEntry)
    .where(and(eq(budgetEntry.communityId, actor.communityId), eq(budgetEntry.memberId, actor.id)))
    .orderBy(budgetEntry.occurredOn, budgetEntry.createdAt);
  // Reversals of my expenses carry my member id too, so effective kinds resolve.
  // A shared budget owes nobody back: its page shows who owes whom (§6).
  const sharedEvents = new Set(
    (
      await db
        .select({ cycleId: budgetCycle.cycleId })
        .from(budgetCycle)
        .where(and(eq(budgetCycle.communityId, actor.communityId), eq(budgetCycle.mode, "shared")))
    ).map((r) => r.cycleId),
  );
  const byScope = new Map<string | null, EntryRow[]>();
  for (const r of mine) {
    if (r.cycleId !== null && sharedEvents.has(r.cycleId)) continue;
    byScope.set(r.cycleId, [...(byScope.get(r.cycleId) ?? []), r]);
  }

  const cycleIds = [...byScope.keys()].filter((id): id is string => id !== null);
  const names = cycleIds.length === 0 ? [] : await db.select({ id: cycle.id, name: cycle.name }).from(cycle).where(inArray(cycle.id, cycleIds));
  const nameOf = new Map(names.map((n) => [n.id, n.name] as const));

  const groups: MyOwedGroup[] = [];
  for (const [scopeCycleId, rows] of byScope) {
    const o = owedFrom(rows).get(actor.id);
    if (!o || (o.fronted === 0 && o.waiting === 0 && o.paidBack === 0)) continue;
    const byId = new Map(rows.map((r) => [r.id, r] as const));
    const expenseLike = (r: EntryRow) =>
      r.kind === "expense" || r.kind === "reimbursement" || (r.reversesEntryId !== null && byId.get(r.reversesEntryId)?.kind === "expense");
    groups.push({
      scopeCycleId,
      title: scopeCycleId === null ? "Community budget" : (nameOf.get(scopeCycleId) ?? "An event"),
      fronted: o.fronted,
      paidBack: o.paidBack,
      owed: o.owed,
      waiting: o.waiting,
      entries: rows.filter(expenseLike),
    });
  }
  return groups.sort((a, b) => (a.scopeCycleId === null ? 1 : 0) - (b.scopeCycleId === null ? 1 : 0));
}

// For the holder's "Paid by" choice: everyone in the community, by name.
export async function listCommunityMemberNames(actor: Member) {
  return db.select({ id: member.id, name: member.name }).from(member).where(membersOf(actor.communityId)).orderBy(member.name);
}
