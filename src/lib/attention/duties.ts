import { and, eq, exists, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  admission,
  budgetEntry,
  budgetProposal,
  community,
  cycle,
  dutyLook,
  eventProposal,
  foodIdea,
  menuPlan,
  openPermissionGrant,
  permissionGrant,
  placement,
  plot,
  shiftOccurrence,
  shiftSeries,
  shiftSignup,
  task,
  taskAssignment,
  taskJoinRequest,
} from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { touchesAccount } from "../budget/owner";
import { COORDINATION_MODULE_KEYS } from "../coordination";
import { notInClosedEvent } from "../cycles/open-filter";
import { holdsGrants } from "../grant-pause";
import { listShiftOrganisers } from "../shifts/organisers";
import { isModuleEnabled } from "../modules";
import type { PermissionModuleKey } from "../permissions";
import { listWaitingArrivals } from "../recruitment/pipeline";
import { LOOK_DUTIES, type Duty, type LookDuty, type WaitingDuty } from "./compute";
import { recomputeAttentionLevels } from "./job";

// What is waiting on each held task, for its flag
// (docs/plans/task-flagging-plan.md §3). The Dashboard's needs-action lists ask
// "what is waiting for this member"; a flag belongs to a task, so this asks it
// the other way round, and of the item's own event: a proposal for the summer
// event is the summer programme task's business and nobody else's.
//
// Only a task that somebody holds with its authority in force can ignore
// anything. A module open to everyone puts nobody on the hook, so it plays no
// part here beyond the join requests it makes everyone's to answer.

type Member = typeof memberTable.$inferSelect;
type HeldTask = { id: string; communityId: string; cycleId: string | null; status: string };
/** One thing waiting: whose it is, since when, and the member who sent it in, if one did. */
type Item = { communityId: string; cycleId: string | null; since: Date; by: string | null };

/** A waiting duty with the items behind its `ignored` count, for telling the holders (./notices.ts). */
export type TaskDuty = WaitingDuty & { waiting: { since: Date; by: string | null }[] };

/** The permission that makes a duty yours, and the module it lives in. Join requests have rules of their own. */
const GRANTED_DUTIES: Record<Exclude<Duty, "join_requests">, { grant: PermissionModuleKey; module: string }> = {
  programme_proposals: { grant: "event_scheduling_owner", module: "event_scheduling" },
  budget_proposals: { grant: "budget", module: "budget" },
  kitchen_ideas: { grant: "kitchen", module: "kitchen" },
  placement_changes: { grant: "spatial_planning", module: "spatial_planning" },
  joining: { grant: "recruitment", module: "recruitment" },
  budget_entries: { grant: "budget", module: "budget" },
  shift_marks: { grant: "shift_management", module: "shifts" },
};
type GrantedDuty = keyof typeof GRANTED_DUTIES;

const isLookDuty = (duty: Duty): duty is LookDuty => (LOOK_DUTIES as readonly Duty[]).includes(duty);

const LOADERS: Record<GrantedDuty, (communityIds: string[]) => Promise<Item[]>> = {
  programme_proposals: (ids) =>
    db
      .select({
        communityId: eventProposal.communityId,
        cycleId: eventProposal.cycleId,
        since: eventProposal.createdAt,
        by: eventProposal.submittedBy,
      })
      .from(eventProposal)
      .where(
        and(
          inArray(eventProposal.communityId, ids),
          isNull(eventProposal.publishedAt),
          or(
            eq(eventProposal.status, "conflict"),
            and(eq(eventProposal.status, "proposed"), isNull(eventProposal.confirmedSlot)),
          ),
        ),
      ),

  budget_proposals: (ids) =>
    db
      .select({
        communityId: budgetProposal.communityId,
        cycleId: budgetProposal.cycleId,
        since: budgetProposal.submittedAt,
        by: budgetProposal.submittedBy,
      })
      .from(budgetProposal)
      .where(and(inArray(budgetProposal.communityId, ids), eq(budgetProposal.status, "open"))),

  // Only the menu the Kitchen page shows, its scope's newest, and only while it
  // is a draft: suggestions on any other can't be opened there, or acted on.
  kitchen_ideas: async (ids) => {
    const plans = await db
      .selectDistinctOn([menuPlan.communityId, menuPlan.cycleId])
      .from(menuPlan)
      .where(inArray(menuPlan.communityId, ids))
      .orderBy(menuPlan.communityId, menuPlan.cycleId, sql`${menuPlan.createdAt} desc`);
    const drafts = new Map(plans.filter((p) => !p.publishedAt).map((p) => [p.id, p]));
    if (drafts.size === 0) return [];
    const ideas = await db
      .select({ menuPlanId: foodIdea.menuPlanId, since: foodIdea.createdAt, by: foodIdea.suggestedBy })
      .from(foodIdea)
      .where(and(inArray(foodIdea.menuPlanId, [...drafts.keys()]), eq(foodIdea.status, "open")));
    return ideas.map((i) => {
      const plan = drafts.get(i.menuPlanId)!;
      return { communityId: plan.communityId, cycleId: plan.cycleId, since: i.since, by: i.by };
    });
  },

  placement_changes: async (ids) => {
    const rows = await db
      .select({
        communityId: plot.communityId,
        cycleId: plot.cycleId,
        pendingSince: placement.pendingSince,
        updatedAt: placement.updatedAt,
        by: placement.pendingByMemberId,
      })
      .from(placement)
      .innerJoin(plot, eq(plot.id, placement.plotId))
      .where(and(inArray(plot.communityId, ids), eq(placement.status, "pending")));
    // One that went to "pending" before the column existed has only its last change to go by.
    return rows.map(({ pendingSince, updatedAt, ...r }) => ({ ...r, since: pendingSince ?? updatedAt }));
  },

  joining: async (ids) => {
    const arrivals = await Promise.all(
      ids.map(async (communityId) => (await listWaitingArrivals(communityId)).map((a) => ({ communityId, ...a, by: null }))),
    );
    const untold = await db
      .select({ communityId: admission.communityId, cycleId: admission.cycleId, since: admission.declinedAt })
      .from(admission)
      .where(
        and(inArray(admission.communityId, ids), isNotNull(admission.declinedAt), isNull(admission.declineToldAt)),
      );
    return [...arrivals.flat(), ...untold.map((u) => ({ ...u, since: u.since!, by: null }))];
  },

  budget_entries: (ids) =>
    db
      .select({
        communityId: budgetEntry.communityId,
        cycleId: budgetEntry.cycleId,
        since: budgetEntry.createdAt,
        by: budgetEntry.submittedBy,
      })
      .from(budgetEntry)
      .where(and(inArray(budgetEntry.communityId, ids), eq(budgetEntry.status, "pending"), touchesAccount)),

  // One per shift that is over, however many people on it are still to be marked.
  shift_marks: async (ids) => {
    const rows = await db
      .select({
        communityId: shiftSeries.communityId,
        cycleId: shiftSeries.cycleId,
        taskId: shiftSeries.sourceTaskId,
        since: shiftOccurrence.endsAt,
      })
      .from(shiftOccurrence)
      .innerJoin(shiftSeries, eq(shiftSeries.id, shiftOccurrence.seriesId))
      .where(and(inArray(shiftSeries.communityId, ids), shiftWaitsForMarks));
    // Shifts somebody organises through a task wait on that task instead
    // (loadOrganisedShiftMarks).
    const organisers = await listShiftOrganisers(rows.map((r) => r.taskId));
    return rows
      .filter((r) => !(r.taskId && organisers.get(r.taskId)?.active))
      .map(({ communityId, cycleId, since }) => ({ communityId, cycleId, since, by: null }));
  },
};

// A shift that is over and has someone on it still to be marked.
const shiftWaitsForMarks = and(
  sql`${shiftOccurrence.endsAt} < now()`,
  exists(
    db
      .select({ one: sql`1` })
      .from(shiftSignup)
      .where(and(eq(shiftSignup.occurrenceId, shiftOccurrence.id), eq(shiftSignup.status, "signed_up"))),
  ),
);

// The marks waiting on the tasks that organise shifts, by task. Unlike the
// duties above, this one comes with the shifts rather than a permission.
async function loadOrganisedShiftMarks(
  held: HeldTask[],
  communityById: Map<string, { modulesEnabled: string[] }>,
): Promise<Map<string, Date[]>> {
  const ids = held.filter((t) => isModuleEnabled(communityById.get(t.communityId)!, "shifts")).map((t) => t.id);
  const byTask = new Map<string, Date[]>();
  if (ids.length === 0) return byTask;
  const rows = await db
    .select({ taskId: shiftSeries.sourceTaskId, since: shiftOccurrence.endsAt })
    .from(shiftOccurrence)
    .innerJoin(shiftSeries, eq(shiftSeries.id, shiftOccurrence.seriesId))
    .where(and(inArray(shiftSeries.sourceTaskId, ids), shiftWaitsForMarks));
  const organisers = await listShiftOrganisers(rows.map((r) => r.taskId));
  for (const { taskId, since } of rows) {
    if (taskId && organisers.get(taskId)?.active) byTask.set(taskId, [...(byTask.get(taskId) ?? []), since]);
  }
  return byTask;
}

const scopeKey = (s: { communityId: string; cycleId: string | null }) => `${s.communityId}:${s.cycleId ?? ""}`;

function summarize(since: Date[]): { count: number; oldest: Date } | null {
  if (since.length === 0) return null;
  return { count: since.length, oldest: new Date(Math.min(...since.map((d) => d.getTime()))) };
}

/** What is waiting on each of these tasks. A task with nothing waiting has no entry. */
export async function loadWaitingDuties(tasks: HeldTask[]): Promise<Map<string, TaskDuty[]>> {
  const held = tasks.filter((t) => t.status === "claimed" || t.status === "waiting");
  const found = new Map<string, TaskDuty[]>();
  if (held.length === 0) return found;
  const add = (taskId: string, duty: TaskDuty) => found.set(taskId, [...(found.get(taskId) ?? []), duty]);

  const heldById = new Map(held.map((t) => [t.id, t]));
  const communityIds = [...new Set(held.map((t) => t.communityId))];
  const [communities, grants, looks] = await Promise.all([
    db
      .select({ id: community.id, modulesEnabled: community.modulesEnabled })
      .from(community)
      .where(inArray(community.id, communityIds)),
    db
      .selectDistinct({ taskId: permissionGrant.taskId, moduleKey: permissionGrant.moduleKey })
      .from(permissionGrant)
      .innerJoin(taskAssignment, and(eq(taskAssignment.taskId, permissionGrant.taskId), holdsGrants))
      .where(inArray(permissionGrant.taskId, [...heldById.keys()])),
    db
      .select()
      .from(dutyLook)
      .where(inArray(dutyLook.taskId, [...heldById.keys()])),
  ]);
  const communityById = new Map(communities.map((c) => [c.id, c]));
  const lookedAt = new Map(looks.map((l) => [`${l.taskId}:${l.duty}`, l.lookedAt]));

  const organisedMarks = new Map<string, Date[]>();
  await Promise.all([
    ...(Object.keys(GRANTED_DUTIES) as GrantedDuty[]).map(async (duty) => {
      const { grant, module } = GRANTED_DUTIES[duty];
      const owners = grants
        .filter((g) => g.moduleKey === grant)
        .map((g) => heldById.get(g.taskId)!)
        .filter((t) => isModuleEnabled(communityById.get(t.communityId)!, module));
      if (owners.length === 0) return;

      const items = await LOADERS[duty]([...new Set(owners.map((t) => t.communityId))]);
      const unreachable = await scopesWithoutAPage(duty, owners);
      const byScope = Map.groupBy(items, scopeKey);
      for (const t of owners) {
        const all = unreachable.has(scopeKey(t)) ? [] : (byScope.get(scopeKey(t)) ?? []);
        if (all.length === 0) continue;
        const look = isLookDuty(duty) ? lookedAt.get(`${t.id}:${duty}`) : undefined;
        const waiting = look ? all.filter((i) => i.since > look) : all;
        add(t.id, {
          duty,
          waiting,
          ignored: summarize(waiting.map((i) => i.since)),
          undecided: summarize(look ? all.filter((i) => i.since <= look).map((i) => i.since) : []),
        });
      }
    }),
    loadOrganisedShiftMarks(held, communityById).then((byTask) => {
      for (const [taskId, since] of byTask) organisedMarks.set(taskId, since);
    }),
    loadJoinRequests(heldById, communityIds).then((byTask) => {
      for (const [taskId, since] of byTask) {
        const waiting = since.map((s) => ({ since: s, by: null }));
        add(taskId, { duty: "join_requests", waiting, ignored: summarize(since), undecided: null });
      }
    }),
  ]);
  // One "past shifts to mark" per task: a shift manager's own task can also
  // organise shifts.
  for (const [taskId, since] of organisedMarks) {
    const duties = found.get(taskId) ?? [];
    const granted = duties.find((d) => d.duty === "shift_marks");
    const waiting = [...(granted?.waiting ?? []), ...since.map((s) => ({ since: s, by: null }))];
    found.set(taskId, [
      ...duties.filter((d) => d !== granted),
      { duty: "shift_marks", waiting, ignored: summarize(waiting.map((w) => w.since)), undecided: null },
    ]);
  }
  return found;
}

// The Programme, Kitchen and Spatial planning pages show one event at a time, and
// the list outside every event only when there is no event to show. So while one
// is open, a leftover from before it can't be opened, and what can't be opened
// isn't being ignored. (The budget's own page always has its list.)
async function scopesWithoutAPage(duty: GrantedDuty, owners: HeldTask[]): Promise<Set<string>> {
  if (!isLookDuty(duty) || duty === "budget_proposals") return new Set();
  const eventless = owners.filter((t) => t.cycleId === null).map((t) => t.communityId);
  if (eventless.length === 0) return new Set();
  const open = await db
    .selectDistinct({ communityId: cycle.communityId })
    .from(cycle)
    .where(and(inArray(cycle.communityId, eventless), isNull(cycle.closedAt)));
  return new Set(open.map((c) => scopeKey({ communityId: c.communityId, cycleId: null })));
}

// A request to join is answered by whoever canResolveJoinRequest
// (../tasks/join-requests.ts) says: the task's own holders, or, for a
// coordination_approved task, the coordination covering it, falling back to the
// holders when no one else has that authority. The same rule, asked of tasks:
// the request waits on the task that puts its answerer in a position to answer.
async function loadJoinRequests(heldById: Map<string, HeldTask>, communityIds: string[]): Promise<Map<string, Date[]>> {
  const waiting = new Map<string, Date[]>();
  const requests = await db
    .select({
      taskId: taskJoinRequest.taskId,
      requesterId: taskJoinRequest.memberId,
      since: taskJoinRequest.requestedAt,
      openness: task.openness,
      communityId: task.communityId,
      branchId: task.branchId,
      cycleId: task.cycleId,
    })
    .from(taskJoinRequest)
    .innerJoin(task, eq(task.id, taskJoinRequest.taskId))
    .where(
      and(
        inArray(task.communityId, communityIds),
        eq(taskJoinRequest.status, "pending"),
        ne(task.status, "done"),
        notInClosedEvent(task.cycleId),
      ),
    );
  if (requests.length === 0) return waiting;

  const [holders, coordinators, open] = await Promise.all([
    db
      .select({
        taskId: taskAssignment.taskId,
        memberId: taskAssignment.memberId,
        isCoordinationSlot: taskAssignment.isCoordinationSlot,
      })
      .from(taskAssignment)
      .where(and(inArray(taskAssignment.taskId, [...new Set(requests.map((r) => r.taskId))]), holdsGrants)),
    db
      .select({
        taskId: task.id,
        communityId: task.communityId,
        branchId: task.branchId,
        cycleId: task.cycleId,
        moduleKey: permissionGrant.moduleKey,
        memberId: taskAssignment.memberId,
      })
      .from(permissionGrant)
      .innerJoin(task, eq(task.id, permissionGrant.taskId))
      .innerJoin(taskAssignment, and(eq(taskAssignment.taskId, task.id), holdsGrants))
      .where(
        and(
          inArray(permissionGrant.communityId, communityIds),
          inArray(permissionGrant.moduleKey, [...COORDINATION_MODULE_KEYS]),
        ),
      ),
    db
      .selectDistinct({ communityId: openPermissionGrant.communityId })
      .from(openPermissionGrant)
      .where(
        and(
          inArray(openPermissionGrant.communityId, communityIds),
          inArray(openPermissionGrant.moduleKey, [...COORDINATION_MODULE_KEYS]),
        ),
      ),
  ]);
  const openCommunities = new Set(open.map((o) => o.communityId));

  for (const r of requests) {
    const others = holders.filter((h) => h.taskId === r.taskId && h.memberId !== r.requesterId);
    const ownTask = others.length > 0 ? [r.taskId] : [];
    let answerers = ownTask;
    if (r.openness === "coordination_approved") {
      // Placement first, module second, as in ../coordination.ts: a grant placed
      // in an event covers that event, whichever of the two it is.
      const covering = coordinators
        .filter((c) => c.communityId === r.communityId && c.memberId !== r.requesterId)
        .filter((c) =>
          c.cycleId !== null
            ? c.cycleId === r.cycleId
            : c.moduleKey === "community_coordination" || c.branchId === r.branchId,
        )
        .map((c) => c.taskId);
      if (others.some((h) => h.isCoordinationSlot)) covering.push(r.taskId);
      if (covering.length > 0) answerers = covering;
      else if (openCommunities.has(r.communityId)) answerers = [];
    }
    for (const taskId of new Set(answerers)) {
      if (heldById.has(taskId)) waiting.set(taskId, [...(waiting.get(taskId) ?? []), r.since]);
    }
  }
  return waiting;
}

/**
 * Somebody opened the list a duty comes in on. It counts when they really hold
 * a task that makes the list theirs, and then for every task that does, since
 * the people on them share it. A View-as session is somebody else looking, so it
 * takes the page's whole viewing context rather than a member.
 *
 * Call it before the page reads the list: an item arriving in between is then
 * still new, rather than marked as seen by someone it was never shown to.
 */
export async function recordDutyLook(
  context: { real: Member | null; viewAs: unknown },
  duty: LookDuty,
  cycleId: string | null,
): Promise<void> {
  const { real, viewAs } = context;
  if (!real || viewAs) return;
  const rows = await db
    .select({
      taskId: task.id,
      memberId: taskAssignment.memberId,
      attentionReason: task.attentionReason,
    })
    .from(permissionGrant)
    .innerJoin(task, eq(task.id, permissionGrant.taskId))
    .innerJoin(taskAssignment, and(eq(taskAssignment.taskId, task.id), holdsGrants))
    .where(
      and(
        eq(permissionGrant.communityId, real.communityId),
        eq(permissionGrant.moduleKey, GRANTED_DUTIES[duty].grant),
        cycleId === null ? isNull(task.cycleId) : eq(task.cycleId, cycleId),
      ),
    );
  if (!rows.some((r) => r.memberId === real.id)) return;

  const taskIds = [...new Set(rows.map((r) => r.taskId))];
  await db
    .insert(dutyLook)
    .values(taskIds.map((taskId) => ({ taskId, duty, lookedAt: sql`now()` })))
    .onConflictDoUpdate({ target: [dutyLook.taskId, dutyLook.duty], set: { lookedAt: sql`now()`, toldAt: null } });

  // The flag was asking for exactly this, so it goes now, not at the next tick.
  const answered = rows.filter((r) => r.attentionReason?.kind === "duty_ignored" && r.attentionReason.duty === duty);
  if (answered.length > 0) await recomputeAttentionLevels({ taskIds: [...new Set(answered.map((r) => r.taskId))] });
}
