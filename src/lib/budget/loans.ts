import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { db } from "@/db";
import { budgetCycle, budgetEntry, budgetLine, budgetSection, cycle, member } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { holdsBudgetGrant } from "./owner";

type Member = typeof memberTable.$inferSelect;
type EntryRow = typeof budgetEntry.$inferSelect;

// Loans (docs/plans/budget-overhaul-plan.md B7). A big project can be part
// funded by a loan, so its cost is spread over two years: the loan comes in to
// the event that runs the project, and a later event pays it back. A loan is the
// community's debt, not one event's: what is still owed to each lender is
// worked out across every budget, and once the event that borrowed has settled
// (its money, borrowed cash included, returned to the community's budget), the
// next event's budget opens with a "Loan payoff" line for what is still owed,
// so last year's loans are paid before new ones are taken.

export interface Lender {
  lenderMemberId: string | null;
  lenderName: string | null;
}

export interface LoanBalance extends Lender {
  /** The member's name, or the name written for someone outside the community. */
  name: string;
  lent: number;
  repaid: number;
  outstanding: number;
  /** Of what is outstanding, lent to events whose books are still open. */
  withOpenEvents: number;
}

export function sameLender(a: Lender, b: Lender) {
  if (a.lenderMemberId || b.lenderMemberId) return a.lenderMemberId === b.lenderMemberId;
  return (a.lenderName ?? "").trim().toLowerCase() === (b.lenderName ?? "").trim().toLowerCase();
}

const lenderKey = (e: Lender) => (e.lenderMemberId ? `m:${e.lenderMemberId}` : `n:${(e.lenderName ?? "").trim().toLowerCase()}`);

/** Every lender the community has borrowed from, with what is still owed. Not filtered for who may see it. */
export async function loansFrom(communityId: string): Promise<LoanBalance[]> {
  const entries = await db
    .select()
    .from(budgetEntry)
    .where(and(eq(budgetEntry.communityId, communityId), eq(budgetEntry.status, "confirmed"), isNotNull(budgetEntry.cycleId)));
  // An event can have older, finished budget rows besides its current one; it
  // has settled when any of them has.
  const settled = new Set(
    (
      await db
        .select({ cycleId: budgetCycle.cycleId })
        .from(budgetCycle)
        .where(and(eq(budgetCycle.communityId, communityId), isNotNull(budgetCycle.settledAt)))
    ).map((r) => r.cycleId),
  );
  const rows = entries.map((entry) => ({ entry, settledAt: settled.has(entry.cycleId) }));
  const byId = new Map(rows.map((r) => [r.entry.id, r.entry] as const));
  const kindOf = (e: EntryRow) => (e.reversesEntryId ? (byId.get(e.reversesEntryId)?.kind ?? e.kind) : e.kind);

  const balances = new Map<string, LoanBalance>();
  for (const { entry, settledAt } of rows) {
    const kind = kindOf(entry);
    if (kind !== "loan" && kind !== "loan_repayment") continue;
    const key = lenderKey(entry);
    const b = balances.get(key) ?? {
      lenderMemberId: entry.lenderMemberId,
      lenderName: entry.lenderName,
      name: entry.lenderName ?? "",
      lent: 0,
      repaid: 0,
      outstanding: 0,
      withOpenEvents: 0,
    };
    if (kind === "loan") {
      b.lent += entry.amount;
      if (!settledAt) b.withOpenEvents += entry.amount;
    } else {
      b.repaid -= entry.amount;
    }
    balances.set(key, b);
  }
  const memberIds = [...balances.values()].map((b) => b.lenderMemberId).filter((id): id is string => Boolean(id));
  const names =
    memberIds.length === 0
      ? new Map<string, string>()
      : new Map(
          (await db.select({ id: member.id, name: member.name }).from(member).where(inArray(member.id, memberIds))).map(
            (m) => [m.id, m.name] as const,
          ),
        );
  return [...balances.values()]
    .map((b) => ({
      ...b,
      name: b.lenderMemberId ? (names.get(b.lenderMemberId) ?? "—") : b.name,
      outstanding: b.lent - b.repaid,
      withOpenEvents: Math.min(b.withOpenEvents, b.lent - b.repaid),
    }))
    .filter((b) => b.lent !== 0 || b.repaid !== 0)
    .sort((a, b) => b.outstanding - a.outstanding || a.name.localeCompare(b.name));
}

export interface CommunityLoans {
  /** What the community still owes, in total. Open to every member. */
  outstanding: number;
  /** Of that, what events that have settled borrowed: the next event's to pay off. */
  carried: number;
  /** Per lender, for a budget holder and, their own only, for a lender. Empty otherwise. */
  lenders: LoanBalance[];
}

/**
 * What the community owes its lenders. The totals are open to everyone; who lent
 * what is seen by the holder of the community's budget, the holder of the event
 * asked about, and each lender for their own loans.
 */
export async function getCommunityLoans(actor: Member, eventCycleId: string | null = null): Promise<CommunityLoans> {
  const all = await loansFrom(actor.communityId);
  const outstanding = all.reduce((sum, l) => sum + Math.max(0, l.outstanding), 0);
  const carried = all.reduce((sum, l) => sum + Math.max(0, l.outstanding - l.withOpenEvents), 0);
  const holder =
    (await holdsBudgetGrant(actor, { cycleId: null })) ||
    (eventCycleId !== null && (await holdsBudgetGrant(actor, { cycleId: eventCycleId })));
  return {
    outstanding,
    carried,
    lenders: holder ? all : all.filter((l) => l.lenderMemberId === actor.id),
  };
}

/** The part of a project's amount a loan covers, to the cent. */
export function loanPart(amount: number, loanBp: number) {
  return Math.round((amount * loanBp) / 10000);
}

/**
 * Gives a new event's budget a "Loan payoff" line for what earlier, settled
 * events borrowed and the community still owes (B7), in its General section.
 * Not when another open event already carries one still to be paid, so two
 * events made after a settle don't both ask for the same money, and never in
 * a shared budget.
 */
export async function addLoanPayoffLine(communityId: string, budgetCycleId: string) {
  // A shared budget (§6) neither borrows nor pays loans back: its costs are
  // split among the people at it, and the community's loans aren't theirs.
  const [budget] = await db.select({ mode: budgetCycle.mode }).from(budgetCycle).where(eq(budgetCycle.id, budgetCycleId));
  if (budget?.mode === "shared") return null;
  const all = await loansFrom(communityId);
  const carried = all.reduce((sum, l) => sum + Math.max(0, l.outstanding - l.withOpenEvents), 0);
  if (carried <= 0) return null;

  const [elsewhere] = await db
    .select({ id: budgetLine.id })
    .from(budgetLine)
    .innerJoin(budgetCycle, eq(budgetCycle.id, budgetLine.budgetCycleId))
    .innerJoin(cycle, eq(cycle.id, budgetCycle.cycleId))
    .where(
      and(
        eq(budgetLine.communityId, communityId),
        eq(budgetLine.loanPayoff, true),
        isNull(budgetLine.doneAt),
        isNull(budgetCycle.settledAt),
        isNull(cycle.closedAt),
      ),
    )
    .limit(1);
  if (elsewhere) return null;

  const sections = await db
    .select()
    .from(budgetSection)
    .where(eq(budgetSection.budgetCycleId, budgetCycleId))
    .orderBy(asc(budgetSection.position));
  let section = sections.find((s) => s.name.trim().toLowerCase() === "general");
  if (!section) {
    [section] = await db
      .insert(budgetSection)
      .values({ communityId, budgetCycleId, name: "General", position: (sections.at(-1)?.position ?? -1) + 1 })
      .returning();
  }
  const [line] = await db
    .insert(budgetLine)
    .values({
      communityId,
      budgetCycleId,
      sectionId: section.id,
      label: "Loan payoff",
      note: "What earlier events borrowed and the community still owes",
      position: -1,
      direction: "cost",
      estimateKind: "amount",
      amount: carried,
      loanPayoff: true,
    })
    .returning();
  return line;
}
