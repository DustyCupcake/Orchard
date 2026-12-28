import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db, type DbOrTx, type Tx } from "@/db";
import { community, cycle, phase, task, taskAssignment, taskMilestone } from "@/db/schema";
import type { member as memberTable, task as taskTable, taskAssignment as taskAssignmentTable } from "@/db/schema";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import { effectiveTimeZone, localDateInZone, normalizeBoundary, recomputeBoundary, toStoredBoundary, type DayItem, type RelativeBasis, type StoredBoundary } from "../dates";
import { recomputeAttentionLevels } from "../attention";
import { refuseAgentGrantEdit } from "../permissions";
import { getTask } from "./crud";

type Member = typeof memberTable.$inferSelect;
type TaskRow = typeof taskTable.$inferSelect & { assignments: (typeof taskAssignmentTable.$inferSelect)[] };
type MilestoneRow = typeof taskMilestone.$inferSelect;
type ParentType = "cycle" | "phase";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD");
const relativeBasis = z.enum(["start", "end", "between"]);

export const milestoneDateInput = z.discriminatedUnion("type", [
  z.object({ type: z.literal("absolute"), date: isoDate }),
  z
    .object({
      type: z.literal("relative"),
      date: isoDate,
      parent: z.enum(["cycle", "phase"]),
      phaseId: z.string().uuid().nullable().optional(),
      basis: relativeBasis.optional(),
      value: z.number().int().optional(),
    })
    .refine((v) => (v.basis === undefined) === (v.value === undefined), {
      message: "relative basis and value must be supplied together",
    }),
]);
export type MilestoneDateInput = z.infer<typeof milestoneDateInput>;

export const createTaskMilestoneInput = z.object({
  label: z.string().min(1),
  date: milestoneDateInput,
  isDeadline: z.boolean().optional(),
});
export type CreateTaskMilestoneInput = z.infer<typeof createTaskMilestoneInput>;

export const updateTaskMilestoneInput = z.object({
  label: z.string().min(1).optional(),
  date: milestoneDateInput.optional(),
  isDeadline: z.boolean().optional(),
});
export type UpdateTaskMilestoneInput = z.infer<typeof updateTaskMilestoneInput>;

// At most one milestone per task carries isDeadline — auto-transferred,
// not blocked with an error: unlike Form fields, milestones are added/edited
// one at a time with no natural "unset the old one first" step.
async function clearOtherDeadlines(tx: Tx, taskId: string, keepMilestoneId: string | null) {
  await tx
    .update(taskMilestone)
    .set({ isDeadline: false })
    .where(
      keepMilestoneId
        ? and(eq(taskMilestone.taskId, taskId), ne(taskMilestone.id, keepMilestoneId))
        : eq(taskMilestone.taskId, taskId),
    );
}

async function fetchParentBoundary(
  taskRow: { cycleId: string | null },
  parent: ParentType,
  effectivePhaseId: string | null,
  executor: DbOrTx = db,
): Promise<{ start: string | null; end: string | null }> {
  if (parent === "phase") {
    if (!effectivePhaseId) return { start: null, end: null };
    const [phaseRow] = await executor
      .select({ startDate: phase.startDate, endDate: phase.endDate })
      .from(phase)
      .where(eq(phase.id, effectivePhaseId));
    return { start: phaseRow?.startDate ?? null, end: phaseRow?.endDate ?? null };
  }
  if (!taskRow.cycleId) return { start: null, end: null };
  const [cycleRow] = await executor
    .select({ startDate: cycle.startDate, endDate: cycle.endDate })
    .from(cycle)
    .where(eq(cycle.id, taskRow.cycleId));
  return { start: cycleRow?.startDate ?? null, end: cycleRow?.endDate ?? null };
}

// Write-time only: resolves the effective Phase (defaulting to the task's
// own) and enforces the one cross-Cycle constraint.
async function resolveAndValidateParent(
  taskRow: { cycleId: string | null; phaseId: string | null },
  parent: ParentType,
  requestedPhaseId: string | null | undefined,
  executor: DbOrTx = db,
): Promise<{ start: string | null; end: string | null; phaseId: string | null }> {
  if (parent === "cycle") {
    const { start, end } = await fetchParentBoundary(taskRow, parent, null, executor);
    return { start, end, phaseId: null };
  }

  const phaseId = requestedPhaseId ?? taskRow.phaseId ?? null;
  if (!phaseId) return { start: null, end: null, phaseId: null };

  const [phaseRow] = await executor.select().from(phase).where(eq(phase.id, phaseId));
  if (!phaseRow) throw new NotFoundError("Phase not found");
  if (taskRow.cycleId && phaseRow.cycleId !== taskRow.cycleId) {
    throw new ConflictError("A milestone's Phase must belong to the task's own event");
  }
  return { start: phaseRow.startDate, end: phaseRow.endDate, phaseId };
}

interface MilestoneColumns {
  dateType: "absolute" | "relative";
  absoluteDate: string | null;
  relativeBasis: RelativeBasis | null;
  relativeValue: number | null;
  parentType: ParentType | null;
  phaseId: string | null;
}

async function columnsFromInput(
  taskRow: { cycleId: string | null; phaseId: string | null },
  input: MilestoneDateInput,
  executor: DbOrTx = db,
): Promise<MilestoneColumns> {
  if (input.type === "absolute") {
    return {
      dateType: "absolute",
      absoluteDate: input.date,
      relativeBasis: null,
      relativeValue: null,
      parentType: null,
      phaseId: null,
    };
  }

  const { start, end } = await resolveAndValidateParent(taskRow, input.parent, input.phaseId, executor);
  const boundary = toStoredBoundary(
    {
      type: "relative",
      date: input.date,
      ...(input.basis !== undefined && input.value !== undefined
        ? { basis: input.basis, value: input.value }
        : {}),
    },
    start,
    end,
  );
  return {
    dateType: "relative",
    absoluteDate: null,
    relativeBasis: boundary.relativeBasis,
    relativeValue: boundary.relativeValue,
    parentType: input.parent,
    // null means the task's own Phase; only an explicit cross-Phase
    // choice is materialized as a live phaseId.
    phaseId: input.parent === "phase" ? (input.phaseId ?? null) : null,
  };
}

function storedBoundaryOf(m: MilestoneRow): StoredBoundary {
  return {
    dateType: m.dateType,
    date: m.absoluteDate,
    relativeBasis: m.relativeBasis,
    relativeValue: m.relativeValue,
  };
}

export interface MilestoneResolution {
  resolvedDate: string | null;
}

export async function resolveMilestone(
  taskRow: { cycleId: string | null; phaseId: string | null },
  m: MilestoneRow,
  executor: DbOrTx = db,
): Promise<MilestoneResolution> {
  if (m.dateType === "absolute") return { resolvedDate: m.absoluteDate };
  if (!m.parentType || !m.relativeBasis || m.relativeValue === null) return { resolvedDate: null };

  const effectivePhaseId = m.parentType === "phase" ? (m.phaseId ?? taskRow.phaseId ?? null) : null;
  const { start, end } = await fetchParentBoundary(taskRow, m.parentType, effectivePhaseId, executor);
  return { resolvedDate: recomputeBoundary(storedBoundaryOf(m), start, end).date };
}

function currentlyHolds(taskRow: TaskRow, actorId: string): boolean {
  return taskRow.assignments.some((a) => a.memberId === actorId && !a.isShadow);
}

function hasAnyHolder(taskRow: TaskRow): boolean {
  return taskRow.assignments.some((a) => !a.isShadow);
}

export async function listTaskMilestones(actor: Member, taskId: string) {
  const taskRow = await getTask(actor, taskId);
  const rows = await db.select().from(taskMilestone).where(eq(taskMilestone.taskId, taskId)).orderBy(taskMilestone.createdAt);
  const resolved = await Promise.all(rows.map(async (m) => ({ ...m, ...(await resolveMilestone(taskRow, m)) })));
  resolved.sort((a, b) => {
    if (a.resolvedDate === null && b.resolvedDate === null) return a.createdAt.getTime() - b.createdAt.getTime();
    if (a.resolvedDate === null) return 1;
    if (b.resolvedDate === null) return -1;
    if (a.resolvedDate !== b.resolvedDate) return a.resolvedDate < b.resolvedDate ? -1 : 1;
    return a.createdAt.getTime() - b.createdAt.getTime();
  });
  return resolved;
}

/**
 * Where a milestone's date belongs, for writing it as a day (see
 * src/lib/dates/day-labeler.ts): the task's event and a phase. A milestone
 * that points at a phase uses it (null `phaseId` meaning the task's own, as
 * the column says); any other milestone uses the task's own phase, if it has
 * one. A task with no event has no scope, so its milestones read as plain
 * dates.
 */
export function milestoneDayItem(
  m: { parentType: ParentType | null; phaseId: string | null },
  t: { cycleId: string | null; phaseId: string | null },
): DayItem {
  return {
    cycleId: t.cycleId,
    phaseId: m.parentType === "phase" ? (m.phaseId ?? t.phaseId) : t.phaseId,
  };
}

export async function listMyTaskMilestones(actor: Member) {
  const heldTasks = await db
    .select({ taskId: task.id, title: task.title, cycleId: task.cycleId, phaseId: task.phaseId, branchId: task.branchId })
    .from(taskAssignment)
    .innerJoin(task, eq(taskAssignment.taskId, task.id))
    .where(
      and(
        eq(taskAssignment.memberId, actor.id),
        eq(taskAssignment.isShadow, false),
        eq(task.communityId, actor.communityId),
        ne(task.status, "done"),
      ),
    );
  if (heldTasks.length === 0) return [];

  const taskById = new Map(heldTasks.map((t) => [t.taskId, t]));
  const rows = await db
    .select()
    .from(taskMilestone)
    .where(and(inArray(taskMilestone.taskId, [...taskById.keys()]), eq(taskMilestone.status, "confirmed")));

  return Promise.all(
    rows.map(async (m) => {
      const t = taskById.get(m.taskId)!;
      return {
        ...m,
        taskTitle: t.title,
        taskCycleId: t.cycleId,
        taskPhaseId: t.phaseId,
        taskBranchId: t.branchId,
        ...(await resolveMilestone(t, m)),
      };
    }),
  );
}

// `executor` is the transaction the caller is writing in, when the task may have
// been made in it (docs/plans/mcp-interface-plan.md §5.3): the task and the
// phase and event its date is measured from are all read through it. `viaTokenId`
// is the connected-agent token the write came through; a milestone has no
// provenance column and no change-log row, so it is accepted and has nothing to
// mark (the caller still passes it, so that every write an agent makes says so).
export async function createTaskMilestone(
  actor: Member,
  taskId: string,
  rawInput: CreateTaskMilestoneInput,
  options: { viaTokenId?: string; executor?: DbOrTx; taskMadeHere?: boolean } = {},
) {
  const executor = options.executor ?? db;
  const input = createTaskMilestoneInput.parse(rawInput);
  const taskRow = await getTask(actor, taskId, executor);
  const columns = await columnsFromInput(taskRow, input.date, executor);
  const status = currentlyHolds(taskRow, actor.id) || !hasAnyHolder(taskRow) ? "confirmed" : "pending";
  const isDeadline = input.isDeadline ?? false;

  const created = await executor.transaction(async (tx) => {
    // A connected agent never changes a task that carries a grant (D7), checked
    // under the task's grant lock. A task made in this same transaction cannot
    // carry one (`taskMadeHere`: plan_tasks, which has just created it).
    if (options.viaTokenId !== undefined && !options.taskMadeHere) {
      await refuseAgentGrantEdit(tx, actor.communityId, [taskId]);
    }
    const [row] = await tx
      .insert(taskMilestone)
      .values({ taskId, label: input.label, ...columns, isDeadline, status, proposedBy: actor.id, createdBy: actor.id })
      .returning();
    if (isDeadline) await clearOtherDeadlines(tx, taskId, row.id);
    return row;
  });
  // A caller's own transaction isn't committed yet, so its task waits for the job.
  if (isDeadline && !options.executor) await recomputeAttentionLevels({ taskIds: [taskId] });
  return { ...created, ...(await resolveMilestone(taskRow, created, executor)) };
}

export async function updateTaskMilestone(actor: Member, milestoneId: string, rawInput: UpdateTaskMilestoneInput) {
  const input = updateTaskMilestoneInput.parse(rawInput);
  const [existing] = await db.select().from(taskMilestone).where(eq(taskMilestone.id, milestoneId));
  if (!existing) throw new NotFoundError("Milestone not found");
  const taskRow = await getTask(actor, existing.taskId);
  if (!currentlyHolds(taskRow, actor.id)) {
    throw new ForbiddenError("Only a current holder of this task can edit a milestone");
  }

  let columns: MilestoneColumns | undefined;
  if (input.date) {
    const relativeInput = input.date.type === "relative" ? input.date : null;
    let preserved: StoredBoundary | null = null;
    if (relativeInput && existing.dateType === "relative" && relativeInput.parent === existing.parentType) {
      const requestedPhase = relativeInput.parent === "phase" ? (relativeInput.phaseId ?? taskRow.phaseId) : null;
      const existingPhase = existing.parentType === "phase" ? (existing.phaseId ?? taskRow.phaseId) : null;
      if (requestedPhase === existingPhase) {
        const parent = await resolveAndValidateParent(taskRow, relativeInput.parent, relativeInput.phaseId);
        preserved = normalizeBoundary(storedBoundaryOf(existing), parent.start, parent.end);
      }
    }
    const preserveRecipe =
      preserved !== null && relativeInput?.date === preserved.date && relativeInput.basis === undefined;
    columns = preserveRecipe
      ? {
          dateType: "relative",
          absoluteDate: null,
          relativeBasis: preserved!.relativeBasis,
          relativeValue: preserved!.relativeValue,
          parentType: existing.parentType,
          phaseId: existing.phaseId,
        }
      : await columnsFromInput(taskRow, input.date);
  }

  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(taskMilestone)
      .set({
        ...(input.label !== undefined && { label: input.label }),
        ...(columns ?? {}),
        ...(input.isDeadline !== undefined && { isDeadline: input.isDeadline }),
      })
      .where(eq(taskMilestone.id, milestoneId))
      .returning();
    if (input.isDeadline) await clearOtherDeadlines(tx, existing.taskId, row.id);
    return row;
  });
  if (existing.isDeadline || updated.isDeadline) await recomputeAttentionLevels({ taskIds: [existing.taskId] });
  return { ...updated, ...(await resolveMilestone(taskRow, updated)) };
}

export async function deleteTaskMilestone(actor: Member, milestoneId: string) {
  const [existing] = await db.select().from(taskMilestone).where(eq(taskMilestone.id, milestoneId));
  if (!existing) throw new NotFoundError("Milestone not found");
  const taskRow = await getTask(actor, existing.taskId);
  if (!currentlyHolds(taskRow, actor.id)) throw new ForbiddenError("Only a current holder of this task can remove a milestone");
  await db.delete(taskMilestone).where(eq(taskMilestone.id, milestoneId));
  if (existing.isDeadline) await recomputeAttentionLevels({ taskIds: [existing.taskId] });
}

/**
 * A new date for a task whose own has passed: what a holder answers when the work
 * carries on (docs/plans/task-flagging-plan.md F11). Kept as the task's deadline
 * milestone, which a holder may set without curation and which outranks the phase
 * and the event, so the same date isn't asked about twice. Moves the deadline still
 * to be met when there is one, else makes one.
 */
export async function setTaskDeadline(actor: Member, taskId: string, rawDate: string) {
  const date = isoDate.parse(rawDate);
  const taskRow = await getTask(actor, taskId);
  if (!currentlyHolds(taskRow, actor.id)) throw new ForbiddenError("Only a current holder of this task can set its date");
  const timeZone = await taskTimeZone(taskRow);
  if (date < localDateInZone(new Date().toISOString(), timeZone)) {
    throw new ConflictError("Pick a date that hasn't passed");
  }
  const [current] = await db
    .select({ id: taskMilestone.id })
    .from(taskMilestone)
    .where(
      and(
        eq(taskMilestone.taskId, taskId),
        eq(taskMilestone.isDeadline, true),
        eq(taskMilestone.status, "confirmed"),
        isNull(taskMilestone.completedAt),
      ),
    );
  return current
    ? updateTaskMilestone(actor, current.id, { date: { type: "absolute", date } })
    : createTaskMilestone(actor, taskId, { label: "Deadline", date: { type: "absolute", date }, isDeadline: true });
}

async function taskTimeZone(taskRow: { communityId: string; cycleId: string | null }): Promise<string> {
  const [row] = await db
    .select({ community: community.timeZone, event: cycle.timeZone })
    .from(community)
    .leftJoin(cycle, taskRow.cycleId ? eq(cycle.id, taskRow.cycleId) : sql`false`)
    .where(eq(community.id, taskRow.communityId));
  return effectiveTimeZone({ timeZone: row.event }, { timeZone: row.community });
}

export async function confirmTaskMilestone(actor: Member, milestoneId: string) {
  const [existing] = await db.select().from(taskMilestone).where(eq(taskMilestone.id, milestoneId));
  if (!existing) throw new NotFoundError("Milestone not found");
  if (existing.status !== "pending") throw new ConflictError("This milestone has no pending change to confirm");
  const taskRow = await getTask(actor, existing.taskId);
  if (!currentlyHolds(taskRow, actor.id)) throw new ForbiddenError("Only a current holder of this task can confirm a milestone");
  const [updated] = await db
    .update(taskMilestone)
    .set({ status: "confirmed", createdBy: actor.id })
    .where(eq(taskMilestone.id, milestoneId))
    .returning();
  if (updated.isDeadline) await recomputeAttentionLevels({ taskIds: [existing.taskId] });
  return { ...updated, ...(await resolveMilestone(taskRow, updated)) };
}

/**
 * Mark a milestone done, or put it back. Only a current holder of the task does either, the
 * same people who may edit it. It is for the person doing the thing to say so, and for a check-in
 * to stop being "due". A deadline marked done has been met, so it no longer flags the task.
 */
export async function setTaskMilestoneDone(actor: Member, milestoneId: string, done: boolean) {
  const [existing] = await db.select().from(taskMilestone).where(eq(taskMilestone.id, milestoneId));
  if (!existing) throw new NotFoundError("Milestone not found");
  const taskRow = await getTask(actor, existing.taskId);
  if (!currentlyHolds(taskRow, actor.id)) throw new ForbiddenError("Only a current holder of this task can mark a milestone done");
  const [updated] = await db
    .update(taskMilestone)
    .set(done ? { completedAt: new Date(), completedBy: actor.id } : { completedAt: null, completedBy: null })
    .where(eq(taskMilestone.id, milestoneId))
    .returning();
  if (existing.isDeadline) await recomputeAttentionLevels({ taskIds: [existing.taskId] });
  return { ...updated, ...(await resolveMilestone(taskRow, updated)) };
}

export async function getTaskDeadline(
  taskRow: { cycleId: string | null; phaseId: string | null },
  deadlineMilestone: MilestoneRow | null,
  phaseEndDate: string | null,
): Promise<string | null> {
  if (deadlineMilestone) {
    const { resolvedDate } = await resolveMilestone(taskRow, deadlineMilestone);
    if (resolvedDate) return resolvedDate;
  }
  return phaseEndDate;
}

// Re-canonicalize milestone recipes when a parent period gains its second
// boundary. Ordinary moves of an already-bounded parent do not need this
// call: percent and signed outside-offset recipes remain canonical.
export async function normalizeTaskMilestonesForCycle(cycleId: string) {
  const cyclePhases = await db.select({ id: phase.id }).from(phase).where(eq(phase.cycleId, cycleId));
  const phaseIds = cyclePhases.map((p) => p.id);
  const tasks = await db
    .select({ id: task.id, cycleId: task.cycleId, phaseId: task.phaseId })
    .from(task)
    .where(eq(task.cycleId, cycleId));
  const extraTasks = phaseIds.length
    ? await db
        .select({ id: task.id, cycleId: task.cycleId, phaseId: task.phaseId })
        .from(task)
        .where(inArray(task.phaseId, phaseIds))
    : [];
  const taskRows = [...tasks, ...extraTasks.filter((t) => !tasks.some((x) => x.id === t.id))];
  if (taskRows.length === 0) return;
  const rows = await db
    .select()
    .from(taskMilestone)
    .where(and(inArray(taskMilestone.taskId, taskRows.map((t) => t.id)), eq(taskMilestone.dateType, "relative")));
  for (const row of rows) {
    const taskRow = taskRows.find((t) => t.id === row.taskId);
    if (!taskRow) continue;
    await normalizeMilestoneRow(taskRow, row);
  }
}

export async function normalizeTaskMilestonesForPhase(phaseId: string) {
  const taskRows = await db
    .select({ id: task.id, cycleId: task.cycleId, phaseId: task.phaseId })
    .from(task)
    .where(eq(task.phaseId, phaseId));
  const explicitRows = await db
    .select({ taskId: taskMilestone.taskId })
    .from(taskMilestone)
    .where(and(eq(taskMilestone.phaseId, phaseId), eq(taskMilestone.dateType, "relative")));
  const all = [...taskRows];
  for (const { taskId } of explicitRows) {
    if (all.some((t) => t.id === taskId)) continue;
    const [row] = await db.select({ id: task.id, cycleId: task.cycleId, phaseId: task.phaseId }).from(task).where(eq(task.id, taskId));
    if (row) all.push(row);
  }
  if (all.length === 0) return;
  const rows = await db
    .select()
    .from(taskMilestone)
    .where(and(inArray(taskMilestone.taskId, all.map((t) => t.id)), eq(taskMilestone.dateType, "relative")));
  for (const row of rows) {
    const taskRow = all.find((t) => t.id === row.taskId);
    if (taskRow) await normalizeMilestoneRow(taskRow, row);
  }
}

async function normalizeMilestoneRow(taskRow: { cycleId: string | null; phaseId: string | null }, row: MilestoneRow) {
  if (!row.parentType || !row.relativeBasis || row.relativeValue === null) return;
  const effectivePhaseId = row.parentType === "phase" ? (row.phaseId ?? taskRow.phaseId ?? null) : null;
  const { start, end } = await fetchParentBoundary(taskRow, row.parentType, effectivePhaseId);
  const normalized = normalizeBoundary(storedBoundaryOf(row), start, end);
  if (
    normalized.date === row.absoluteDate &&
    normalized.relativeBasis === row.relativeBasis &&
    normalized.relativeValue === row.relativeValue
  ) {
    return;
  }
  await db
    .update(taskMilestone)
    .set({ relativeBasis: normalized.relativeBasis, relativeValue: normalized.relativeValue })
    .where(eq(taskMilestone.id, row.id));
}
