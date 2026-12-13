import { and, asc, eq, isNull, or } from "drizzle-orm";
import { db } from "@/db";
import { member, permissionGrant, task, taskAssignment } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { ForbiddenError } from "./errors";
import { sendBackstopHardFlagEmail } from "./mailer";
import { notify } from "./notifications/dispatch";
import { holdsGrants } from "./grant-pause";

type Member = typeof memberTable.$inferSelect;

// The backstop module (docs/plans/archive/cycle-scope-remediation-plan.md §2.5/§4.7) —
// the standing, task-granted accountable holder for critical tasks in a
// scope. Scope comes from the granted task's own placement, exactly the
// §2.1 rule every other module uses: a task placed in cycle C is cycle
// C's backstop; a cycle-less task is the community/evergreen backstop,
// which covers only cycle-less criticals (D1 — strict, no reach into a
// cycle's data). A scope's backstop is whoever currently holds (non-shadow, non-outgoing) a
// backstop-granted task placed there. Several tasks may grant it and a task
// may have several holders (plan §2.3): every one of them is "the backstop"
// for the scope, with the same authority and told the same things.

// The real holders of every backstop-granted task in a scope, each member once,
// in a stable order (name, then id); empty when the scope has no filled
// backstop. cycleId null = the community/evergreen backstop. Shadows (a
// learner trailing a holder) and outgoing holders (already handing over)
// are not backstops.
export async function resolveBackstopHolders(
  communityId: string,
  cycleId: string | null,
): Promise<Member[]> {
  const rows = await db
    .select({ member })
    .from(permissionGrant)
    .innerJoin(task, eq(task.id, permissionGrant.taskId))
    .innerJoin(
      taskAssignment,
      and(
        eq(taskAssignment.taskId, task.id),
        eq(taskAssignment.isShadow, false),
        eq(taskAssignment.isOutgoing, false),
        holdsGrants,
      ),
    )
    .innerJoin(member, eq(member.id, taskAssignment.memberId))
    .where(
      and(
        eq(permissionGrant.communityId, communityId),
        eq(permissionGrant.moduleKey, "backstop"),
        eq(task.communityId, communityId),
        cycleId === null ? isNull(task.cycleId) : eq(task.cycleId, cycleId),
      ),
    )
    .orderBy(asc(member.name), asc(member.id));
  const seen = new Set<string>();
  const holders: Member[] = [];
  for (const r of rows) {
    if (seen.has(r.member.id)) continue;
    seen.add(r.member.id);
    holders.push(r.member);
  }
  return holders;
}

// Does this member hold any of the scope's backstop tasks?
export async function isBackstopForScope(actor: Member, cycleId: string | null): Promise<boolean> {
  const [row] = await db
    .select({ taskId: taskAssignment.taskId })
    .from(permissionGrant)
    .innerJoin(task, eq(task.id, permissionGrant.taskId))
    .innerJoin(
      taskAssignment,
      and(
        eq(taskAssignment.taskId, task.id),
        eq(taskAssignment.isShadow, false),
        eq(taskAssignment.isOutgoing, false),
        holdsGrants,
      ),
    )
    .where(
      and(
        eq(permissionGrant.communityId, actor.communityId),
        eq(permissionGrant.moduleKey, "backstop"),
        eq(task.communityId, actor.communityId),
        cycleId === null ? isNull(task.cycleId) : eq(task.cycleId, cycleId),
        eq(taskAssignment.memberId, actor.id),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export async function requireBackstopForScope(actor: Member, cycleId: string | null): Promise<Member> {
  if (!(await isBackstopForScope(actor, cycleId))) {
    throw new ForbiddenError("Only a holder of this scope's backstop task can do that");
  }
  return actor;
}

// Every scope where this member is currently the backstop — a list of
// placement cycleIds (null = the community/evergreen scope). Shared by
// the escalation queue's view-scope gating (§5.5: the scope's backstop
// sees its own cycle's segment only) and the board's duty segment.
export async function listBackstopScopesForMember(actor: Member): Promise<(string | null)[]> {
  const rows = await db
    .select({ cycleId: task.cycleId })
    .from(permissionGrant)
    .innerJoin(task, eq(task.id, permissionGrant.taskId))
    .innerJoin(taskAssignment, and(eq(taskAssignment.taskId, task.id), eq(taskAssignment.isShadow, false)))
    .where(
      and(
        eq(permissionGrant.communityId, actor.communityId),
        eq(permissionGrant.moduleKey, "backstop"),
        eq(task.communityId, actor.communityId),
        eq(taskAssignment.memberId, actor.id),
        eq(taskAssignment.isOutgoing, false),
        holdsGrants,
      ),
    );
  return [...new Set(rows.map((r) => r.cycleId))];
}

export interface BackstopScopeHolder {
  memberId: string;
  memberName: string;
}

// The backstop holder for each of the given scopes (cycleId null = the
// community/evergreen scope), in one query — what the board needs to
// render its "Backstop: {names}" markers across whatever cycles are in
// view. Every holder of every backstop task in a scope, each once, by name.
export async function listBackstopHoldersForScopes(
  communityId: string,
  cycleIds: (string | null)[],
): Promise<Map<string | null, BackstopScopeHolder[]>> {
  const byScope = new Map<string | null, BackstopScopeHolder[]>();
  if (cycleIds.length === 0) return byScope;

  const scopeConditions = cycleIds.map((cid) => (cid === null ? isNull(task.cycleId) : eq(task.cycleId, cid)));
  const rows = await db
    .select({
      cycleId: task.cycleId,
      memberId: taskAssignment.memberId,
      memberName: member.name,
    })
    .from(permissionGrant)
    .innerJoin(task, eq(task.id, permissionGrant.taskId))
    .innerJoin(
      taskAssignment,
      and(
        eq(taskAssignment.taskId, task.id),
        eq(taskAssignment.isShadow, false),
        eq(taskAssignment.isOutgoing, false),
        holdsGrants,
      ),
    )
    .innerJoin(member, eq(member.id, taskAssignment.memberId))
    .where(
      and(
        eq(permissionGrant.communityId, communityId),
        eq(permissionGrant.moduleKey, "backstop"),
        eq(task.communityId, communityId),
        or(...scopeConditions),
      ),
    )
    .orderBy(asc(member.name), asc(member.id));
  for (const r of rows) {
    const list = byScope.get(r.cycleId) ?? [];
    if (list.some((h) => h.memberId === r.memberId)) continue;
    list.push({ memberId: r.memberId, memberName: r.memberName });
    byScope.set(r.cycleId, list);
  }
  return byScope;
}

// D7 — the only backstop notification: when a critical task in a scope
// hard-flags (unclaimed past the deadline staleness tolerates), every holder
// of its scope's backstop is told. Browse-close is deliberately un-notified —
// the duty view and board marker already show it. Told by email unless they
// have turned email off, and by push if they have asked to be rung for it;
// `notify` applies those choices, and skips the email for a holder with no
// address to reach. A community/evergreen scope resolves cycleId null the
// same way.
export async function notifyBackstopOfHardFlag(input: {
  communityId: string;
  cycleId: string | null;
  taskId: string;
  taskTitle: string;
}): Promise<void> {
  const holders = await resolveBackstopHolders(input.communityId, input.cycleId);
  if (holders.length === 0) return;

  await notify({
    category: "backstop_hard_flag",
    recipientIds: holders.map((h) => h.id),
    push: {
      title: "A critical task has no one on it",
      body: input.taskTitle,
      url: `/tasks/${input.taskId}`,
      tag: `backstop:${input.taskId}`,
    },
    email: ({ address }) =>
      sendBackstopHardFlagEmail(address, {
        taskTitle: input.taskTitle,
        taskUrl: `/tasks/${input.taskId}`,
      }),
  });
}
