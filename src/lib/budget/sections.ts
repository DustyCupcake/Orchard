import { and, asc, eq, inArray, isNull, max, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  branch,
  budgetCycle,
  budgetEntry,
  budgetLine,
  budgetProposal,
  budgetSection,
  member,
  task,
  taskAssignment,
} from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { AppError, ConflictError, ForbiddenError, NotFoundError } from "../errors";
import { requireModuleEnabled } from "../modules";
import { getCycleParticipationSummary } from "../participation";
import { getCommunity } from "../settings";
import { getBudgetCycle } from "./cycles";
import { lineCountsAs, lineEstimate, sectionFigures, tiersFor } from "./estimates";
import type { LineFigures, SectionFigures, Tiers } from "./estimates";
import { isBudgetOwner } from "./owner";
import { membersOf } from "../members/current";

type Member = typeof memberTable.$inferSelect;
type BudgetCycleRow = typeof budgetCycle.$inferSelect;
type SectionRow = typeof budgetSection.$inferSelect;
type LineRow = typeof budgetLine.$inferSelect;
type EntryRow = typeof budgetEntry.$inferSelect;

// An event's budget as sections of lines (docs/plans/budget-overhaul-plan.md
// B1-B5, B8). The arithmetic is in ./estimates; this file reads and writes the
// rows, and holds the one rule for who may change a section (B2).

// ---------------------------------------------------------------------------
// Who manages a section
// ---------------------------------------------------------------------------

/**
 * The budget's holder manages every section; whoever holds a section's linked
 * task manages that one. Kept in one place on purpose: the wider question of
 * how permissions are granted is a separate piece of work (Q4), and it should
 * have exactly one function to change.
 */
export async function canManageSection(
  actor: Member,
  budget: Pick<BudgetCycleRow, "cycleId">,
  section: Pick<SectionRow, "taskId">,
): Promise<boolean> {
  if (await isBudgetOwner(actor, budget)) return true;
  if (!section.taskId) return false;
  const [row] = await db
    .select({ taskId: taskAssignment.taskId })
    .from(taskAssignment)
    .where(
      and(
        eq(taskAssignment.taskId, section.taskId),
        eq(taskAssignment.memberId, actor.id),
        eq(taskAssignment.isShadow, false),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** The lines of an event's sections the actor manages through their tasks (not as holder). */
export async function managedLineIds(actor: Member, cycleId: string): Promise<Set<string>> {
  const rows = await db
    .select({ id: budgetLine.id })
    .from(budgetLine)
    .innerJoin(budgetSection, eq(budgetSection.id, budgetLine.sectionId))
    .innerJoin(budgetCycle, eq(budgetCycle.id, budgetSection.budgetCycleId))
    .innerJoin(taskAssignment, eq(taskAssignment.taskId, budgetSection.taskId))
    .where(
      and(
        eq(budgetCycle.cycleId, cycleId),
        eq(budgetLine.communityId, actor.communityId),
        eq(taskAssignment.memberId, actor.id),
        eq(taskAssignment.isShadow, false),
      ),
    );
  return new Set(rows.map((r) => r.id));
}

/**
 * Whether the actor manages the section a line is in through its task — the
 * task-holder half of canManageSection, without the holder. Money uses this, not
 * canManageSection: an open Budget module makes everyone an "owner" for
 * proposals, and that must never make everyone's expenses count at once.
 */
export async function managesLineSection(actor: Member, lineId: string): Promise<boolean> {
  const [row] = await db
    .select({ taskId: taskAssignment.taskId })
    .from(budgetLine)
    .innerJoin(budgetSection, eq(budgetSection.id, budgetLine.sectionId))
    .innerJoin(taskAssignment, eq(taskAssignment.taskId, budgetSection.taskId))
    .where(
      and(
        eq(budgetLine.id, lineId),
        eq(budgetLine.communityId, actor.communityId),
        eq(taskAssignment.memberId, actor.id),
        eq(taskAssignment.isShadow, false),
      ),
    )
    .limit(1);
  return Boolean(row);
}

async function requireSectionManager(actor: Member, budget: BudgetCycleRow, section: SectionRow) {
  if (!(await canManageSection(actor, budget, section))) {
    throw new ForbiddenError("Only the budget holder or this section's manager can change it");
  }
}

async function requireHolder(actor: Member, budget: BudgetCycleRow) {
  if (!(await isBudgetOwner(actor, budget))) {
    throw new ForbiddenError("Only the budget holder can do this");
  }
}

function requireOpen(budget: BudgetCycleRow) {
  if (budget.status !== "proposals_open") {
    throw new ConflictError("This budget is finished — it can't be changed any more");
  }
}

async function requireEventBudget(actor: Member, budgetCycleId: string) {
  requireModuleEnabled(await getCommunity(actor), "budget");
  const budget = await getBudgetCycle(actor, budgetCycleId);
  if (budget.cycleId === null) {
    throw new AppError("Sections belong to an event's budget");
  }
  return budget;
}

async function getSectionRow(actor: Member, sectionId: string) {
  const [row] = await db
    .select()
    .from(budgetSection)
    .where(and(eq(budgetSection.id, sectionId), eq(budgetSection.communityId, actor.communityId)));
  if (!row) throw new NotFoundError("Section not found");
  return row;
}

async function getLineRow(actor: Member, lineId: string) {
  const [row] = await db
    .select()
    .from(budgetLine)
    .where(and(eq(budgetLine.id, lineId), eq(budgetLine.communityId, actor.communityId)));
  if (!row) throw new NotFoundError("Line not found");
  return row;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export interface PeopleCounted {
  /** Who the plan is spread over, and who each per-person line is multiplied by. */
  counted: number;
  /** override: the holder set it; coming: members marked coming; members: nobody is coming yet, so every member. */
  source: "override" | "coming" | "members";
  coming: number;
  members: number;
  override: number | null;
}

export async function getPeopleCounted(actor: Member, budget: BudgetCycleRow): Promise<PeopleCounted> {
  const coming = budget.cycleId ? (await getCycleParticipationSummary(actor, budget.cycleId)).comingCount : 0;
  const [{ count: members }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(member)
    .where(membersOf(actor.communityId));
  const override = budget.peopleOverride;
  if (override !== null && override > 0) return { counted: override, source: "override", coming, members, override };
  if (coming > 0) return { counted: coming, source: "coming", coming, members, override: null };
  return { counted: members, source: "members", coming, members, override: null };
}

export interface LineView {
  line: LineRow;
  estimate: number;
  /** Spent on a cost line, received on an income line: confirmed entries, net of reversals. */
  actual: number;
  countsAs: number;
  /** Confirmed entries against it, not counting reversals. */
  entryCount: number;
  /** Entries against it still waiting to be confirmed. */
  pendingCount: number;
}

export interface SectionView {
  section: SectionRow;
  branchName: string | null;
  taskTitle: string | null;
  /** Who manages it through the linked task. Empty: the budget holder does. */
  managers: string[];
  figures: SectionFigures;
  lines: LineView[];
  canManage: boolean;
}

export interface BudgetSections {
  people: PeopleCounted;
  sections: SectionView[];
  /** Confirmed spending entered against no line and no proposal: still money the event needed. */
  unplannedSpent: number;
  /** Confirmed income entered against no line. */
  unplannedIncome: number;
  /** Σ sections' planned + unplanned spending − unplanned income. */
  baseTotal: number;
  /** Projects approved (or approved and since closed), at what they were approved for, less their loan share. */
  approvedTotal: number;
  /** What the approved projects' loan shares borrow (B7): planned loan income, outside the tiers. */
  approvedBorrowed: number;
  /** What the waiting projects' loan shares would borrow. */
  waitingBorrowed: number;
  approvedCount: number;
  /** Projects still waiting, at what they ask for, less their loan share. */
  waitingTotal: number;
  waitingCount: number;
  tiers: Tiers | null;
  /** Whether the viewer holds the budget, and so may add sections and publish the ask. */
  isHolder: boolean;
}

function effectiveKind(row: EntryRow, byId: Map<string, EntryRow>) {
  return row.reversesEntryId ? (byId.get(row.reversesEntryId)?.kind ?? row.kind) : row.kind;
}

function figuresOf(line: LineRow): LineFigures {
  return {
    direction: line.direction,
    estimateKind: line.estimateKind,
    amount: line.amount,
    quantity: line.quantity,
    days: line.days,
    gifted: line.gifted,
    done: line.doneAt !== null,
  };
}

/** Everything the overview and the section pages show, worked out once. Open to every member. */
export async function getBudgetSections(actor: Member, budgetCycleId: string): Promise<BudgetSections> {
  const budget = await requireEventBudget(actor, budgetCycleId);
  const people = await getPeopleCounted(actor, budget);
  const isHolder = await isBudgetOwner(actor, budget);

  const sectionRows = await db
    .select({
      section: budgetSection,
      branchName: branch.name,
      taskTitle: task.title,
    })
    .from(budgetSection)
    .leftJoin(branch, eq(branch.id, budgetSection.branchId))
    .leftJoin(task, eq(task.id, budgetSection.taskId))
    .where(eq(budgetSection.budgetCycleId, budgetCycleId))
    .orderBy(asc(budgetSection.position), asc(budgetSection.createdAt));

  const lineRows = await db
    .select()
    .from(budgetLine)
    .where(eq(budgetLine.budgetCycleId, budgetCycleId))
    .orderBy(asc(budgetLine.position), asc(budgetLine.createdAt));

  const entries = await db
    .select()
    .from(budgetEntry)
    .where(and(eq(budgetEntry.communityId, actor.communityId), eq(budgetEntry.cycleId, budget.cycleId!)));
  const byId = new Map(entries.map((e) => [e.id, e] as const));
  const actualByLine = new Map<string, number>();
  const countByLine = new Map<string, number>();
  const pendingByLine = new Map<string, number>();
  let unplannedSpent = 0;
  let unplannedIncome = 0;
  for (const e of entries) {
    const kind = effectiveKind(e, byId);
    if (e.status === "pending" && e.lineId) {
      pendingByLine.set(e.lineId, (pendingByLine.get(e.lineId) ?? 0) + 1);
    }
    if (e.status !== "confirmed") continue;
    if (e.lineId) {
      actualByLine.set(e.lineId, (actualByLine.get(e.lineId) ?? 0) + e.amount);
      if (!e.reversesEntryId) countByLine.set(e.lineId, (countByLine.get(e.lineId) ?? 0) + 1);
    } else if ((kind === "expense" || kind === "loan_repayment") && !e.proposalId) {
      unplannedSpent -= e.amount;
    } else if (kind === "income") {
      unplannedIncome += e.amount;
    }
  }

  const linesBySection = new Map<string, LineView[]>();
  for (const line of lineRows) {
    const signed = actualByLine.get(line.id) ?? 0;
    // Expenses are stored negative; a cost line's actual is what went out.
    const actual = line.direction === "cost" ? 0 - signed : signed;
    const figures = figuresOf(line);
    const view: LineView = {
      line,
      estimate: lineEstimate(figures, people.counted),
      actual,
      countsAs: lineCountsAs(figures, people.counted, actual),
      entryCount: countByLine.get(line.id) ?? 0,
      pendingCount: pendingByLine.get(line.id) ?? 0,
    };
    const list = linesBySection.get(line.sectionId) ?? [];
    list.push(view);
    linesBySection.set(line.sectionId, list);
  }

  const taskIds = [...new Set(sectionRows.map((r) => r.section.taskId).filter((id): id is string => Boolean(id)))];
  const managerRows =
    taskIds.length === 0
      ? []
      : await db
          .select({ taskId: taskAssignment.taskId, memberId: taskAssignment.memberId, name: member.name })
          .from(taskAssignment)
          .innerJoin(member, eq(member.id, taskAssignment.memberId))
          .where(and(inArray(taskAssignment.taskId, taskIds), eq(taskAssignment.isShadow, false)))
          .orderBy(asc(member.name));

  const sections: SectionView[] = sectionRows.map((r) => {
    const lines = linesBySection.get(r.section.id) ?? [];
    const managers = managerRows.filter((m) => m.taskId === r.section.taskId);
    return {
      section: r.section,
      branchName: r.branchName,
      taskTitle: r.taskTitle,
      managers: managers.map((m) => m.name),
      figures: sectionFigures(
        lines.map((l) => ({ ...figuresOf(l.line), actual: l.actual })),
        r.section.contingencyBp,
        people.counted,
      ),
      lines,
      canManage: isHolder || managers.some((m) => m.memberId === actor.id),
    };
  });

  const [proposals] = await db
    .select({
      // A closed proposal was approved and is still part of the plan: closing it
      // only releases what was not spent.
      // A project's loan share (B7) is borrowed, not asked for: only the rest
      // counts towards its tier.
      approved: sql<number>`coalesce(sum(case when ${budgetProposal.status} in ('approved', 'closed') then ${budgetProposal.approvedAmount} - round(${budgetProposal.approvedAmount} * ${budgetProposal.loanBp} / 10000.0) end), 0)::int`,
      approvedBorrowed: sql<number>`coalesce(sum(case when ${budgetProposal.status} in ('approved', 'closed') then round(${budgetProposal.approvedAmount} * ${budgetProposal.loanBp} / 10000.0) end), 0)::int`,
      approvedCount: sql<number>`count(*) filter (where ${budgetProposal.status} in ('approved', 'closed'))::int`,
      waiting: sql<number>`coalesce(sum(case when ${budgetProposal.status} = 'open' then ${budgetProposal.totalAmount} - round(${budgetProposal.totalAmount} * ${budgetProposal.loanBp} / 10000.0) end), 0)::int`,
      waitingBorrowed: sql<number>`coalesce(sum(case when ${budgetProposal.status} = 'open' then round(${budgetProposal.totalAmount} * ${budgetProposal.loanBp} / 10000.0) end), 0)::int`,
      waitingCount: sql<number>`count(*) filter (where ${budgetProposal.status} = 'open')::int`,
    })
    .from(budgetProposal)
    .where(
      and(
        eq(budgetProposal.communityId, actor.communityId),
        eq(budgetProposal.cycleId, budget.cycleId!),
        eq(budgetProposal.kind, "spending"),
      ),
    );

  const baseTotal = sections.reduce((sum, s) => sum + s.figures.planned, 0) + unplannedSpent - unplannedIncome;
  return {
    people,
    sections,
    unplannedSpent,
    unplannedIncome,
    baseTotal,
    approvedTotal: proposals.approved,
    approvedBorrowed: proposals.approvedBorrowed,
    waitingBorrowed: proposals.waitingBorrowed,
    approvedCount: proposals.approvedCount,
    waitingTotal: proposals.waiting,
    waitingCount: proposals.waitingCount,
    tiers: tiersFor({ base: baseTotal, approved: proposals.approved, waiting: proposals.waiting }, people.counted),
    isHolder,
  };
}

/** One section with its lines, for the section page. */
export async function getBudgetSection(actor: Member, sectionId: string) {
  const row = await getSectionRow(actor, sectionId);
  const all = await getBudgetSections(actor, row.budgetCycleId);
  const view = all.sections.find((s) => s.section.id === sectionId)!;
  return { ...all, view };
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

export const sectionInput = z.object({
  name: z.string().trim().min(1, "A section needs a name").max(80, "Keep the name under 80 characters"),
  description: z.string().trim().max(200, "Keep the description short").nullable().optional(),
  branchId: z.string().uuid().nullable().optional(),
  taskId: z.string().uuid().nullable().optional(),
  // Basis points: 800 is 8%. Up to 100%.
  contingencyBp: z.number().int().min(0, "Contingency can't be negative").max(10000, "Contingency is at most 100%").optional(),
});
export type SectionInput = z.infer<typeof sectionInput>;

async function requireBranch(communityId: string, branchId: string) {
  const [row] = await db
    .select({ id: branch.id })
    .from(branch)
    .where(and(eq(branch.id, branchId), eq(branch.communityId, communityId)));
  if (!row) throw new AppError("That branch isn't part of your community");
}

// A section can be managed through a task of this event, or one that isn't
// placed in any event (a standing role like a finances task).
async function requireLinkableTask(communityId: string, budget: BudgetCycleRow, taskId: string) {
  const [row] = await db
    .select({ id: task.id })
    .from(task)
    .where(
      and(
        eq(task.id, taskId),
        eq(task.communityId, communityId),
        or(isNull(task.cycleId), eq(task.cycleId, budget.cycleId!)),
      ),
    );
  if (!row) throw new AppError("That task isn't one of this event's (or a standing one)");
}

/** Tasks a section can be linked to: this event's, and the ones that belong to no event. */
export async function listLinkableTasks(actor: Member, budgetCycleId: string) {
  const budget = await requireEventBudget(actor, budgetCycleId);
  return db
    .select({ id: task.id, title: task.title, cycleId: task.cycleId })
    .from(task)
    .where(and(eq(task.communityId, actor.communityId), or(isNull(task.cycleId), eq(task.cycleId, budget.cycleId!))))
    .orderBy(asc(task.title));
}

export async function createBudgetSection(actor: Member, budgetCycleId: string, input: SectionInput) {
  const parsed = sectionInput.parse(input);
  const budget = await requireEventBudget(actor, budgetCycleId);
  await requireHolder(actor, budget);
  requireOpen(budget);
  if (parsed.branchId) await requireBranch(actor.communityId, parsed.branchId);
  if (parsed.taskId) await requireLinkableTask(actor.communityId, budget, parsed.taskId);

  const [{ last }] = await db
    .select({ last: max(budgetSection.position) })
    .from(budgetSection)
    .where(eq(budgetSection.budgetCycleId, budgetCycleId));
  const [row] = await db
    .insert(budgetSection)
    .values({
      communityId: actor.communityId,
      budgetCycleId,
      name: parsed.name,
      description: parsed.description ?? null,
      position: (last ?? -1) + 1,
      branchId: parsed.branchId ?? null,
      taskId: parsed.taskId ?? null,
      contingencyBp: parsed.contingencyBp ?? 0,
    })
    .returning();
  return row;
}

/**
 * The holder changes anything about a section. Its manager can change only its
 * description and contingency: who manages it, and what it is called, are the
 * holder's to decide.
 */
export async function updateBudgetSection(actor: Member, sectionId: string, input: Partial<SectionInput>) {
  const parsed = sectionInput.partial().parse(input);
  const section = await getSectionRow(actor, sectionId);
  const budget = await getBudgetCycle(actor, section.budgetCycleId);
  requireOpen(budget);
  const holder = await isBudgetOwner(actor, budget);
  if (!holder) {
    await requireSectionManager(actor, budget, section);
    if (parsed.name !== undefined || parsed.branchId !== undefined || parsed.taskId !== undefined) {
      throw new ForbiddenError("Only the budget holder can rename a section or change who manages it");
    }
  }
  if (parsed.branchId) await requireBranch(actor.communityId, parsed.branchId);
  if (parsed.taskId) await requireLinkableTask(actor.communityId, budget, parsed.taskId);

  const [row] = await db
    .update(budgetSection)
    .set({
      ...(parsed.name !== undefined && { name: parsed.name }),
      ...(parsed.description !== undefined && { description: parsed.description }),
      ...(parsed.branchId !== undefined && { branchId: parsed.branchId }),
      ...(parsed.taskId !== undefined && { taskId: parsed.taskId }),
      ...(parsed.contingencyBp !== undefined && { contingencyBp: parsed.contingencyBp }),
    })
    .where(eq(budgetSection.id, sectionId))
    .returning();
  return row;
}

async function linesWithEntries(lineIds: string[]) {
  if (lineIds.length === 0) return 0;
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(budgetEntry)
    .where(inArray(budgetEntry.lineId, lineIds));
  return count;
}

/** Removes a section and its lines, unless money has been entered against any of them. */
export async function deleteBudgetSection(actor: Member, sectionId: string) {
  const section = await getSectionRow(actor, sectionId);
  const budget = await getBudgetCycle(actor, section.budgetCycleId);
  await requireHolder(actor, budget);
  requireOpen(budget);
  const lines = await db.select({ id: budgetLine.id }).from(budgetLine).where(eq(budgetLine.sectionId, sectionId));
  if ((await linesWithEntries(lines.map((l) => l.id))) > 0) {
    throw new ConflictError("Money has been entered against this section's lines, so it can't be removed");
  }
  await db.delete(budgetSection).where(eq(budgetSection.id, sectionId));
}

/** Moves a section one place up or down. */
export async function moveBudgetSection(actor: Member, sectionId: string, direction: "up" | "down") {
  const section = await getSectionRow(actor, sectionId);
  const budget = await getBudgetCycle(actor, section.budgetCycleId);
  await requireHolder(actor, budget);
  requireOpen(budget);
  const siblings = await db
    .select()
    .from(budgetSection)
    .where(eq(budgetSection.budgetCycleId, section.budgetCycleId))
    .orderBy(asc(budgetSection.position), asc(budgetSection.createdAt));
  await swapPositions(siblings, sectionId, direction, async (id, position) => {
    await db.update(budgetSection).set({ position }).where(eq(budgetSection.id, id));
  });
}

async function swapPositions<T extends { id: string }>(
  ordered: T[],
  id: string,
  direction: "up" | "down",
  write: (id: string, position: number) => Promise<void>,
) {
  const index = ordered.findIndex((r) => r.id === id);
  const other = direction === "up" ? index - 1 : index + 1;
  if (index < 0 || other < 0 || other >= ordered.length) return;
  const next = [...ordered];
  [next[index], next[other]] = [next[other], next[index]];
  // Renumbered from zero, so positions stay tidy even after deletions.
  for (const [position, row] of next.entries()) await write(row.id, position);
}

/**
 * A budget with no sections yet can start from one section per branch (B1),
 * plus "General" for what belongs to none. Only while it is empty, so pressing
 * it twice does nothing.
 */
export async function addSectionsFromBranches(actor: Member, budgetCycleId: string) {
  const budget = await requireEventBudget(actor, budgetCycleId);
  await requireHolder(actor, budget);
  requireOpen(budget);
  const existing = await db
    .select({ id: budgetSection.id })
    .from(budgetSection)
    .where(eq(budgetSection.budgetCycleId, budgetCycleId))
    .limit(1);
  if (existing.length > 0) return [];
  const branches = await db
    .select({ id: branch.id, name: branch.name })
    .from(branch)
    .where(eq(branch.communityId, actor.communityId))
    .orderBy(asc(branch.name));
  const values = [
    ...branches.map((b, i) => ({
      communityId: actor.communityId,
      budgetCycleId,
      name: b.name,
      position: i,
      branchId: b.id,
    })),
    { communityId: actor.communityId, budgetCycleId, name: "General", position: branches.length, branchId: null },
  ];
  return db.insert(budgetSection).values(values).returning();
}

// ---------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------

const lineFields = {
  label: z.string().trim().min(1, "A line needs a name").max(120, "Keep the name under 120 characters"),
  note: z.string().trim().max(300, "Keep the note short").nullable().optional(),
  direction: z.enum(["cost", "income"]).default("cost"),
  estimateKind: z.enum(["amount", "per_person", "per_person_day", "quantity"]).default("amount"),
  // Cents. Zero is a real estimate ("not known yet", or gifted).
  amount: z.number().int("Amounts are in whole cents").min(0, "An estimate can't be negative"),
  quantity: z.number().int().positive("A quantity is a whole number above zero").nullable().optional(),
  days: z.number().int().positive("Days are a whole number above zero").max(366).nullable().optional(),
  gifted: z.boolean().optional(),
  giftedBy: z.string().trim().max(80).nullable().optional(),
};

export const lineInput = z.object(lineFields);
export type LineInput = z.input<typeof lineInput>;

// The rule's own figures must be there, and nothing from another rule left
// behind, so a line always reads one way.
function normaliseLine(parsed: z.infer<typeof lineInput>) {
  if (parsed.estimateKind === "quantity" && !parsed.quantity) {
    throw new AppError("Say how many: a quantity line is a count times a price");
  }
  if (parsed.estimateKind === "per_person_day" && !parsed.days) {
    throw new AppError("Say for how many days: this line is a rate per person per day");
  }
  return {
    label: parsed.label,
    note: parsed.note ?? null,
    direction: parsed.direction,
    estimateKind: parsed.estimateKind,
    amount: parsed.amount,
    quantity: parsed.estimateKind === "quantity" ? (parsed.quantity ?? null) : null,
    days: parsed.estimateKind === "per_person_day" ? (parsed.days ?? null) : null,
    gifted: parsed.direction === "cost" ? (parsed.gifted ?? false) : false,
    giftedBy: parsed.direction === "cost" && parsed.gifted ? (parsed.giftedBy ?? null) || null : null,
  };
}

export async function createBudgetLine(actor: Member, sectionId: string, input: LineInput) {
  const values = normaliseLine(lineInput.parse(input));
  const section = await getSectionRow(actor, sectionId);
  const budget = await getBudgetCycle(actor, section.budgetCycleId);
  await requireSectionManager(actor, budget, section);
  requireOpen(budget);
  const [{ last }] = await db
    .select({ last: max(budgetLine.position) })
    .from(budgetLine)
    .where(eq(budgetLine.sectionId, sectionId));
  const [row] = await db
    .insert(budgetLine)
    .values({
      communityId: actor.communityId,
      budgetCycleId: section.budgetCycleId,
      sectionId,
      position: (last ?? -1) + 1,
      ...values,
    })
    .returning();
  return row;
}

/** Replaces a line's details. Its done state and what was spent on it are untouched. */
export async function updateBudgetLine(actor: Member, lineId: string, input: LineInput) {
  const values = normaliseLine(lineInput.parse(input));
  const line = await getLineRow(actor, lineId);
  const section = await getSectionRow(actor, line.sectionId);
  const budget = await getBudgetCycle(actor, line.budgetCycleId);
  await requireSectionManager(actor, budget, section);
  requireOpen(budget);
  if (values.direction !== line.direction && (await linesWithEntries([lineId])) > 0) {
    throw new ConflictError("Money has been entered against this line, so it can't switch between cost and income");
  }
  const [row] = await db.update(budgetLine).set(values).where(eq(budgetLine.id, lineId)).returning();
  return row;
}

export async function deleteBudgetLine(actor: Member, lineId: string) {
  const line = await getLineRow(actor, lineId);
  const section = await getSectionRow(actor, line.sectionId);
  const budget = await getBudgetCycle(actor, line.budgetCycleId);
  await requireSectionManager(actor, budget, section);
  requireOpen(budget);
  if ((await linesWithEntries([lineId])) > 0) {
    throw new ConflictError("Money has been entered against this line, so it can't be removed");
  }
  await db.delete(budgetLine).where(eq(budgetLine.id, lineId));
}

export async function moveBudgetLine(actor: Member, lineId: string, direction: "up" | "down") {
  const line = await getLineRow(actor, lineId);
  const section = await getSectionRow(actor, line.sectionId);
  const budget = await getBudgetCycle(actor, line.budgetCycleId);
  await requireSectionManager(actor, budget, section);
  requireOpen(budget);
  const siblings = await db
    .select()
    .from(budgetLine)
    .where(eq(budgetLine.sectionId, line.sectionId))
    .orderBy(asc(budgetLine.position), asc(budgetLine.createdAt));
  await swapPositions(siblings, lineId, direction, async (id, position) => {
    await db.update(budgetLine).set({ position }).where(eq(budgetLine.id, id));
  });
}

/** Done means known (B4): the line counts at what was spent, and its contingency drops out. Undoable. */
export async function setBudgetLineDone(actor: Member, lineId: string, done: boolean) {
  const line = await getLineRow(actor, lineId);
  const section = await getSectionRow(actor, line.sectionId);
  const budget = await getBudgetCycle(actor, line.budgetCycleId);
  await requireSectionManager(actor, budget, section);
  requireOpen(budget);
  const [row] = await db
    .update(budgetLine)
    .set(done ? { doneAt: new Date(), doneBy: actor.id } : { doneAt: null, doneBy: null })
    .where(eq(budgetLine.id, lineId))
    .returning();
  return row;
}

/** Lines an entry can be made against, labelled with their section, in page order. */
export async function listBudgetLineChoices(actor: Member, budgetCycleId: string) {
  return db
    .select({
      id: budgetLine.id,
      label: budgetLine.label,
      direction: budgetLine.direction,
      sectionId: budgetSection.id,
      sectionName: budgetSection.name,
      done: sql<boolean>`${budgetLine.doneAt} is not null`,
    })
    .from(budgetLine)
    .innerJoin(budgetSection, eq(budgetSection.id, budgetLine.sectionId))
    .where(and(eq(budgetLine.budgetCycleId, budgetCycleId), eq(budgetLine.communityId, actor.communityId)))
    .orderBy(asc(budgetSection.position), asc(budgetLine.position), asc(budgetLine.createdAt));
}

/** Checks an entry's line belongs to the same event's budget, and suits the entry. */
export async function requireEntryLine(
  actor: Member,
  cycleId: string | null,
  lineId: string,
  kind: "expense" | "income" | string,
) {
  const [row] = await db
    .select({ line: budgetLine, cycleId: budgetCycle.cycleId })
    .from(budgetLine)
    .innerJoin(budgetCycle, eq(budgetCycle.id, budgetLine.budgetCycleId))
    .where(and(eq(budgetLine.id, lineId), eq(budgetLine.communityId, actor.communityId)));
  if (!row || row.cycleId !== cycleId) throw new AppError("That line isn't part of this budget");
  if (kind !== "expense" && kind !== "income") throw new AppError("Only expenses and income are entered against a line");
  if (kind === "expense" && row.line.direction !== "cost") throw new AppError("An expense goes against a cost line");
  if (kind === "income" && row.line.direction !== "income") throw new AppError("Income goes against an income line");
  return row.line;
}

// ---------------------------------------------------------------------------
// Copying, for a cloned event
// ---------------------------------------------------------------------------

/**
 * A cloned event's budget starts from the source event's sections and lines
 * (B1): the estimates, not what was spent, so nothing is done yet. A section
 * managed through one of the source event's tasks follows that task's clone;
 * one managed through a standing task keeps it; otherwise the holder manages it.
 */
export async function copySectionsFromBudget(
  communityId: string,
  fromBudgetCycleId: string,
  toBudgetCycleId: string,
  taskIdMap: Map<string, string> = new Map(),
) {
  const sections = await db
    .select({ section: budgetSection, taskCycleId: task.cycleId })
    .from(budgetSection)
    .leftJoin(task, eq(task.id, budgetSection.taskId))
    .where(eq(budgetSection.budgetCycleId, fromBudgetCycleId))
    .orderBy(asc(budgetSection.position));
  if (sections.length === 0) return;
  const lines = await db
    .select()
    .from(budgetLine)
    .where(eq(budgetLine.budgetCycleId, fromBudgetCycleId))
    .orderBy(asc(budgetLine.position));

  await db.transaction(async (tx) => {
    for (const { section, taskCycleId } of sections) {
      const taskId = section.taskId
        ? (taskIdMap.get(section.taskId) ?? (taskCycleId === null ? section.taskId : null))
        : null;
      const [copy] = await tx
        .insert(budgetSection)
        .values({
          communityId,
          budgetCycleId: toBudgetCycleId,
          name: section.name,
          description: section.description,
          position: section.position,
          branchId: section.branchId,
          taskId,
          contingencyBp: section.contingencyBp,
        })
        .returning();
      // A loan payoff line is for the loans owed when it was made; a new event
      // gets its own from what is owed now (addLoanPayoffLine).
      const own = lines.filter((l) => l.sectionId === section.id && !l.loanPayoff);
      if (own.length > 0) {
        await tx.insert(budgetLine).values(
          own.map((l) => ({
            communityId,
            budgetCycleId: toBudgetCycleId,
            sectionId: copy.id,
            label: l.label,
            note: l.note,
            position: l.position,
            direction: l.direction,
            estimateKind: l.estimateKind,
            amount: l.amount,
            quantity: l.quantity,
            days: l.days,
            gifted: l.gifted,
            giftedBy: l.giftedBy,
          })),
        );
      }
    }
  });
}
