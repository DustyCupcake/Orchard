import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { branch, cycle, phase, task, tier } from "@/db/schema";
import { AppError, ForbiddenError } from "@/lib/errors";
import { createTaskInput, getTask, updateTaskInput } from "@/lib/tasks/crud";
import { addTaskDependency, addTaskDependencyInput, removeTaskDependency } from "@/lib/tasks/dependencies";
import { createTaskMilestone, createTaskMilestoneInput } from "@/lib/tasks/milestones";
import { createRequirement, createRequirementInput } from "@/lib/tasks/requirements";
import { splitSubtaskInput } from "@/lib/tasks/subtasks";
import { planTaskGraph, type PlanIssue, type PlanTaskDraft } from "@/lib/tasks/plan";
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

// ───────────────────────────────── plan_tasks ─────────────────────────────────
// docs/plans/mcp-interface-plan.md §5.2. Names to ids and the app's own zod
// inputs here; the checking, the authority and the one transaction are the lib's.

export type PlanTaskArgs = {
  ref: string;
  title: string;
  description?: string;
  branch?: string;
  phase?: string;
  parent?: string;
  effort: Effort;
  duration?: Duration;
  hours_per_week?: number;
  capacity?: number;
  openness?: "open" | "request" | "coordination_approved";
  critical?: boolean;
  tags?: string[];
  dependsOn?: string[];
  requirements?: Omit<AddRequirementArgs, "task_id">[];
  milestones?: {
    label: string;
    date: { type: "absolute" | "relative"; date: string; parent?: "event" | "phase"; phase?: string; basis?: "start" | "end" | "between"; value?: number };
    is_deadline?: boolean;
  }[];
};

export type PlanTasksArgs = { dry_run: boolean; event?: string; idempotency_key?: string; tasks: PlanTaskArgs[] };

// Stands in for the branch of a subtask, which takes its parent's, so that the
// app's own zod input for a task, which requires one, can parse the rest.
const NO_BRANCH = "00000000-0000-4000-8000-000000000000";

function describeError(err: unknown): string {
  if (err instanceof z.ZodError) return err.issues.map((x) => `${x.path.join(".") || "input"}: ${x.message}`).join("; ");
  return err instanceof Error ? err.message : "Invalid";
}

export async function planTasksForAgent(ctx: AgentContext, args: PlanTasksArgs) {
  const communityId = ctx.member.communityId;
  const issues: PlanIssue[] = [];

  const branches = await db.select({ id: branch.id, name: branch.name }).from(branch).where(eq(branch.communityId, communityId));
  const tiers = await db.select({ id: tier.id, name: tier.name }).from(tier).where(eq(tier.communityId, communityId));
  let cycleId: string | null = null;
  let phases: { id: string; name: string }[] = [];
  if (args.event) {
    const rows = await db.select({ id: cycle.id, name: cycle.name }).from(cycle).where(eq(cycle.communityId, communityId));
    try {
      cycleId = resolveNamed("event", args.event, rows).id;
      phases = await db.select({ id: phase.id, name: phase.name }).from(phase).where(eq(phase.cycleId, cycleId));
    } catch (err) {
      issues.push({ at: "event", message: describeError(err), kind: "invalid" });
    }
  }
  const phaseOf = (name: string) => {
    if (!cycleId) throw new AppError("A phase belongs to an event. Name the event for the plan.");
    return resolveNamed("phase", name, phases).id;
  };

  const tasks: PlanTaskDraft[] = args.tasks.map((t, i) => {
    try {
      const parsed = createTaskInput.parse({
        title: t.title,
        description: t.description,
        branchId: t.branch ? resolveNamed("branch", t.branch, branches).id : NO_BRANCH,
        tags: t.tags,
        effort: t.effort,
        effortMagnitude: magnitudeFor(t.effort, t.duration, t.hours_per_week),
        capacity: t.capacity,
        openness: t.openness,
        critical: t.critical,
      });
      const requirements = (t.requirements ?? []).map((r) => {
        const value: Record<string, string> = {};
        if (r.type === "tier") {
          if (!r.tier) throw new AppError("A tier requirement needs `tier`, the tier's name");
          value.tierId = resolveNamed("tier", r.tier, tiers).id;
        } else if (r.type === "language") {
          if (!r.language) throw new AppError("A language requirement needs `language`");
          value.language = r.language;
        } else if (r.type === "completed_task") {
          if (!r.completed_task_id) throw new AppError("A completed_task requirement needs `completed_task_id`");
          value.taskId = r.completed_task_id;
        } else {
          if (!r.flag) throw new AppError("A custom requirement needs `flag`");
          value.flag = r.flag;
        }
        return createRequirementInput.parse({ type: r.type, mode: r.mode, value });
      });
      const milestones = (t.milestones ?? []).map((m) =>
        createTaskMilestoneInput.parse({
          label: m.label,
          isDeadline: m.is_deadline,
          date:
            m.date.type === "absolute"
              ? { type: "absolute", date: m.date.date }
              : {
                  type: "relative",
                  date: m.date.date,
                  parent: m.date.parent === "phase" ? "phase" : "cycle",
                  phaseId: m.date.phase ? phaseOf(m.date.phase) : null,
                  basis: m.date.basis,
                  value: m.date.value,
                },
        }),
      );
      return {
        ref: t.ref,
        title: parsed.title,
        description: parsed.description,
        tags: parsed.tags,
        effort: parsed.effort,
        effortMagnitude: parsed.effortMagnitude,
        capacity: parsed.capacity,
        openness: parsed.openness,
        critical: parsed.critical,
        branchId: t.branch ? parsed.branchId : undefined,
        phaseId: t.phase ? phaseOf(t.phase) : undefined,
        parent: t.parent,
        dependsOn: t.dependsOn ?? [],
        requirements,
        milestones,
      };
    } catch (err) {
      issues.push({ at: `tasks[${i}] "${t.ref}"`, message: describeError(err), kind: "invalid" });
      return {
        ref: t.ref,
        title: t.title,
        effort: t.effort,
        effortMagnitude: {},
        parent: t.parent,
        dependsOn: t.dependsOn ?? [],
        requirements: [],
        milestones: [],
        unresolved: true,
      };
    }
  });

  try {
    const outcome = await planTaskGraph(
      ctx.member,
      { cycleId, tasks, issues },
      { dryRun: args.dry_run, viaTokenId: ctx.token.id, callId: ctx.callId, idempotencyKey: args.idempotency_key },
    );
    return {
      dry_run: outcome.dryRun,
      valid: outcome.valid,
      ...(outcome.dryRun ? { would_create: outcome.created.length } : {}),
      created: outcome.created.map((c) => ({ ...c, url: c.id ? taskUrl(c.id) : null })),
      edges: outcome.edges.map((e) => ({ task: e.from, depends_on: e.to, task_id: e.fromId, depends_on_id: e.toId })),
      warnings: outcome.warnings,
      errors: outcome.errors.map((e) => `${e.at}: ${e.message}`),
      ...(outcome.dryRun
        ? {
            note: outcome.valid
              ? "Nothing was written. Call again with dry_run false (and an idempotency_key) to create these."
              : "Nothing was written, and this plan would be refused as it stands. Fix the errors.",
          }
        : outcome.replayed
          ? { replayed: true, note: "This idempotency_key was already used: this is what the first call made. Nothing new was created." }
          : { note: "Created in the member's name and marked as made by an agent. Each task's url is its page." }),
    };
  } catch (err) {
    // A member who does not curate here is pointed at the review queue, with no fallback.
    if (err instanceof ForbiddenError && /curat/i.test(err.message) && !/propose_task/.test(err.message)) {
      throw new ForbiddenError(`${err.message} Use propose_task to put the idea in the review queue instead.`);
    }
    throw err;
  }
}
