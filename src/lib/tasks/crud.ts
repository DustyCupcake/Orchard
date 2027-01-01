import { requireNoAdminInAnotherOpenEvent } from "../admin-succession";
import { and, arrayContains, eq, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { db, type DbOrTx, type Tx } from "@/db";
import {
  branch,
  browseInterest,
  coordinatorPing,
  cycle,
  engagementEvent,
  member,
  permissionGrant,
  phase,
  placement,
  requirement,
  shiftSeries,
  task,
  taskAssignment,
  taskAxisValue,
  grantPause,
  holderObjection,
  objectionRound,
  taskComment,
  taskDependency,
  taskJoinRequest,
  taskMilestone,
  taskNomination,
  taskProposal,
  taskResource,
  taskSignal,
  taskWikiRevision,
} from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { isCuratorFor, isRealCuratorFor, requireCuratorFor } from "../curation";
import { AppError, ConflictError, ForbiddenError, NotFoundError } from "../errors";
import {
  listModuleKeysGrantedByTask,
  lockPermissionGrantTask,
  refuseAgentGrantEdit,
} from "../permissions";
import { isPrivateToHolders, visibleAttention } from "../attention/compute";
import { requireAdmins } from "../settings/admins";
import { describeFieldChange, notifyTaskHolders, recordTaskStructureChange, type TaskFieldChange } from "../task-change-notice";
import { computeRequirementFitScore, getGroupCoverageStatus, getUnmetRequirements } from "./requirements";
import { getTaskDeadline } from "./milestones";
import { addSuggestions } from "./suggestions";
import { membersOf } from "../members/current";

type Member = typeof memberTable.$inferSelect;

export const createTaskInput = z.object({
  branchId: z.string().uuid(),
  cycleId: z.string().uuid().nullable().optional(),
  phaseId: z.string().uuid().nullable().optional(),
  parentTaskId: z.string().uuid().nullable().optional(),
  title: z.string().min(1),
  description: z.string().optional(),
  tags: z.array(z.string()).optional(),
  effort: z.enum(["one_off", "ongoing", "owns_a_thing"]),
  effortMagnitude: z.record(z.string(), z.unknown()),
  capacity: z.number().int().positive().nullable().optional(),
  openness: z
    .enum(["open", "request", "coordination_approved", "community_endorsed"])
    .optional(),
  endorsementThreshold: z.number().int().nonnegative().nullable().optional(),
  critical: z.boolean().optional(),
  browsePeriodEnd: z.string().datetime().nullable().optional(),
});
export type CreateTaskInput = z.infer<typeof createTaskInput>;

export const updateTaskInput = createTaskInput
  .omit({ parentTaskId: true })
  .partial();
export type UpdateTaskInput = z.infer<typeof updateTaskInput>;

// `community_endorsed` only means anything with both a threshold to
// clear and a window to clear it in — see docs/spec.md's "Endorsement-
// gated tasks" ("during a task's browse period... before the window
// closes"). Checked against the *resulting* state (existing values
// merged with the update), not just what's in this one request, so
// switching an existing task's openness to community_endorsed without
// also setting these in the same call fails loudly instead of creating
// a candidacy mechanism with nothing to gate. Zero is a real, distinct
// choice from "unset" (docs/plans/development-plan.md's Phase 62) — meaning
// "no endorsement needed, confirms as soon as Requirements are met" —
// so only a missing or negative value is rejected here.
function requireEndorsementFields(openness: string, browsePeriodEnd: Date | null, endorsementThreshold: number | null) {
  if (openness !== "community_endorsed") return;
  if (!browsePeriodEnd) {
    throw new AppError("community_endorsed tasks need a browsePeriodEnd");
  }
  if (endorsementThreshold === null || endorsementThreshold < 0) {
    throw new AppError("community_endorsed tasks need a non-negative endorsementThreshold");
  }
}

// Helper: validate that a cycleId (if provided) belongs to the actor's community.
// Returns the cycle row when cycleId is non-null, otherwise returns null.
async function validateCycleBelongsToCommunity(
  actor: Member,
  cycleId: string | null | undefined,
  executor: DbOrTx = db,
): Promise<{ id: string } | null> {
  if (!cycleId) return null;
  const [cycleRow] = await executor
    .select({ id: cycle.id })
    .from(cycle)
    .where(and(eq(cycle.id, cycleId), eq(cycle.communityId, actor.communityId)));
  if (!cycleRow) {
    throw new NotFoundError("Event not found in your community");
  }
  return cycleRow;
}

// Helper: validate that a phaseId (if provided) belongs to the resulting cycle.
async function validatePhaseBelongsToCycle(
  actor: Member,
  cycleId: string | null,
  phaseId: string | null | undefined,
  executor: DbOrTx = db,
): Promise<void> {
  if (!phaseId) return;
  const [phaseRow] = await executor
    .select({ cycleId: phase.cycleId })
    .from(phase)
    .where(eq(phase.id, phaseId));
  if (!phaseRow) {
    throw new NotFoundError("Phase not found");
  }
  if (phaseRow.cycleId !== cycleId) {
    throw new AppError("Phase does not belong to the task's event");
  }
}

// Options for the write functions that curation gates
// (docs/plans/permissions-overhaul-plan.md §3). `skipCurationGate` is for
// callers that have already authorized the write by their own, narrower
// rule, and must say so: a holder splitting a subtask off their own task,
// a poll organizer's two auto-created tasks, the system-made accompaniment
// task, a proposal activation that was just checked with requireCuratorFor.
// Never pass it from a route or a form handler.
//
// `viaTokenId` and `executor` are for the MCP layer and the functions that
// compose these writes (docs/plans/mcp-interface-plan.md §5.3, D4); like
// `skipCurationGate` they are never a field of a zod input, so no request body
// can set them. `viaTokenId` is the connected-agent token the write came
// through: createTask stamps it on the task. `executor` is the transaction to
// write in (and to read in: a task made earlier in the same uncommitted
// transaction is invisible to any other connection); the default is the global
// connection, so every existing caller is unchanged.
export interface TaskWriteOptions {
  skipCurationGate?: boolean;
  viaTokenId?: string;
  executor?: DbOrTx;
}

// createdByMemberId defaults to the actor — the one exception is
// activating a proposal, where the task should credit whoever originally
// proposed it, not whoever happened to activate it (see
// src/lib/proposals/crud.ts).
//
// Creating a task directly is a curation act (plan §2.1): anyone can still
// *propose* one, but putting it straight on the board needs curation over
// the branch and event it lands in.
export async function createTask(
  actor: Member,
  input: CreateTaskInput,
  createdByMemberId?: string,
  options: TaskWriteOptions = {},
) {
  const executor = options.executor ?? db;
  const [branchRow] = await executor
    .select()
    .from(branch)
    .where(and(eq(branch.id, input.branchId), eq(branch.communityId, actor.communityId)));
  if (!branchRow) {
    throw new NotFoundError("Branch not found in your community");
  }

  await validateCycleBelongsToCommunity(actor, input.cycleId, executor);
  await validatePhaseBelongsToCycle(actor, input.cycleId ?? null, input.phaseId, executor);

  if (!options.skipCurationGate) {
    await requireCuratorFor(actor, { branchId: input.branchId, cycleId: input.cycleId ?? null });
  }

  const openness = input.openness ?? "request";
  const browsePeriodEnd = input.browsePeriodEnd ? new Date(input.browsePeriodEnd) : null;
  const endorsementThreshold = input.endorsementThreshold ?? null;
  requireEndorsementFields(openness, browsePeriodEnd, endorsementThreshold);

  // Uncapped by default for community_endorsed — "however many
  // candidates clear the bar, that's how many Admins the Community has
  // this cycle" (see docs/spec.md's "Endorsement-gated tasks"). A
  // Community that wants a hard cap can still set one explicitly.
  const capacity =
    input.capacity !== undefined ? input.capacity : openness === "community_endorsed" ? null : 1;

  const [created] = await executor
    .insert(task)
    .values({
      communityId: actor.communityId,
      branchId: input.branchId,
      cycleId: input.cycleId ?? null,
      phaseId: input.phaseId ?? null,
      parentTaskId: input.parentTaskId ?? null,
      title: input.title,
      description: input.description ?? "",
      tags: input.tags ?? [],
      effort: input.effort,
      effortMagnitude: input.effortMagnitude,
      capacity,
      openness,
      endorsementThreshold,
      critical: input.critical ?? false,
      browsePeriodEnd,
      createdBy: createdByMemberId ?? actor.id,
      createdViaTokenId: options.viaTokenId ?? null,
    })
    .returning();

  return created;
}

// The board's own cycle-scope filter (docs/plans/development-plan.md's
// Phase 67) — a richer alternative to the plain `cycleId` exact-match
// filter above, since the board needs to match *several* cycles at
// once (the switcher's aggregate state) and always union in cycle-less
// tasks unless explicitly hidden. Kept distinct from `cycleId` rather
// than folding into it, since that one's exact-match semantics are
// still exactly what a future single-cycle-only caller would want.
export type CycleScopeFilter = { cycleIds: string[]; hideCycleless?: boolean };

export async function listTasks(
  actor: Member,
  filters: { branchId?: string; status?: string; cycleId?: string; tag?: string; cycleScope?: CycleScopeFilter } = {},
) {
  const conditions = [eq(task.communityId, actor.communityId)];
  if (filters.branchId) conditions.push(eq(task.branchId, filters.branchId));
  if (filters.cycleId) conditions.push(eq(task.cycleId, filters.cycleId));
  if (filters.status) {
    conditions.push(eq(task.status, filters.status as (typeof task.status.enumValues)[number]));
  }
  // "cluster tasks (e.g. 'all pre-launch Fruit tasks')" — see
  // docs/spec.md's Coordination mechanics: bulk task selection. Reuses
  // Task.tags as the clustering mechanism rather than inventing a new
  // TaskCluster entity — a "cluster" is just "every task carrying this tag."
  if (filters.tag) conditions.push(arrayContains(task.tags, [filters.tag]));
  if (filters.cycleScope) {
    const { cycleIds, hideCycleless } = filters.cycleScope;
    const scopeParts = [];
    if (cycleIds.length > 0) scopeParts.push(inArray(task.cycleId, cycleIds));
    if (!hideCycleless) scopeParts.push(isNull(task.cycleId));
    // Both empty (no cycles in scope, and cycle-less hidden too) means
    // nothing can match — an early return rather than an empty OR,
    // which drizzle-orm doesn't accept.
    if (scopeParts.length === 0) return [];
    conditions.push(or(...scopeParts)!);
  }

  const rows = await db
    .select()
    .from(task)
    .where(and(...conditions))
    .orderBy(task.title);

  // A flag still private to a task's holders reads as no flag to anyone else
  // (docs/plans/task-flagging-plan.md F3), so what the board filters, counts
  // and colours by is already what this member may see.
  const privateIds = rows.filter(isPrivateToHolders).map((t) => t.id);
  if (privateIds.length === 0) return rows;
  const mine = await db
    .select({ taskId: taskAssignment.taskId })
    .from(taskAssignment)
    .where(
      and(
        eq(taskAssignment.memberId, actor.id),
        eq(taskAssignment.isShadow, false),
        inArray(taskAssignment.taskId, privateIds),
      ),
    );
  const held = new Set(mine.map((a) => a.taskId));
  return rows.map((t) => visibleAttention(t, held.has(t.id)));
}

// The distinct tags in use across the community's tasks, for the
// board's tag-filter dropdown — see listTasks()'s tag filter.
export async function listDistinctTags(actor: Member) {
  const rows = await db
    .select({ tags: task.tags })
    .from(task)
    .where(eq(task.communityId, actor.communityId));
  return [...new Set(rows.flatMap((r) => r.tags))].sort();
}

// Board-shaped: each task comes back with who currently holds it, for
// rendering "Claimed by ..." and deciding which action buttons to show.
// sortByFit (docs/plans/development-plan.md's Phase 50) is opt-in — computing
// a fit score touches every requirement's countEligibleMembers, real
// extra cost not worth paying on every ordinary board load, so it's
// only actually run when a member has chosen to sort by it. groupCoverage
// (the always-visible "not yet covered" line) is cheap by comparison —
// computed unconditionally, same as unmetRequirements already is.
export async function listTasksWithAssignments(
  actor: Member,
  filters: {
    branchId?: string;
    status?: string;
    cycleId?: string;
    tag?: string;
    sortByFit?: boolean;
    cycleScope?: CycleScopeFilter;
  } = {},
) {
  const tasks = await listTasks(actor, filters);
  if (tasks.length === 0) {
    return [];
  }

  const assignments = await db
    .select({
      taskId: taskAssignment.taskId,
      memberId: taskAssignment.memberId,
      memberName: member.name,
      avatarColor: member.avatarColor,
      avatarEmoji: member.avatarEmoji,
      isShadow: taskAssignment.isShadow,
      isOutgoing: taskAssignment.isOutgoing,
      confirmationLapsedAt: taskAssignment.confirmationLapsedAt,
      displacedAt: taskAssignment.displacedAt,
    })
    .from(taskAssignment)
    .innerJoin(member, eq(taskAssignment.memberId, member.id))
    .where(
      inArray(
        taskAssignment.taskId,
        tasks.map((t) => t.id),
      ),
    );

  const assignmentsByTask = new Map<string, typeof assignments>();
  for (const a of assignments) {
    const list = assignmentsByTask.get(a.taskId) ?? [];
    list.push(a);
    assignmentsByTask.set(a.taskId, list);
  }

  const allRequirements = await db
    .select()
    .from(requirement)
    .where(
      inArray(
        requirement.taskId,
        tasks.map((t) => t.id),
      ),
    );
  const requirementsByTask = new Map<string, typeof allRequirements>();
  for (const r of allRequirements) {
    const list = requirementsByTask.get(r.taskId) ?? [];
    list.push(r);
    requirementsByTask.set(r.taskId, list);
  }

  // The board's "deadline" (docs/spec.md's Views: "sort by phase/
  // deadline") — each task's own isDeadline-flagged milestone if it has
  // one, else its Phase's own end date (see getTaskDeadline). Both
  // batch-fetched here, same shape as assignments/requirements above,
  // rather than one query per task.
  const deadlineMilestones = await db
    .select()
    .from(taskMilestone)
    .where(and(inArray(taskMilestone.taskId, tasks.map((t) => t.id)), eq(taskMilestone.isDeadline, true)));
  const deadlineMilestoneByTask = new Map(deadlineMilestones.map((m) => [m.taskId, m]));

  const phaseIds = [...new Set(tasks.map((t) => t.phaseId).filter((id): id is string => id !== null))];
  const phaseEndDateById = new Map(
    phaseIds.length === 0
      ? []
      : (await db.select({ id: phase.id, endDate: phase.endDate }).from(phase).where(inArray(phase.id, phaseIds))).map(
          (p) => [p.id, p.endDate] as const,
        ),
  );

  const withRequirements = await Promise.all(
    tasks.map(async (t) => {
      const taskRequirements = requirementsByTask.get(t.id) ?? [];
      const groupCoverage = await getGroupCoverageStatus(db, t.id, taskRequirements);
      const fitScore = filters.sortByFit
        ? await computeRequirementFitScore(db, actor, taskRequirements, groupCoverage)
        : 0;
      const deadlineDate = await getTaskDeadline(
        t,
        deadlineMilestoneByTask.get(t.id) ?? null,
        (t.phaseId && phaseEndDateById.get(t.phaseId)) || null,
      );
      return {
        ...t,
        assignments: assignmentsByTask.get(t.id) ?? [],
        requirements: taskRequirements,
        unmetRequirements: requirementsByTask.has(t.id) ? await getUnmetRequirements(db, actor, t.id) : [],
        groupCoverage,
        fitScore,
        deadlineDate,
      };
    }),
  );

  // Sort dimension, not a filter — "surfacing, not deciding" (Phase
  // 50's own resolved framing). A member opting into this sees the
  // same task list, just reordered toward what fits them; nothing is
  // hidden. Array.sort is stable (ES2019+), so ties keep listTasks'
  // own title-alphabetical order.
  if (filters.sortByFit) {
    withRequirements.sort((a, b) => b.fitScore - a.fitScore);
  }

  return withRequirements;
}

export async function getTask(actor: Member, taskId: string, executor: DbOrTx = db) {
  const [row] = await executor
    .select()
    .from(task)
    .where(and(eq(task.id, taskId), eq(task.communityId, actor.communityId)));
  if (!row) {
    throw new NotFoundError("Task not found");
  }

  const assignments = await executor
    .select()
    .from(taskAssignment)
    .where(eq(taskAssignment.taskId, taskId));

  const holds = assignments.some((a) => a.memberId === actor.id && !a.isShadow);
  return { ...visibleAttention(row, holds), assignments };
}

// The fields only a curator may change (plan §2.1): placement (branch,
// event, phase), criticality, and the openness ladder with its threshold
// and browse window. Compared against the stored row so resubmitting an
// unchanged value is not a change.
function changesStructure(
  existing: typeof task.$inferSelect,
  input: UpdateTaskInput,
  resulting: { cycleId: string | null; phaseId: string | null; browsePeriodEnd: Date | null },
): boolean {
  if (input.branchId !== undefined && input.branchId !== existing.branchId) return true;
  if (resulting.cycleId !== existing.cycleId) return true;
  if (resulting.phaseId !== existing.phaseId) return true;
  if (input.critical !== undefined && input.critical !== existing.critical) return true;
  if (input.openness !== undefined && input.openness !== existing.openness) return true;
  if (
    input.endorsementThreshold !== undefined &&
    input.endorsementThreshold !== existing.endorsementThreshold
  ) {
    return true;
  }
  if (input.browsePeriodEnd !== undefined) {
    const before = existing.browsePeriodEnd?.getTime() ?? null;
    const after = resulting.browsePeriodEnd?.getTime() ?? null;
    if (before !== after) return true;
  }
  return false;
}

// Whether the edit changes any content field (title, description, tags,
// effort, magnitude, capacity). Compared against the stored row, like
// changesStructure, so resubmitting an unchanged value is not an edit.
function changesContent(existing: typeof task.$inferSelect, input: UpdateTaskInput): boolean {
  if (input.title !== undefined && input.title !== existing.title) return true;
  if (input.description !== undefined && input.description !== existing.description) return true;
  if (input.tags !== undefined && JSON.stringify(input.tags) !== JSON.stringify(existing.tags)) return true;
  if (input.effort !== undefined && input.effort !== existing.effort) return true;
  if (
    input.effortMagnitude !== undefined &&
    JSON.stringify(input.effortMagnitude) !== JSON.stringify(existing.effortMagnitude)
  ) {
    return true;
  }
  if (input.capacity !== undefined && input.capacity !== existing.capacity) return true;
  return false;
}

// The whole read-check-write runs in one transaction with the task row locked
// (FOR UPDATE), after the same advisory lock the grant writers take, so a
// concurrent move or claim cannot change the placement or holders between the
// curation check and the write (security review L2). Lock order is advisory
// then row, the same as addPermissionGrant.
//
// `options.viaTokenId` is the connected-agent token the edit came through, if it
// did (D4): the structural rows it writes carry it, and the holders' notice says
// the change was made through an agent.
export async function updateTask(
  actor: Member,
  taskId: string,
  input: UpdateTaskInput,
  options: { viaTokenId?: string } = {},
) {
  const pending: { changes: TaskFieldChange[] } = { changes: [] };
  const updated = await updateTaskInTx(actor, taskId, input, pending, options.viaTokenId);
  // One notice for the whole edit, after it has committed (permissions
  // overhaul §2.5): holders can push back, and never hear it once per field.
  if (pending.changes.length > 0) {
    const labels = pending.changes.map((c) => describeFieldChange(c));
    await notifyTaskHolders(actor, { id: updated.id, title: updated.title }, `changed this task: ${labels.join("; ")}`, {
      viaAgent: options.viaTokenId !== undefined,
    });
  }
  return updated;
}

async function updateTaskInTx(
  actor: Member,
  taskId: string,
  input: UpdateTaskInput,
  pending: { changes: TaskFieldChange[] },
  viaTokenId?: string,
) {
  return db.transaction(async (tx) => {
    await lockPermissionGrantTask(tx, taskId);
    const [existing] = await tx
      .select()
      .from(task)
      .where(and(eq(task.id, taskId), eq(task.communityId, actor.communityId)))
      .for("update");
    if (!existing) {
      throw new NotFoundError("Task not found");
    }
    // A connected agent never changes a task that carries a grant (D7), decided
    // here, under the task's grant lock taken above, so a grant attached while
    // the edit is in flight cannot slip past a check made beforehand.
    if (viaTokenId !== undefined) await refuseAgentGrantEdit(tx, actor.communityId, [taskId]);

    if (input.branchId && input.branchId !== existing.branchId) {
      const [branchRow] = await tx
        .select()
        .from(branch)
        .where(and(eq(branch.id, input.branchId), eq(branch.communityId, actor.communityId)));
      if (!branchRow) {
        throw new NotFoundError("Branch not found in your community");
      }
    }

    // A task's phase must belong to the cycle it ends up in — moving a
    // task to another cycle (or clearing its cycle) while it still points
    // at a phase from the old cycle leaves it dangling. The task page's
    // Edit panel is one such path (its phase select lists the *current*
    // cycle's phases), but this guard lives here so the invariant holds
    // for every updater, REST PATCH included. When the cycle changes: an
    // unnamed phase is dropped, and a named phase that isn't in the new
    // cycle is dropped too. This runs BEFORE validation so the resulting
    // phase is used for validation.
    if (input.cycleId !== undefined && input.cycleId !== existing.cycleId) {
      if (input.phaseId === undefined) {
        input.phaseId = null;
      } else if (input.phaseId !== null) {
        const [phaseRow] = await tx
          .select({ phaseCycleId: phase.cycleId })
          .from(phase)
          .where(eq(phase.id, input.phaseId));
        if (!phaseRow || phaseRow.phaseCycleId !== input.cycleId) input.phaseId = null;
      }
    }

    const resultingCycleId = input.cycleId !== undefined ? input.cycleId : existing.cycleId;
    const resultingPhaseId = input.phaseId !== undefined ? input.phaseId : existing.phaseId;

    // Validate destination cycle and phase
    await validateCycleBelongsToCommunity(actor, resultingCycleId);
    await validatePhaseBelongsToCycle(actor, resultingCycleId, resultingPhaseId);

    // One open event at a time for admin (plan §2.7): a task that grants admin
    // cannot move into an open event while another open event already has an
    // admin-granting task.
    //
    // Moving an admin-granting task between events (or out of events, or into one)
    // is also what re-orders admin succession, so it takes a real admin, not just
    // curation, which many communities leave open to every member (review H1).
    if (resultingCycleId !== existing.cycleId) {
      const granted = await listModuleKeysGrantedByTask(actor.communityId, taskId);
      if (granted.has("admin")) {
        await requireAdmins(actor);
        if (resultingCycleId !== null) {
          await requireNoAdminInAnotherOpenEvent(tx, actor.communityId, taskId, resultingCycleId);
        }
      }
    }

    const resultingOpenness = input.openness ?? existing.openness;
    const resultingBrowsePeriodEnd =
      input.browsePeriodEnd !== undefined
        ? input.browsePeriodEnd
          ? new Date(input.browsePeriodEnd)
          : null
        : existing.browsePeriodEnd;
    const resultingThreshold =
      input.endorsementThreshold !== undefined
        ? input.endorsementThreshold
        : existing.endorsementThreshold;
    requireEndorsementFields(resultingOpenness, resultingBrowsePeriodEnd, resultingThreshold);

    // Structure is a curation act, and so is editing somebody else's task
    // (plan §2.1). Content (title, description, tags, effort, magnitude,
    // capacity) stays with the task's holders — a non-shadow holder can still
    // raise capacity to ask for help — and curators for its placement can
    // edit it too; open curation still means everyone. Capacity is a content
    // edit on purpose: raising it on a full task that carries a grant would
    // otherwise be a way for anyone to make room for themselves (review M1).
    // "Structural" means the value actually changes: the edit form resubmits
    // every field, and an unchanged one must not turn a holder's edit into a
    // curation request. A move needs curation over where the task is now AND
    // where it ends up — otherwise a Fruit curator could push a task out of
    // reach, or pull one in from a branch they do not shape.
    const resultingBranchId = input.branchId ?? existing.branchId;
    const structuralChange = changesStructure(existing, input, {
      cycleId: resultingCycleId,
      phaseId: resultingPhaseId,
      browsePeriodEnd: resultingBrowsePeriodEnd,
    });
    if (structuralChange) {
      await requireCuratorFor(
        actor,
        { branchId: existing.branchId, cycleId: existing.cycleId },
        { branchId: resultingBranchId, cycleId: resultingCycleId },
      );
    }
    if (changesContent(existing, input)) {
      const [holds] = await tx
        .select({ taskId: taskAssignment.taskId })
        .from(taskAssignment)
        .where(
          and(
            eq(taskAssignment.taskId, taskId),
            eq(taskAssignment.memberId, actor.id),
            eq(taskAssignment.isShadow, false),
          ),
        );
      if (!holds && !(await isCuratorFor(actor, { branchId: existing.branchId, cycleId: existing.cycleId }))) {
        throw new ForbiddenError("Only a holder of this task or a task curator can edit it");
      }
    }

    // Openness is an authority control, not a cosmetic field: which rung of the
    // approval ladder a permission-granting task sits on is what decides who can
    // take the role. The cycle move above is guarded for exactly that reason, and
    // openness was not — so `PATCH /api/tasks/[id]` (which takes the whole
    // updateTaskInput behind requireWriteMember, i.e. any member) could retune
    // the ladder on someone else's task.
    //
    // Which rung a task sits on is the community's choice, including for a task
    // that grants Admins: requireAdmins counts any holder of an admin-granting
    // task whatever its openness, so changing it never strips anyone's access.
    // It still needs requireAdmins while the task carries a grant, because it
    // changes who can take that role.
    const opennessIsChanging =
      input.openness !== undefined && input.openness !== existing.openness;
    if (opennessIsChanging) {
      const grantedModules = await listModuleKeysGrantedByTask(actor.communityId, taskId);
      if (grantedModules.size > 0) {
        await requireAdmins(actor);
      }
    }

    const [updated] = await tx
      .update(task)
      .set({
        ...(input.branchId !== undefined && { branchId: input.branchId }),
        ...(input.cycleId !== undefined && { cycleId: input.cycleId }),
        ...(input.phaseId !== undefined && { phaseId: input.phaseId }),
        ...(input.title !== undefined && { title: input.title }),
        ...(input.description !== undefined && { description: input.description }),
        ...(input.tags !== undefined && { tags: input.tags }),
        ...(input.effort !== undefined && { effort: input.effort }),
        ...(input.effortMagnitude !== undefined && { effortMagnitude: input.effortMagnitude }),
        ...(input.capacity !== undefined && { capacity: input.capacity }),
        ...(input.openness !== undefined && { openness: input.openness }),
        ...(input.endorsementThreshold !== undefined && {
          endorsementThreshold: input.endorsementThreshold,
        }),
        ...(input.critical !== undefined && { critical: input.critical }),
        ...(input.browsePeriodEnd !== undefined && {
          browsePeriodEnd: input.browsePeriodEnd ? new Date(input.browsePeriodEnd) : null,
        }),
      })
      .where(eq(task.id, taskId))
      .returning();

    if (structuralChange) {
      const changes = await describeStructuralChanges(tx, existing, updated);
      await recordTaskStructureChange(tx, actor, { id: updated.id, title: updated.title }, changes, viaTokenId);
      pending.changes = changes;
    }

    return updated;
  });
}

// What a structural edit changed, as readable old/new text (names, not ids),
// from the stored row before and after.
async function describeStructuralChanges(
  tx: Tx,
  before: typeof task.$inferSelect,
  after: typeof task.$inferSelect,
): Promise<TaskFieldChange[]> {
  const out: TaskFieldChange[] = [];
  const push = (field: TaskFieldChange["field"], oldValue: string | null, newValue: string | null) => {
    if (oldValue !== newValue) out.push({ field, action: "updated", oldValue, newValue });
  };
  const nameOf = async (table: typeof branch | typeof cycle | typeof phase, id: string | null) => {
    if (!id) return null;
    const [row] = await tx.select({ name: table.name }).from(table).where(eq(table.id, id));
    return row?.name ?? null;
  };
  if (before.branchId !== after.branchId) {
    push("branch", await nameOf(branch, before.branchId), await nameOf(branch, after.branchId));
  }
  if (before.cycleId !== after.cycleId) {
    push("event", await nameOf(cycle, before.cycleId), await nameOf(cycle, after.cycleId));
  }
  if (before.phaseId !== after.phaseId) {
    push("phase", await nameOf(phase, before.phaseId), await nameOf(phase, after.phaseId));
  }
  push("critical", before.critical ? "yes" : "no", after.critical ? "yes" : "no");
  push("openness", before.openness, after.openness);
  push(
    "endorsementThreshold",
    before.endorsementThreshold === null ? null : String(before.endorsementThreshold),
    after.endorsementThreshold === null ? null : String(after.endorsementThreshold),
  );
  push("browsePeriodEnd", before.browsePeriodEnd?.toISOString() ?? null, after.browsePeriodEnd?.toISOString() ?? null);
  return out;
}

// Conservative on purpose: this domain treats tasks as durable records
// (see docs/spec.md — nothing in the lifecycle actually deletes a task,
// only claims/releases/finishes it), so delete only allows removing a
// task nobody has ever claimed and nothing else references.
//
// The ownership and unclaimed check, the grant and dependency checks and the
// delete all run in one transaction with the task row locked FOR UPDATE: a
// claim landing between a check made outside it and the delete would
// otherwise have its assignment, milestones and notes deleted with the task
// (security review M5). A claim takes the same row lock, so it either commits
// first (and the creator's own-unclaimed check then fails) or waits.
export async function deleteTask(actor: Member, taskId: string) {
  try {
    await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(task)
        .where(and(eq(task.id, taskId), eq(task.communityId, actor.communityId)))
        .for("update");
      if (!existing) {
        throw new NotFoundError("Task not found");
      }
      // Plan §2.1: a creator can still delete their own unclaimed task; anyone
      // else needs curation over where it sits, and a curator can delete a
      // claimed one too. Only *real* curation counts here, never the open
      // default (isRealCuratorFor): until now only the creator of an unclaimed
      // task could delete it, and curation shipping open must not hand every
      // member the power to delete other people's — or claimed — tasks.
      const ownUnclaimed = existing.createdBy === actor.id && existing.status === "unclaimed";
      if (!ownUnclaimed) {
        const curator = await isRealCuratorFor(actor, { branchId: existing.branchId, cycleId: existing.cycleId });
        if (!curator) {
          throw new ForbiddenError(
            existing.createdBy === actor.id
              ? "Only a task curator can delete a task that has been claimed"
              : "Only the task's creator or a task curator can delete it",
          );
        }
      }

      // Authority is never deleted by accident: a task that grants a permission
      // is a role, and removing the grant is its own (admin-gated) decision. The
      // grant row has always blocked this through its foreign key; say so.
      const [grants] = await tx
        .select({ id: permissionGrant.id })
        .from(permissionGrant)
        .where(eq(permissionGrant.taskId, taskId))
        .limit(1);
      if (grants) {
        throw new ConflictError("This task carries a permission grant — remove the grant before deleting it");
      }

      const [referencedBy] = await tx
        .select({ id: task.id })
        .from(task)
        .where(or(eq(task.parentTaskId, taskId), eq(task.clonedFromTaskId, taskId)))
        .limit(1);
      if (referencedBy) {
        throw new ConflictError("Another task references this one and would be orphaned");
      }

      const [dependedOn] = await tx
        .select({ taskId: taskDependency.taskId })
        .from(taskDependency)
        .where(eq(taskDependency.dependsOnTaskId, taskId))
        .limit(1);
      if (dependedOn) {
        throw new ConflictError("Another task depends on this one");
      }

      // A claimed task has rows hanging off it that an unclaimed one does not
      // (holders, milestones, notes, join requests...). Own rows go with it;
      // soft references from history and planning are cleared rather than
      // blocking; anything that still points here (a Q&A, an accompaniment, a
      // sensitive-field rule) stops the delete with a plain message instead of
      // a database error.
      for (const t of [
        taskAssignment,
        taskMilestone,
        requirement,
        taskComment,
        taskWikiRevision,
        taskResource,
        taskJoinRequest,
        taskNomination,
        taskSignal,
        coordinatorPing,
        browseInterest,
        taskAxisValue,
        // Objections and their one-off rounds (plan §2.8): the objections point at
        // the round, so they go first.
        grantPause,
        holderObjection,
        objectionRound,
      ]) {
        await tx.delete(t).where(eq(t.taskId, taskId));
      }
      await tx.delete(taskDependency).where(eq(taskDependency.taskId, taskId));
      await tx.update(engagementEvent).set({ taskId: null }).where(eq(engagementEvent.taskId, taskId));
      await tx.update(taskProposal).set({ activatedTaskId: null }).where(eq(taskProposal.activatedTaskId, taskId));
      await tx.update(shiftSeries).set({ sourceTaskId: null }).where(eq(shiftSeries.sourceTaskId, taskId));
      await tx.update(placement).set({ linkedTaskId: null }).where(eq(placement.linkedTaskId, taskId));
      await tx.delete(task).where(eq(task.id, taskId));
    });
  } catch (err) {
    const pgCode = (err as { code?: string; cause?: { code?: string } }).code ?? (err as { cause?: { code?: string } }).cause?.code;
    if (pgCode === "23503") {
      throw new ConflictError("Something else still refers to this task, so it cannot be deleted");
    }
    throw err;
  }
}

// A narrow, standalone mutation for a task's suggestions — the same table
// proposal activation, cycle cloning and recruitment already populate.
//
// It was originally here for the self-assign check's "suggest a person
// instead" option, and that button was removed: it wrote this column and
// nothing in the app read it back, so a coordinator's suggestion told
// nobody anything. What makes the column meaningful now is that the
// Coordination view reads it (listPendingSuggestions) — a proposer
// naming someone on /propose gets their name in front of the coordinator
// once the task exists. Kept as a function because a caller with only a
// memberId in hand has no narrower way to record that, even though no
// Server Action currently calls it: the suggestion arrives by proposal
// activation, and the coordination response to it is a real nomination
// (nominateForTask), not a second write to the same column.
export async function suggestMemberForTask(actor: Member, taskId: string, memberId: string) {
  const [existing] = await db
    .select({ id: task.id })
    .from(task)
    .where(and(eq(task.id, taskId), eq(task.communityId, actor.communityId)));
  if (!existing) {
    throw new NotFoundError("Task not found");
  }

  const [targetMember] = await db
    .select({ id: member.id })
    .from(member)
    .where(and(eq(member.id, memberId), membersOf(actor.communityId)));
  if (!targetMember) {
    throw new NotFoundError("Member not found in your community");
  }

  await addSuggestions(db, [{ taskId, memberId, reason: "suggested" }]);
  const [updated] = await db.select().from(task).where(eq(task.id, taskId));
  return updated;
}
