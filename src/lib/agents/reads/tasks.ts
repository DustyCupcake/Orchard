import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { branch, cycle, member, phase, task, taskAssignment, taskDependency } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { AppError } from "@/lib/errors";
import { getTaskProposalOrigin } from "@/lib/proposals";
import { getTask, listTasks } from "@/lib/tasks/crud";
import { listRequirements } from "@/lib/tasks/requirements";
import { listTaskDependencies } from "@/lib/tasks/dependencies";
import { listTaskMilestones } from "@/lib/tasks/milestones";
import { QuotedNameError, truncate, untrustedFields, UNTRUSTED_NOTICE } from "./untrusted";

type Member = typeof memberTable.$inferSelect;
type TaskRow = typeof task.$inferSelect;

// docs/plans/mcp-interface-plan.md §5.1: list_tasks, get_task, search_tasks.
//
// These call the same functions the board and the task page call, so what an
// agent sees is what the member sees there (§6.2): the community's tasks, no
// more. They add three things the app has no need of: a bounded page, names in
// place of ids where an agent would otherwise have to guess, and the marking of
// member-written text (D8).

export const DEFAULT_PAGE = 25;
export const MAX_PAGE = 50;
/** A description is cut in a list, and again (higher) on a single task. */
const LIST_DESCRIPTION_CAP = 300;
const TASK_DESCRIPTION_CAP = 4000;

export function taskUrl(taskId: string): string {
  const base = process.env.APP_URL?.replace(/\/+$/, "");
  return `${base ?? ""}/tasks/${taskId}`;
}

// ───────────────────────────── name resolution ─────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Agents are better with names than ids: an id or an exact, case-insensitive name. No silent fuzzy pick. */
export function resolveNamed<T extends { id: string; name: string }>(kind: string, wanted: string, rows: T[]): T {
  const text = wanted.trim();
  if (UUID.test(text)) {
    const byId = rows.find((r) => r.id.toLowerCase() === text.toLowerCase());
    if (byId) return byId;
  }
  const exact = rows.filter((r) => r.name.toLowerCase() === text.toLowerCase());
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) {
    throw new QuotedNameError(`More than one ${kind} is named "${text}". Use its id: ${exact.map((r) => `${JSON.stringify(r.name)} = ${r.id}`).join("; ")}`, 400);
  }
  const lower = text.toLowerCase();
  const close = rows
    .filter((r) => r.name.toLowerCase().includes(lower) || lower.includes(r.name.toLowerCase()))
    .slice(0, 5)
    .map((r) => JSON.stringify(r.name));
  const hint = close.length > 0 ? ` Closest: ${close.join(", ")}.` : ` Call describe_community to see the ${kind}s.`;
  // The names quoted are written by the community, so the message is marked (D8).
  throw new QuotedNameError(`No ${kind} named "${text}".${hint}`, 404);
}

// ───────────────────────────────── paging ─────────────────────────────────

function decodeCursor(cursor: string | undefined): number {
  if (!cursor) return 0;
  try {
    const n = Number.parseInt(Buffer.from(cursor, "base64url").toString("utf8").replace(/^o:/, ""), 10);
    if (Number.isInteger(n) && n >= 0) return n;
  } catch {
    // falls through
  }
  throw new AppError("That cursor isn't valid. Start again without one.");
}

function encodeCursor(offset: number): string {
  return Buffer.from(`o:${offset}`).toString("base64url");
}

// ───────────────────────────────── shaping ─────────────────────────────────

type Names = { branches: Map<string, string>; cycles: Map<string, string>; phases: Map<string, string>; people: Map<string, string> };

async function namesFor(actor: Member, tasks: TaskRow[]): Promise<Names> {
  const phaseIds = [...new Set(tasks.map((t) => t.phaseId).filter((id): id is string => id !== null))];
  const [branches, cycles, phases, people] = await Promise.all([
    db.select({ id: branch.id, name: branch.name }).from(branch).where(eq(branch.communityId, actor.communityId)),
    db.select({ id: cycle.id, name: cycle.name }).from(cycle).where(eq(cycle.communityId, actor.communityId)),
    phaseIds.length ? db.select({ id: phase.id, name: phase.name }).from(phase).where(inArray(phase.id, phaseIds)) : Promise.resolve([]),
    db.select({ id: member.id, name: member.name }).from(member).where(eq(member.communityId, actor.communityId)),
  ]);
  return {
    branches: new Map(branches.map((b) => [b.id, b.name])),
    cycles: new Map(cycles.map((c) => [c.id, c.name])),
    phases: new Map(phases.map((p) => [p.id, p.name])),
    people: new Map(people.map((p) => [p.id, p.name])),
  };
}

function author(names: Names, id: string) {
  const name = names.people.get(id);
  return name ? { id, name } : null;
}

function summarise(t: TaskRow, names: Names, holders: string[]) {
  const description = truncate(t.description, LIST_DESCRIPTION_CAP);
  return {
    id: t.id,
    url: taskUrl(t.id),
    title: t.title,
    description: description.text,
    description_truncated: description.truncated,
    status: t.status,
    branch: { id: t.branchId, name: names.branches.get(t.branchId) ?? null },
    event: t.cycleId ? { id: t.cycleId, name: names.cycles.get(t.cycleId) ?? null } : null,
    phase: t.phaseId ? { id: t.phaseId, name: names.phases.get(t.phaseId) ?? null } : null,
    effort: t.effort,
    effort_magnitude: t.effortMagnitude,
    capacity: t.capacity,
    openness: t.openness,
    critical: t.critical,
    attention_level: t.attentionLevel,
    tags: t.tags,
    holders,
    created_at: t.createdAt.toISOString(),
    // authored_by is the task's creator and is true of the text they wrote
    // when they made it. The names of the branch, event, phase and holders are
    // written by others.
    ...untrustedFields(
      author(names, t.createdBy),
      ["title", "description", "tags", "authored_by.name", "branch.name", "event.name", "phase.name", "holders"],
      ["title", "description", "tags"],
    ),
  };
}

async function holderNamesByTask(taskIds: string[], names: Names): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (taskIds.length === 0) return out;
  const rows = await db
    .select({ taskId: taskAssignment.taskId, memberId: taskAssignment.memberId })
    .from(taskAssignment)
    .where(and(inArray(taskAssignment.taskId, taskIds), eq(taskAssignment.isShadow, false)));
  for (const r of rows) {
    const list = out.get(r.taskId) ?? [];
    list.push(names.people.get(r.memberId) ?? "A former member");
    out.set(r.taskId, list);
  }
  return out;
}

// ───────────────────────────────── the tools ─────────────────────────────────

export type ListTasksQuery = {
  branch?: string;
  status?: "unclaimed" | "claimed" | "waiting" | "done";
  /** An event's id or name, or the word "none" for tasks that belong to no event. */
  event?: string;
  tag?: string;
  /** search_tasks: text to find in a title, description or tag. */
  query?: string;
  cursor?: string;
  limit?: number;
};

export async function listTasksForAgent(actor: Member, q: ListTasksQuery) {
  const limit = Math.min(Math.max(q.limit ?? DEFAULT_PAGE, 1), MAX_PAGE);
  const offset = decodeCursor(q.cursor);

  const [branchRows, cycleRows] = await Promise.all([
    q.branch
      ? db.select({ id: branch.id, name: branch.name }).from(branch).where(eq(branch.communityId, actor.communityId))
      : Promise.resolve([]),
    q.event && q.event.trim().toLowerCase() !== "none"
      ? db.select({ id: cycle.id, name: cycle.name }).from(cycle).where(eq(cycle.communityId, actor.communityId))
      : Promise.resolve([]),
  ]);
  const branchId = q.branch ? resolveNamed("branch", q.branch, branchRows).id : undefined;
  const noEvent = q.event?.trim().toLowerCase() === "none";
  const cycleId = q.event && !noEvent ? resolveNamed("event", q.event, cycleRows).id : undefined;

  let rows = await listTasks(actor, { branchId, cycleId, status: q.status, tag: q.tag });
  if (noEvent) rows = rows.filter((t) => t.cycleId === null);
  if (q.query) {
    const needle = q.query.trim().toLowerCase();
    rows = rows.filter(
      (t) =>
        t.title.toLowerCase().includes(needle) ||
        t.description.toLowerCase().includes(needle) ||
        t.tags.some((tag) => tag.toLowerCase().includes(needle)),
    );
  }

  const page = rows.slice(offset, offset + limit);
  const names = await namesFor(actor, page);
  const holders = await holderNamesByTask(page.map((t) => t.id), names);
  const next = offset + limit < rows.length ? encodeCursor(offset + limit) : null;

  return {
    total: rows.length,
    returned: page.length,
    next_cursor: next,
    tasks: page.map((t) => summarise(t, names, holders.get(t.id) ?? [])),
    notice: UNTRUSTED_NOTICE,
  };
}

export async function getTaskForAgent(actor: Member, taskId: string) {
  const row = await getTask(actor, taskId);
  const [requirements, milestones, dependsOn, dependentRows, origin] = await Promise.all([
    listRequirements(actor, taskId),
    listTaskMilestones(actor, taskId),
    listTaskDependencies(actor, taskId),
    db
      .select({ id: task.id, title: task.title, status: task.status })
      .from(taskDependency)
      .innerJoin(task, eq(taskDependency.taskId, task.id))
      .where(and(eq(taskDependency.dependsOnTaskId, taskId), eq(task.communityId, actor.communityId))),
    getTaskProposalOrigin(actor, taskId),
  ]);
  const names = await namesFor(actor, [row]);
  const description = truncate(row.description, TASK_DESCRIPTION_CAP);
  const waitingNote = row.waitingNote ? truncate(row.waitingNote, 500) : null;

  return {
    task: {
      id: row.id,
      url: taskUrl(row.id),
      title: row.title,
      description: description.text,
      description_truncated: description.truncated,
      status: row.status,
      waiting_note: waitingNote?.text ?? null,
      branch: { id: row.branchId, name: names.branches.get(row.branchId) ?? null },
      event: row.cycleId ? { id: row.cycleId, name: names.cycles.get(row.cycleId) ?? null } : null,
      phase: row.phaseId ? { id: row.phaseId, name: names.phases.get(row.phaseId) ?? null } : null,
      parent_task_id: row.parentTaskId,
      effort: row.effort,
      effort_magnitude: row.effortMagnitude,
      capacity: row.capacity,
      openness: row.openness,
      endorsement_threshold: row.endorsementThreshold,
      browse_period_end: row.browsePeriodEnd?.toISOString() ?? null,
      critical: row.critical,
      attention_level: row.attentionLevel,
      next_checkin_at: row.nextCheckinAt?.toISOString() ?? null,
      tags: row.tags,
      created_at: row.createdAt.toISOString(),
      status_changed_at: row.statusChangedAt.toISOString(),
      // True when the task began as a proposal an agent wrote (D4): its title
      // and description are the agent's words unless a reviewer changed them.
      started_as_agent_proposal: origin !== null,
      // True when a connected agent created the task directly (D4): the task
      // page says "Created by an agent". The agent acted for `authored_by`.
      created_via_agent: row.createdViaTokenId !== null,
      // authored_by is the creator, and holds for the text they wrote when
      // they made the task. The waiting note is the current holder's, the
      // names are other people's: those are listed as untrusted but not
      // attributed to the creator. Requirements, milestones and dependencies
      // below carry their own marks, as they have other authors again.
      ...untrustedFields(
        author(names, row.createdBy),
        ["title", "description", "waiting_note", "tags", "authored_by.name", "branch.name", "event.name", "phase.name"],
        ["title", "description", "tags"],
      ),
    },
    holders: row.assignments.map((a) => ({
      member: { id: a.memberId, name: names.people.get(a.memberId) ?? "A former member" },
      is_shadow: a.isShadow,
      is_outgoing: a.isOutgoing,
      is_coordination_slot: a.isCoordinationSlot,
      claimed_at: a.claimedAt.toISOString(),
      ...untrustedFields(null, ["member.name"]),
    })),
    requirements: requirements.map((r) => ({ id: r.id, type: r.type, mode: r.mode, value: r.value, ...untrustedFields(null, ["value"]) })),
    milestones: milestones.map((m) => ({
      id: m.id,
      label: m.label,
      date: m.resolvedDate,
      is_deadline: m.isDeadline,
      status: m.status,
      check_in: m.checkIn,
      completed_at: m.completedAt?.toISOString() ?? null,
      ...untrustedFields(null, ["label"]),
    })),
    // Other tasks' titles, written by their creators, not this task's.
    depends_on: dependsOn.map((d) => ({ id: d.dependsOnTaskId, title: d.title, status: d.status, ...untrustedFields(null, ["title"]) })),
    depended_on_by: dependentRows.map((d) => ({ id: d.id, title: d.title, status: d.status, ...untrustedFields(null, ["title"]) })),
    notice: UNTRUSTED_NOTICE,
  };
}
