import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { branch, cycle, phase, task, tier } from "@/db/schema";
import { AppError, ForbiddenError } from "@/lib/errors";
import { createTaskInput, getTask, updateTaskInput } from "@/lib/tasks/crud";
import { addTaskDependency, addTaskDependencyInput, removeTaskDependency } from "@/lib/tasks/dependencies";
import { createTaskMilestone, createTaskMilestoneInput } from "@/lib/tasks/milestones";
import { createRequirement, createRequirementInput } from "@/lib/tasks/requirements";
import { splitSubtaskInput } from "@/lib/tasks/subtasks";
import { authorCreateTask, authorSplitSubtask, authorUpdateTask } from "@/lib/tasks/agent-authoring";
import type { AgentContext } from "../auth";
import { resolveNamed, taskUrl } from "../reads/tasks";

// docs/plans/mcp-interface-plan.md §5.1 and §9 S4b: the single-edit task tools.
// Each is the shape propose_task has: names to ids, the zod input the app uses,
// one call into the lib with `viaTokenId: ctx.token.id`, and a result that says
// where a person can see it. Who may do each is decided by the lib function (the
// curation gate, holder-or-curator, the lot), exactly as for the web UI (D1);
// nothing here is a second copy of a rule. Not offered to an agent: openness and
// endorsement (the approval ladder), the parent of a task other than by
// split_subtask, and permission grants (D7).

type Effort = "one_off" | "ongoing" | "owns_a_thing";
type Duration = "under_hour" | "few_hours" | "half_day" | "multi_day";

const taskResult = (t: { id: string; title: string }) => ({ id: t.id, title: t.title, url: taskUrl(t.id), via_agent: true });

function magnitudeFor(effort: Effort, duration: Duration | undefined, hours: number | undefined): Record<string, unknown> {
  if (effort === "one_off") return { duration: duration ?? "few_hours" };
  if (hours === undefined) throw new AppError("An ongoing or owns_a_thing task needs hours_per_week");
  return { hours_per_week: hours };
}

async function namedPlacement(ctx: AgentContext, args: { branch?: string; event?: string | null; phase?: string | null }, fallbackEventId: string | null = null) {
  const communityId = ctx.member.communityId;
  const out: { branchId?: string; cycleId?: string | null; phaseId?: string | null } = {};
  if (args.branch) {
    const rows = await db.select({ id: branch.id, name: branch.name }).from(branch).where(eq(branch.communityId, communityId));
    out.branchId = resolveNamed("branch", args.branch, rows).id;
  }
  if (args.event === null) out.cycleId = null;
  else if (args.event) {
    const rows = await db.select({ id: cycle.id, name: cycle.name }).from(cycle).where(eq(cycle.communityId, communityId));
    out.cycleId = resolveNamed("event", args.event, rows).id;
  }
  if (args.phase === null) out.phaseId = null;
  else if (args.phase) {
    const eventId = out.cycleId === undefined ? fallbackEventId : out.cycleId;
    if (!eventId) throw new AppError("A phase belongs to an event. Name the event too.");
    const rows = await db.select({ id: phase.id, name: phase.name }).from(phase).where(eq(phase.cycleId, eventId));
    out.phaseId = resolveNamed("phase", args.phase, rows).id;
  }
  return out;
}

export type CreateTaskArgs = {
  title: string;
  description?: string;
  branch: string;
  event?: string;
  phase?: string;
  effort: Effort;
  duration?: Duration;
  hours_per_week?: number;
  tags?: string[];
  capacity?: number;
  critical?: boolean;
  idempotency_key?: string;
};

export async function createTaskForAgent(ctx: AgentContext, args: CreateTaskArgs) {
  const placement = await namedPlacement(ctx, args);
  const input = createTaskInput.parse({
    title: args.title,
    description: args.description,
    branchId: placement.branchId,
    cycleId: placement.cycleId ?? null,
    phaseId: placement.phaseId ?? null,
    tags: args.tags,
    effort: args.effort,
    effortMagnitude: magnitudeFor(args.effort, args.duration, args.hours_per_week),
    capacity: args.capacity,
    critical: args.critical,
  });
  try {
    const { replayed, task: created } = await authorCreateTask(ctx.member, input, {
      viaTokenId: ctx.token.id,
      callId: ctx.callId,
      tool: "create_task",
      idempotencyKey: args.idempotency_key,
    });
    return {
      task: taskResult(created),
      ...(replayed ? { replayed: true, note: "This idempotency_key was already used: this is the task the first call made. Nothing new was created." } : {}),
    };
  } catch (err) {
    // The one way for a member who does not curate here to put a task forward.
    if (err instanceof ForbiddenError && /curat/i.test(err.message)) {
      throw new ForbiddenError(`${err.message} Use propose_task to put the idea in the review queue instead.`);
    }
    throw err;
  }
}

export type UpdateTaskArgs = {
  task_id: string;
  title?: string;
  description?: string;
  branch?: string;
  event?: string | null;
  phase?: string | null;
  effort?: Effort;
  duration?: Duration;
  hours_per_week?: number;
  tags?: string[];
  capacity?: number;
  critical?: boolean;
};

export async function updateTaskForAgent(ctx: AgentContext, args: UpdateTaskArgs) {
  const existing = await getTask(ctx.member, args.task_id);
  const placement = await namedPlacement(ctx, args, existing.cycleId);
  if (!args.effort && (args.duration || args.hours_per_week !== undefined)) {
    throw new AppError("Say which effort it is (one_off, ongoing or owns_a_thing) to change its duration or hours per week");
  }
  const input = updateTaskInput.parse({
    ...placement,
    title: args.title,
    description: args.description,
    tags: args.tags,
    effort: args.effort,
    effortMagnitude: args.effort ? magnitudeFor(args.effort, args.duration, args.hours_per_week) : undefined,
    capacity: args.capacity,
    critical: args.critical,
  });
  if (Object.values(input).every((v) => v === undefined)) throw new AppError("Nothing to change: give at least one field to update");
  const updated = await authorUpdateTask(ctx.member, args.task_id, input, { viaTokenId: ctx.token.id });
  return { task: taskResult(updated) };
}

export type AddRequirementArgs = {
  task_id: string;
  type: "tier" | "language" | "completed_task" | "custom";
  mode?: "individual_gate" | "group_coverage" | "soft_priority";
  tier?: string;
  language?: string;
  completed_task_id?: string;
  flag?: string;
};

export async function addRequirementForAgent(ctx: AgentContext, args: AddRequirementArgs) {
  const value: Record<string, string> = {};
  if (args.type === "tier") {
    if (!args.tier) throw new AppError("A tier requirement needs `tier`, the tier's name");
    const rows = await db.select({ id: tier.id, name: tier.name }).from(tier).where(eq(tier.communityId, ctx.member.communityId));
    value.tierId = resolveNamed("tier", args.tier, rows).id;
  } else if (args.type === "language") {
    if (!args.language) throw new AppError("A language requirement needs `language`");
    value.language = args.language;
  } else if (args.type === "completed_task") {
    if (!args.completed_task_id) throw new AppError("A completed_task requirement needs `completed_task_id`");
    const [found] = await db
      .select({ id: task.id })
      .from(task)
      .where(and(eq(task.id, args.completed_task_id), eq(task.communityId, ctx.member.communityId)));
    if (!found) throw new AppError("completed_task_id is not a task in this community", 404);
    value.taskId = found.id;
  } else {
    if (!args.flag) throw new AppError("A custom requirement needs `flag`");
    value.flag = args.flag;
  }
  const input = createRequirementInput.parse({ type: args.type, mode: args.mode, value });
  const created = await createRequirement(ctx.member, args.task_id, input, { viaTokenId: ctx.token.id });
  return {
    requirement: { id: created.id, task_id: args.task_id, type: created.type, mode: created.mode, via_agent: true },
    task_url: taskUrl(args.task_id),
    note: "The task's holders were told. A requirement decides who can take the task, so check it is what you meant.",
  };
}

export type DependencyArgs = { task_id: string; depends_on_task_id: string };

export async function addDependencyForAgent(ctx: AgentContext, args: DependencyArgs) {
  const input = addTaskDependencyInput.parse({ dependsOnTaskId: args.depends_on_task_id });
  await addTaskDependency(ctx.member, args.task_id, input.dependsOnTaskId, { viaTokenId: ctx.token.id });
  return { dependency: { task_id: args.task_id, depends_on_task_id: args.depends_on_task_id, via_agent: true }, task_url: taskUrl(args.task_id) };
}

export async function removeDependencyForAgent(ctx: AgentContext, args: DependencyArgs) {
  const input = addTaskDependencyInput.parse({ dependsOnTaskId: args.depends_on_task_id });
  await removeTaskDependency(ctx.member, args.task_id, input.dependsOnTaskId, { viaTokenId: ctx.token.id });
  return { removed: { task_id: args.task_id, depends_on_task_id: args.depends_on_task_id, via_agent: true }, task_url: taskUrl(args.task_id) };
}

export type AddMilestoneArgs = {
  task_id: string;
  label: string;
  date: string;
  is_deadline?: boolean;
  relative_to?: "event" | "phase";
  phase?: string;
  basis?: "start" | "end" | "between";
  offset_days?: number;
};

export async function addMilestoneForAgent(ctx: AgentContext, args: AddMilestoneArgs) {
  let date: Record<string, unknown> = { type: "absolute", date: args.date };
  if (args.relative_to) {
    let phaseId: string | null = null;
    if (args.relative_to === "phase") {
      if (!args.phase) throw new AppError("relative_to phase needs `phase`, the phase's name");
      const existing = await getTask(ctx.member, args.task_id);
      const resolved = await namedPlacement(ctx, { phase: args.phase }, existing.cycleId);
      phaseId = resolved.phaseId ?? null;
    }
    date = {
      type: "relative",
      date: args.date,
      parent: args.relative_to === "event" ? "cycle" : "phase",
      phaseId,
      basis: args.basis,
      value: args.offset_days,
    };
  } else if (args.basis || args.offset_days !== undefined || args.phase) {
    throw new AppError("basis, offset_days and phase only apply with relative_to");
  }
  const input = createTaskMilestoneInput.parse({ label: args.label, date, isDeadline: args.is_deadline });
  const created = await createTaskMilestone(ctx.member, args.task_id, input, { viaTokenId: ctx.token.id });
  return {
    milestone: { id: created.id, task_id: args.task_id, label: created.label, status: created.status, via_agent: true },
    task_url: taskUrl(args.task_id),
    ...(created.status === "pending" ? { note: "A holder of the task has to confirm this milestone before it counts." } : {}),
  };
}

export type SplitSubtaskArgs = {
  task_id: string;
  title: string;
  description?: string;
  effort: Effort;
  duration?: Duration;
  hours_per_week?: number;
  tags?: string[];
  capacity?: number;
};

export async function splitSubtaskForAgent(ctx: AgentContext, args: SplitSubtaskArgs) {
  const input = splitSubtaskInput.parse({
    title: args.title,
    description: args.description,
    tags: args.tags,
    effort: args.effort,
    effortMagnitude: magnitudeFor(args.effort, args.duration, args.hours_per_week),
    capacity: args.capacity,
  });
  const { task: created } = await authorSplitSubtask(ctx.member, args.task_id, input, {
    viaTokenId: ctx.token.id,
    tool: "split_subtask",
  });
  return { task: { ...taskResult(created), parent_task_id: args.task_id } };
}
