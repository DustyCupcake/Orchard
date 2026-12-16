import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { cycle, openPermissionGrant, permissionGrant, task, taskAssignment, branch } from "@/db/schema";
import { holdsGrants } from "@/lib/grant-pause";
import { canReadArea, reachableAreas, type AgentContext } from "../auth";
import { AGENT_AREA_LABELS } from "../areas";
import { resolveCurationSummary } from "./curation";
import { untrustedFields } from "./untrusted";

// docs/plans/mcp-interface-plan.md §4. Not a promise: authority changes live
// (D1), and this is the answer as of this call. It exists so an agent can say
// "you don't hold Kitchen" before trying, instead of trying.
//
// It says no more than the token may read. Always: the member, the community's
// name, and what this connection itself is and can reach (that is how an agent
// learns it can reach nothing). The rest is from areas, and is left out unless
// the area is ticked, open and in the token's scopes: the community's time zone
// and modules need some reachable area to be of use, and the authority the
// member holds is derived from, and names, tasks, so it is the Tasks area's.
export async function whoami(ctx: AgentContext) {
  const { member, community: communityRow, token } = ctx;
  const reach = reachableAreas(ctx);
  const anyArea = [...reach.values()].some((verbs) => verbs.has("read"));
  const readsTasks = canReadArea(ctx, "tasks");

  const base = {
    member: { id: member.id, name: member.name },
    community: {
      id: communityRow.id,
      name: communityRow.name,
      ...(anyArea ? { time_zone: communityRow.timeZone } : {}),
    },
    ...(anyArea ? { enabled_modules: communityRow.modulesEnabled } : {}),
    token: {
      label: token.label,
      scopes: token.scopes,
      expires_at: token.expiresAt.toISOString(),
    },
    community_agent_access: communityRow.agentAccess,
    // What this token can actually use right now: scoped, opened by the
    // community, and not over the community's ceiling.
    reachable_areas: [...reach.entries()].map(([area, verbs]) => ({
      area,
      label: AGENT_AREA_LABELS[area],
      verbs: [...verbs],
    })),
  };
  // Names are member-written text: marked like any other (D8).
  const marked = (fields: string[]) => untrustedFields(null, ["member.name", "community.name", "token.label", ...fields]);

  if (!readsTasks) {
    return {
      ...base,
      ...marked([]),
      note: "This token can't read any area that shows the authority the member holds, so none is listed. Authority is evaluated on every call; nothing here lets an agent act as anyone other than this member.",
    };
  }

  const rows = await db
    .select({
      moduleKey: permissionGrant.moduleKey,
      taskId: task.id,
      taskTitle: task.title,
      branchName: branch.name,
      cycleName: cycle.name,
      cycleId: task.cycleId,
    })
    .from(permissionGrant)
    .innerJoin(task, eq(task.id, permissionGrant.taskId))
    .innerJoin(branch, eq(branch.id, task.branchId))
    .leftJoin(cycle, eq(cycle.id, task.cycleId))
    // holdsGrants is the one authority rule: a shadow, a paused, lapsed or
    // displaced holder carries none of what the task grants.
    .innerJoin(taskAssignment, and(eq(taskAssignment.taskId, task.id), holdsGrants))
    .where(
      and(
        eq(permissionGrant.communityId, member.communityId),
        eq(task.communityId, member.communityId),
        eq(taskAssignment.memberId, member.id),
      ),
    );

  const open = await db
    .select({ moduleKey: openPermissionGrant.moduleKey })
    .from(openPermissionGrant)
    .where(eq(openPermissionGrant.communityId, member.communityId));
  const curation = await resolveCurationSummary(member);

  return {
    ...base,
    ...marked([
      "authority.held[].via_task.title",
      "authority.held[].event",
      "authority.held[].branch",
      "curation.covers.branches",
      "curation.covers.events",
    ]),
    // The member's own authority, as the app derives it: the permission
    // grants on tasks they currently hold. A scope is "community" for a task
    // placed in no event, otherwise that event.
    authority: {
      held: rows.map((r) => ({
        module_key: r.moduleKey,
        scope: r.cycleId ? "event" : "community",
        event: r.cycleName,
        branch: r.branchName,
        via_task: { id: r.taskId, title: r.taskTitle },
        ...untrustedFields(null, ["via_task.title", "event", "branch"]),
      })),
      open_to_everyone: open.map((o) => o.moduleKey),
    },
    // What the member may shape in Tasks (docs/plans/mcp-interface-plan.md §4,
    // D9): the gate's own answer, so an agent and its member can see what
    // task-writing tools would be allowed before using one. `open` means curation
    // is open to everyone here, and then everything is covered; `admin_fallback`
    // means being an Admin reaches anywhere the coverage doesn't.
    curation,
    note: "Authority is evaluated on every call, so this can change. Nothing here lets an agent act as anyone other than this member.",
  };
}
