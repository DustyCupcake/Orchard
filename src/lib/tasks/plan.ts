import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { branch, cycle, task } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { AppError, ForbiddenError } from "../errors";
import { curationChecker } from "../curation";
import { findGrantCarryingTaskIds } from "../permissions";
import { findClosestNameMatch } from "../task-packs/match-name";
import { countTasksMadeByAgentsOf, DAILY_TASK_CAP, runCountedWrite, type CallMark } from "./agent-authoring";
import { createTask, type CreateTaskInput } from "./crud";
import { addTaskDependency } from "./dependencies";
import { createTaskMilestone, type CreateTaskMilestoneInput } from "./milestones";
import { createRequirement, type CreateRequirementInput } from "./requirements";

type Member = typeof memberTable.$inferSelect;

// docs/plans/mcp-interface-plan.md §5.2 and §9 S4c: a whole task graph, checked
// as a whole, written as a whole. `validateTaskGraph` is a pure function of the
// draft and of what is already in the community, so a dry run and a commit share
// it; `planTaskGraph` adds the authority check (curation over every placement),
// the daily cap, the near-duplicate warnings, and the one transaction.
//
// The caller (src/lib/agents/writes/tasks-author.ts) has already turned names
// into ids and parsed the app's own zod inputs; what arrives here is ids and
// those parsed inputs. Nothing here attaches a permission grant, and a task that
// already carries one is refused wherever the graph refers to it (D7).

/** Tasks in one plan_tasks call (D12). */
export const MAX_TASKS_PER_PLAN = 100;

export type PlanTaskDraft = {
  /** Client-local handle, unique within the call. */
  ref: string;
  title: string;
  description?: string;
  tags?: string[];
  effort: CreateTaskInput["effort"];
  effortMagnitude: CreateTaskInput["effortMagnitude"];
  capacity?: number | null;
  openness?: CreateTaskInput["openness"];
  endorsementThreshold?: number | null;
  browsePeriodEnd?: string | null;
  critical?: boolean;
  /** Required unless the task has a parent; with one it must equal the parent's. */
  branchId?: string;
  /** Only an explicit choice: with a parent it must equal the parent's. */
  phaseId?: string | null;
  /** A ref in this call, or the id of an existing task. The subtask takes its parent's placement. */
  parent?: string;
  /** Refs in this call, or ids of existing tasks. */
  dependsOn: string[];
  requirements: CreateRequirementInput[];
  milestones: CreateTaskMilestoneInput[];
  /** The caller could not turn this task's names into ids (and said why in `issues`); kept so that refs to it still resolve. */
  unresolved?: boolean;
};

export type PlanDraft = {
  /** The event every top-level task lands in; null for tasks outside every event. */
  cycleId: string | null;
  tasks: PlanTaskDraft[];
  /** Problems the caller found while turning names into ids; reported with the rest. */
  issues?: PlanIssue[];
};

export type PlanIssue = { at: string; message: string; kind: "invalid" | "authority" };
export type PlanEdge = { from: string; to: string; fromId: string | null; toId: string | null };
export type PlannedTask = { ref: string; id: string | null; title: string };

export type ExistingTaskFact = { id: string; branchId: string; cycleId: string | null; phaseId: string | null; hasGrant: boolean };
type Placement = { branchId: string; cycleId: string | null; phaseId: string | null };

export type GraphCheck = {
  issues: PlanIssue[];
  /** Creation order: a parent before its subtasks. */
  order: string[];
  placements: Map<string, Placement>;
  edges: { from: string; to: string }[];
};

const label = (i: number, ref: string) => `tasks[${i}] "${ref}"`;

/** The strings in a draft that must name an existing task: not a ref in the call. */
export function externalTaskIds(draft: PlanDraft): string[] {
  const refs = new Set(draft.tasks.map((t) => t.ref));
  const out = new Set<string>();
  for (const t of draft.tasks) {
    if (t.parent && !refs.has(t.parent)) out.add(t.parent);
    for (const d of t.dependsOn) if (!refs.has(d)) out.add(d);
    for (const r of t.requirements) {
      if (r.type === "completed_task" && typeof r.value.taskId === "string") out.add(r.value.taskId);
    }
  }
  return [...out];
}

/** Cycles in a graph of refs, each as the refs on it, in order. */
function findCycles(graph: Map<string, string[]>): string[][] {
  const colour = new Map<string, 1 | 2>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  const visit = (node: string) => {
    colour.set(node, 1);
    stack.push(node);
    for (const next of graph.get(node) ?? []) {
      if (!graph.has(next)) continue;
      if (colour.get(next) === 1) cycles.push(stack.slice(stack.indexOf(next)));
      else if (!colour.has(next)) visit(next);
    }
    stack.pop();
    colour.set(node, 2);
  };
  for (const node of graph.keys()) if (!colour.has(node)) visit(node);
  return cycles;
}

/**
 * Everything about a graph that can be decided without writing or asking who the
 * member is: the refs, the references, the cycles, the placements a subtask
 * inherits, the shapes that the zod inputs cannot see across tasks. Pure.
 */
export function validateTaskGraph(draft: PlanDraft, existing: Map<string, ExistingTaskFact>): GraphCheck {
  const issues: PlanIssue[] = [];
  const bad = (i: number, ref: string, message: string) => issues.push({ at: label(i, ref), message, kind: "invalid" });
  const empty: GraphCheck = { issues, order: [], placements: new Map(), edges: [] };

  if (draft.tasks.length === 0) {
    issues.push({ at: "tasks", message: "Give at least one task.", kind: "invalid" });
    return empty;
  }
  if (draft.tasks.length > MAX_TASKS_PER_PLAN) {
    issues.push({
      at: "tasks",
      message: `A plan may hold at most ${MAX_TASKS_PER_PLAN} tasks and this one has ${draft.tasks.length}. Split it into several calls, with the first batches' tasks referred to by id.`,
      kind: "invalid",
    });
    return empty;
  }

  const byRef = new Map<string, { t: PlanTaskDraft; i: number }>();
  draft.tasks.forEach((t, i) => {
    if (byRef.has(t.ref)) bad(i, t.ref, `The ref "${t.ref}" is used more than once. Each task needs its own.`);
    else byRef.set(t.ref, { t, i });
  });

  const refuseGrant = (i: number, ref: string, id: string, what: string) => {
    const fact = existing.get(id);
    if (!fact) bad(i, ref, `${what} ${JSON.stringify(id)} is not a task in this community, and is not a ref in this call.`);
    else if (fact.hasGrant) bad(i, ref, `${what} ${JSON.stringify(id)} carries a permission grant, so a plan cannot refer to it. Changing what such a task touches is a person's act in Orchard.`);
  };

  const parentGraph = new Map<string, string[]>();
  const depGraph = new Map<string, string[]>();
  const edges: { from: string; to: string }[] = [];

  draft.tasks.forEach((t, i) => {
    if (byRef.get(t.ref)?.i !== i) return;
    parentGraph.set(t.ref, []);
    depGraph.set(t.ref, []);

    if (t.parent !== undefined) {
      if (byRef.has(t.parent)) {
        if (t.parent === t.ref) bad(i, t.ref, "A task cannot be its own parent.");
        else parentGraph.get(t.ref)!.push(t.parent);
      } else refuseGrant(i, t.ref, t.parent, "The parent");
    } else if (!t.branchId && !t.unresolved) {
      bad(i, t.ref, "A task needs a branch (or a parent, whose branch it takes).");
    }

    const seen = new Set<string>();
    for (const d of t.dependsOn) {
      if (seen.has(d)) {
        bad(i, t.ref, `dependsOn lists "${d}" twice.`);
        continue;
      }
      seen.add(d);
      if (d === t.ref) bad(i, t.ref, "A task cannot depend on itself.");
      else if (byRef.has(d)) depGraph.get(t.ref)!.push(d);
      else refuseGrant(i, t.ref, d, "dependsOn");
      edges.push({ from: t.ref, to: d });
    }

    for (const r of t.requirements) {
      if (r.type === "completed_task" && typeof r.value.taskId === "string") refuseGrant(i, t.ref, r.value.taskId, "The completed_task requirement's task");
    }

    if (t.milestones.filter((m) => m.isDeadline).length > 1) bad(i, t.ref, "Only one milestone is a task's deadline.");
    for (const m of t.milestones) {
      if (m.date.type === "relative" && m.date.parent === "phase" && !m.date.phaseId && !t.phaseId && !t.parent) {
        bad(i, t.ref, `The milestone "${m.label}" is dated from a phase, and the task has none. Give the task a phase or name one.`);
      }
      if (m.date.type === "relative" && m.date.parent === "cycle" && !t.parent && draft.cycleId === null) {
        bad(i, t.ref, `The milestone "${m.label}" is dated from the event, and the plan has no event.`);
      }
    }

    if ((t.openness ?? "request") === "community_endorsed") {
      if (!t.browsePeriodEnd) bad(i, t.ref, "A community_endorsed task needs a browse period end.");
      if (t.endorsementThreshold === undefined || t.endorsementThreshold === null || t.endorsementThreshold < 0) {
        bad(i, t.ref, "A community_endorsed task needs a non-negative endorsement threshold.");
      }
    }
  });

  for (const cycleRefs of findCycles(parentGraph)) {
    const first = byRef.get(cycleRefs[0])!;
    bad(first.i, first.t.ref, `Parents form a loop: ${[...cycleRefs, cycleRefs[0]].join(" -> ")}.`);
  }
  for (const cycleRefs of findCycles(depGraph)) {
    const first = byRef.get(cycleRefs[0])!;
    bad(first.i, first.t.ref, `These dependencies form a cycle, so none of them could ever finish: ${[...cycleRefs, cycleRefs[0]].join(" -> ")}.`);
  }

  // Placement: a top-level task is where the plan says; a subtask is inside its
  // parent (the rule splitSubtask enforces), and may not name another place.
  const placements = new Map<string, Placement>();
  const resolving = new Set<string>();
  const placementOf = (ref: string): Placement | null => {
    const known = placements.get(ref);
    if (known) return known;
    const entry = byRef.get(ref);
    if (!entry || resolving.has(ref)) return null;
    const { t, i } = entry;
    if (t.unresolved) return null;
    resolving.add(ref);
    let result: Placement | null = null;
    if (t.parent === undefined) {
      if (t.branchId) result = { branchId: t.branchId, cycleId: draft.cycleId, phaseId: t.phaseId ?? null };
    } else {
      const parentFact = byRef.has(t.parent) ? placementOf(t.parent) : existing.get(t.parent) ?? null;
      if (parentFact) {
        if (t.branchId && t.branchId !== parentFact.branchId) bad(i, ref, "A subtask is work inside its parent, so it takes the parent's branch. Leave branch out, or give the parent's.");
        if (t.phaseId !== undefined && t.phaseId !== parentFact.phaseId) bad(i, ref, "A subtask is work inside its parent, so it takes the parent's phase. Leave phase out, or give the parent's.");
        result = { branchId: parentFact.branchId, cycleId: parentFact.cycleId, phaseId: parentFact.phaseId };
      }
    }
    resolving.delete(ref);
    if (result) placements.set(ref, result);
    return result;
  };
  for (const ref of byRef.keys()) placementOf(ref);

  const order: string[] = [];
  const placed = new Set<string>();
  const place = (ref: string, trail: Set<string>) => {
    if (placed.has(ref) || trail.has(ref)) return;
    trail.add(ref);
    const parent = byRef.get(ref)?.t.parent;
    if (parent !== undefined && byRef.has(parent)) place(parent, trail);
    placed.add(ref);
    order.push(ref);
  };
  for (const ref of byRef.keys()) place(ref, new Set());

  return { issues, order, placements, edges };
}

export type PlanOutcome = {
  dryRun: boolean;
  /** False when a dry run found problems; a commit with problems throws instead. */
  valid: boolean;
  errors: PlanIssue[];
  warnings: string[];
  created: PlannedTask[];
  edges: PlanEdge[];
  /** True when a retry was answered with the first call's stored result. */
  replayed: boolean;
};

export type PlanOptions = {
  dryRun: boolean;
  viaTokenId: string;
  /** The tool's own mcp_call_log row, where a commit keeps its result for a retry. */
  callId?: string;
  idempotencyKey?: string;
};

const PLAN_TOOL = "plan_tasks";

async function loadExisting(actor: Member, ids: string[]): Promise<Map<string, ExistingTaskFact>> {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const valid = ids.filter((id) => uuid.test(id));
  const out = new Map<string, ExistingTaskFact>();
  if (valid.length === 0) return out;
  const rows = await db
    .select({ id: task.id, branchId: task.branchId, cycleId: task.cycleId, phaseId: task.phaseId })
    .from(task)
    .where(and(inArray(task.id, valid), eq(task.communityId, actor.communityId)));
  // One query for every referenced task's grants, not one each.
  const carrying = await findGrantCarryingTaskIds(db, actor.communityId, rows.map((r) => r.id));
  for (const r of rows) out.set(r.id, { ...r, hasGrant: carrying.has(r.id) });
  return out;
}

const SIMILAR_NOTE = "is close to the title of a task that is already there";

async function warningsFor(draft: PlanDraft, check: GraphCheck): Promise<string[]> {
  const warnings: string[] = [];
  const branchIds = [...new Set([...check.placements.values()].map((p) => p.branchId))];
  const existing = branchIds.length
    ? await db.select({ id: task.id, name: task.title, branchId: task.branchId, cycleId: task.cycleId }).from(task).where(inArray(task.branchId, branchIds))
    : [];
  const refs = new Map(draft.tasks.map((t) => [t.ref, t]));
  for (const ref of check.order) {
    const t = refs.get(ref)!;
    const p = check.placements.get(ref);
    if (p) {
      const here = existing.filter((e) => e.branchId === p.branchId && e.cycleId === p.cycleId);
      const near = findClosestNameMatch(t.title, here);
      if (near) warnings.push(`"${t.ref}" (${JSON.stringify(t.title)}) ${SIMILAR_NOTE}: ${JSON.stringify(near.name)} (${near.id}). Check it is not a duplicate.`);
    }
    if (t.critical && t.requirements.length === 0) warnings.push(`"${t.ref}" is critical but has no requirements.`);
  }
  // The same, within the call.
  const seen: { id: string; name: string; ref: string }[] = [];
  for (const ref of check.order) {
    const t = refs.get(ref)!;
    const near = findClosestNameMatch(t.title, seen);
    if (near) {
      const other = seen.find((s) => s.id === near.id)!;
      warnings.push(`"${t.ref}" and "${other.ref}" have near-identical titles.`);
    }
    seen.push({ id: ref, name: t.title, ref });
  }
  return warnings;
}

async function placementName(p: Placement): Promise<string> {
  const [b] = await db.select({ name: branch.name }).from(branch).where(eq(branch.id, p.branchId));
  const [c] = p.cycleId ? await db.select({ name: cycle.name }).from(cycle).where(eq(cycle.id, p.cycleId)) : [];
  return `branch ${JSON.stringify(b?.name ?? "?")}, ${c ? `event ${JSON.stringify(c.name)}` : "no event"}`;
}

type Analysis = { check: GraphCheck; issues: PlanIssue[]; warnings: string[] };

async function analyse(actor: Member, draft: PlanDraft): Promise<Analysis> {
  const existing = await loadExisting(actor, externalTaskIds(draft));
  const check = validateTaskGraph(draft, existing);
  const issues = [...(draft.issues ?? []), ...check.issues];

  // Authority: curation over every distinct placement, resolved once.
  if (check.placements.size > 0) {
    const require = await curationChecker(actor);
    const seen = new Set<string>();
    for (const p of check.placements.values()) {
      const key = `${p.branchId}|${p.cycleId ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        await require({ branchId: p.branchId, cycleId: p.cycleId });
      } catch (err) {
        if (!(err instanceof ForbiddenError)) throw err;
        issues.push({
          at: "placement",
          message: `You do not curate ${await placementName(p)}, so tasks cannot be created there directly. Use propose_task to put each one in the review queue instead.`,
          kind: "authority",
        });
      }
    }
  }

  const warnings = issues.length === 0 ? await warningsFor(draft, check) : [];
  return { check, issues, warnings };
}

function edgesOf(check: GraphCheck, idByRef: Map<string, string | null>, existingIds: Set<string>): PlanEdge[] {
  return check.edges.map((e) => ({
    from: e.from,
    to: e.to,
    fromId: idByRef.get(e.from) ?? null,
    toId: idByRef.has(e.to) ? (idByRef.get(e.to) ?? null) : existingIds.has(e.to) ? e.to : null,
  }));
}

function problems(issues: PlanIssue[]): string {
  const shown = issues.slice(0, 20).map((i) => `${i.at}: ${i.message}`);
  const more = issues.length > 20 ? [`...and ${issues.length - 20} more.`] : [];
  return `Nothing was created. ${[...shown, ...more].join(" ")}`;
}

/**
 * Check a task graph and, unless it is a dry run, create all of it in one
 * transaction or none of it. A dry run reports every problem as data; a commit
 * with a problem throws, having written nothing. A retried commit with the same
 * idempotency key returns the first result.
 */
export async function planTaskGraph(actor: Member, draft: PlanDraft, options: PlanOptions): Promise<PlanOutcome> {
  if (options.dryRun) {
    const { check, issues, warnings } = await analyse(actor, draft);
    const made = await countTasksMadeByAgentsOf(db, actor.id);
    if (made + draft.tasks.length > DAILY_TASK_CAP) {
      issues.push({
        at: "tasks",
        message: `This member's connections have made ${made} tasks in the last 24 hours and the limit is ${DAILY_TASK_CAP} across all of them, so these ${draft.tasks.length} could not be created now.`,
        kind: "invalid",
      });
    }
    const existingIds = new Set(externalTaskIds(draft));
    return {
      dryRun: true,
      valid: issues.length === 0,
      errors: issues,
      warnings,
      created: draft.tasks.map((t) => ({ ref: t.ref, id: null, title: t.title })),
      edges: edgesOf(check, new Map(), existingIds),
      replayed: false,
    };
  }

  if (draft.tasks.length > MAX_TASKS_PER_PLAN) throw new AppError(problems(validateTaskGraph(draft, new Map()).issues));

  // Everything that needs the global connection is settled here, before the
  // per-member lock: the lock holds one pooled connection for the length of the
  // commit and its work may ask only that one (agent-authoring.ts, D12).
  const { check, issues, warnings } = await analyse(actor, draft);
  if (issues.length > 0) {
    const message = problems(issues);
    throw issues.some((i) => i.kind === "authority") ? new ForbiddenError(message) : new AppError(message);
  }

  const mark: CallMark = { viaTokenId: options.viaTokenId, callId: options.callId, tool: PLAN_TOOL, idempotencyKey: options.idempotencyKey };
  const { replayed, result } = await runCountedWrite<Omit<PlanOutcome, "replayed">>(actor.id, mark, draft.tasks.length, async (tx) => {
    const write = { skipCurationGate: true, viaTokenId: options.viaTokenId, executor: tx } as const;
    const byRef = new Map(draft.tasks.map((t) => [t.ref, t]));
    const existingIds = new Set(externalTaskIds(draft));
    const idByRef = new Map<string, string | null>();
    const resolveId = (ref: string) => (idByRef.has(ref) ? idByRef.get(ref)! : ref);

    for (const ref of check.order) {
      const t = byRef.get(ref)!;
      const p = check.placements.get(ref)!;
      const created = await createTask(
        actor,
        {
          branchId: p.branchId,
          cycleId: p.cycleId,
          phaseId: p.phaseId,
          parentTaskId: t.parent === undefined ? null : resolveId(t.parent),
          title: t.title,
          description: t.description,
          tags: t.tags,
          effort: t.effort,
          effortMagnitude: t.effortMagnitude,
          capacity: t.capacity,
          openness: t.openness,
          endorsementThreshold: t.endorsementThreshold,
          browsePeriodEnd: t.browsePeriodEnd,
          critical: t.critical,
        },
        undefined,
        write,
      );
      idByRef.set(ref, created.id);
    }
    for (const ref of check.order) {
      const t = byRef.get(ref)!;
      const id = idByRef.get(ref)!;
      for (const req of t.requirements) await createRequirement(actor, id, req, write);
      for (const m of t.milestones) await createTaskMilestone(actor, id, m, { viaTokenId: options.viaTokenId, executor: tx, taskMadeHere: true });
      for (const dep of t.dependsOn) await addTaskDependency(actor, id, resolveId(dep), write);
    }

    return {
      dryRun: false,
      valid: true,
      errors: [],
      warnings,
      created: draft.tasks.map((t) => ({ ref: t.ref, id: idByRef.get(t.ref) ?? null, title: t.title })),
      edges: edgesOf(check, idByRef, existingIds),
    };
  });
  return { ...result, replayed };
}
