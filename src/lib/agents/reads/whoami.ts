import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { cycle, openPermissionGrant, permissionGrant, task, taskAssignment, branch } from "@/db/schema";
import { reachableAreas, type AgentContext } from "../auth";
import { AGENT_AREA_LABELS } from "../areas";
import { untrustedFields } from "./untrusted";

// docs/plans/mcp-interface-plan.md §4. Not a promise: authority changes live
// (D1), and this is the answer as of this call. It exists so an agent can say
// "you don't hold Kitchen" before trying, instead of trying.
export async function whoami(ctx: AgentContext) {
  const { member, community: communityRow, token } = ctx;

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
    .innerJoin(taskAssignment, and(eq(taskAssignment.taskId, task.id), eq(taskAssignment.isShadow, false)))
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

  const reach = reachableAreas(ctx);

  return {
    member: { id: member.id, name: member.name },
    community: { id: communityRow.id, name: communityRow.name, time_zone: communityRow.timeZone },
    enabled_modules: communityRow.modulesEnabled,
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
    note: "Authority is evaluated on every call, so this can change. Nothing here lets an agent act as anyone other than this member.",
  };
}
