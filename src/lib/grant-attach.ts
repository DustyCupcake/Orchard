import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { task } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { listLinkedModuleKeys } from "./branch-permission-modules";
import { resolveCurationCoverage } from "./curation";
import { ForbiddenError, NotFoundError } from "./errors";
import {
  addPermissionGrant,
  isSensitivePermissionModule,
  listModuleKeysGrantedByTask,
  PERMISSION_MODULE_KEYS,
  PERMISSION_MODULE_LABELS,
  removePermissionGrant,
  TASK_GRANTABLE_PERMISSION_MODULE_KEYS,
  type PermissionModuleKey,
} from "./permissions";
import { isAdmin } from "./settings/admins";
import { getTaskRef, notifyTaskHolders } from "./task-change-notice";

type Member = typeof memberTable.$inferSelect;

// Who may attach (or remove) which permission grant on a task — the grant
// tiers of docs/plans/permissions-overhaul-plan.md §2.2, resolved in the
// order of §3:
//
// 1. Sensitive modules (SENSITIVE_PERMISSION_MODULE_KEYS) are for an admin
//    and nobody else, whatever curation says, open or closed. "Admin" is
//    requireAdmins' answer (isAdmin), so the Admins bootstrap counts: in a
//    community that has never claimed an Admins task every member is an
//    admin, and has to be, or a fresh community could never set itself up.
//    A community that wants the strict reading holds its Admins task, which
//    is also what every other Settings write already asks.
// 2. Otherwise the task must sit inside the actor's curation scope; an
//    admin's scope is everything.
// 3. Community-level curation (community-wide, or an event-placed
//    curation task covering the task's event) may attach every non-sensitive
//    module on tasks it covers. Curation that is merely *open to everyone*
//    does not count here (see resolveGrantAttach): open is the shipped
//    default and must not widen who can hand out permissions.
// 4. Branch-level curation (a cycle-less task_curation task for the task's
//    branch) may attach branch_coordination and task_curation outright (to
//    hand the role off or share it), and any other non-sensitive module the
//    admin has linked to that branch. Never the community-wide pair
//    (community_coordination, community_task_curation): those are the
//    community-level curators' to hand out.
//
// The reach of an attached grant is still the task's own placement, so a
// curator handing out kitchen on a Fruit task gives kitchen for that task's
// event, exactly as an admin attaching it there would.

// Modules whose attach is community-level only.
const COMMUNITY_LEVEL_ONLY_MODULES: ReadonlySet<PermissionModuleKey> = new Set<PermissionModuleKey>([
  "community_coordination",
  "community_task_curation",
]);

// Modules a branch curator may attach in their branch with no admin link.
const BRANCH_CURATOR_MODULES: ReadonlySet<PermissionModuleKey> = new Set<PermissionModuleKey>([
  "branch_coordination",
  "task_curation",
]);

// The part of a task the decision reads: where it sits.
export interface GrantTaskPlacement {
  communityId: string;
  branchId: string;
  cycleId: string | null;
}

export type GrantAttachDecision = { allowed: true } | { allowed: false; reason: string };

const REASON_SENSITIVE = "Only an admin can attach this permission.";
const REASON_OUT_OF_SCOPE = "Only a curator of this task's branch or event can attach permissions to it.";
const REASON_COMMUNITY_LEVEL = "Only community curators and admins can attach this permission.";
const REASON_UNLINKED = "An admin has not linked this permission to this branch.";

// One resolution for any number of modules on one task: the curation
// coverage, the admin answer and the branch's links are each read once.
// The UI reads the whole map (to disable what the viewer cannot attach and
// say why); the server reads the map for the modules a request touches.
export async function resolveGrantAttach(
  actor: Member,
  placement: GrantTaskPlacement,
  moduleKeys: readonly PermissionModuleKey[] = PERMISSION_MODULE_KEYS,
): Promise<Map<PermissionModuleKey, GrantAttachDecision>> {
  const decisions = new Map<PermissionModuleKey, GrantAttachDecision>();
  const no = (reason: string): GrantAttachDecision => ({ allowed: false, reason });
  const yes: GrantAttachDecision = { allowed: true };

  // A task of another community reads as out of scope for everything.
  if (placement.communityId !== actor.communityId) {
    for (const k of moduleKeys) decisions.set(k, no(REASON_OUT_OF_SCOPE));
    return decisions;
  }

  const admin = await isAdmin(actor);
  const needsOrdinary = moduleKeys.some((k) => !isSensitivePermissionModule(k));

  // Admin first: it settles every module, sensitive or not, and spares the
  // curation reads.
  if (admin || !needsOrdinary) {
    for (const k of moduleKeys) {
      decisions.set(k, admin ? yes : no(REASON_SENSITIVE));
    }
    return decisions;
  }

  // Granted curation only, never the open default: curation ships open to
  // everyone, and (plan §4, "rollout without changing anyone's behavior")
  // that must not let every member hand out permissions, which only an admin
  // could until now. Same rule as deleting someone else's task
  // (isRealCuratorFor). Closed or open, the same people can attach.
  const coverage = await resolveCurationCoverage(actor, { ignoreOpen: true });
  const communityLevel =
    coverage.communityWide ||
    (placement.cycleId !== null && coverage.cycleIds.has(placement.cycleId));
  const branchLevel = coverage.branchIds.has(placement.branchId);
  const linked = branchLevel && !communityLevel
    ? await listLinkedModuleKeys(actor.communityId, placement.branchId)
    : new Set<PermissionModuleKey>();

  for (const k of moduleKeys) {
    if (isSensitivePermissionModule(k)) decisions.set(k, no(REASON_SENSITIVE));
    else if (communityLevel) decisions.set(k, yes);
    else if (!branchLevel) decisions.set(k, no(REASON_OUT_OF_SCOPE));
    else if (COMMUNITY_LEVEL_ONLY_MODULES.has(k)) decisions.set(k, no(REASON_COMMUNITY_LEVEL));
    else if (BRANCH_CURATOR_MODULES.has(k) || linked.has(k)) decisions.set(k, yes);
    else decisions.set(k, no(REASON_UNLINKED));
  }
  return decisions;
}

export async function canAttachGrant(
  actor: Member,
  placement: GrantTaskPlacement,
  moduleKey: PermissionModuleKey,
): Promise<boolean> {
  const decisions = await resolveGrantAttach(actor, placement, [moduleKey]);
  return decisions.get(moduleKey)?.allowed ?? false;
}

export async function requireCanAttachGrant(
  actor: Member,
  placement: GrantTaskPlacement,
  moduleKey: PermissionModuleKey,
): Promise<void> {
  const decisions = await resolveGrantAttach(actor, placement, [moduleKey]);
  const d = decisions.get(moduleKey);
  if (!d || !d.allowed) {
    throw new ForbiddenError(`${PERMISSION_MODULE_LABELS[moduleKey]}: ${d && !d.allowed ? d.reason : REASON_OUT_OF_SCOPE}`);
  }
}

// The placement of a task by id, NotFound for one in another community.
export async function getGrantTaskPlacement(actor: Member, taskId: string): Promise<GrantTaskPlacement> {
  const [row] = await db
    .select({ communityId: task.communityId, branchId: task.branchId, cycleId: task.cycleId })
    .from(task)
    .where(and(eq(task.id, taskId), eq(task.communityId, actor.communityId)));
  if (!row) throw new NotFoundError("Task not found");
  return row;
}

// The task-side write: make this task grant exactly `selected`, as far as the
// actor may. Diffs against a fresh read of what the task grants now (never a
// render-time snapshot, so a concurrent change is not clobbered) and touches
// only modules that differ. A module the actor may not attach or remove is
// left as it is, silently — the form posts the whole checked set, and a
// curator who cannot change a module must not lose it because it was absent
// from what they could submit. Returns what was applied and what was kept
// back so a caller can report it.
export async function applyTaskGrantSelection(
  actor: Member,
  taskId: string,
  selected: ReadonlySet<string>,
): Promise<{ added: PermissionModuleKey[]; removed: PermissionModuleKey[]; kept: PermissionModuleKey[] }> {
  const result = { added: [] as PermissionModuleKey[], removed: [] as PermissionModuleKey[], kept: [] as PermissionModuleKey[] };
  const placement = await getGrantTaskPlacement(actor, taskId);
  const current = await listModuleKeysGrantedByTask(actor.communityId, taskId);
  const changed = TASK_GRANTABLE_PERMISSION_MODULE_KEYS.filter((k) => selected.has(k) !== current.has(k));
  if (changed.length === 0) return result;

  const decisions = await resolveGrantAttach(actor, placement, changed);
  for (const moduleKey of changed) {
    if (!decisions.get(moduleKey)?.allowed) {
      result.kept.push(moduleKey);
    } else if (selected.has(moduleKey)) {
      await addPermissionGrant(actor, moduleKey, taskId, { notify: false });
      result.added.push(moduleKey);
    } else {
      await removePermissionGrant(actor, moduleKey, taskId, { notify: false });
      result.removed.push(moduleKey);
    }
  }
  // One notice for the whole selection, not one per module.
  const parts = [
    ...(result.added.length > 0 ? [`added ${result.added.map((k) => PERMISSION_MODULE_LABELS[k]).join(", ")}`] : []),
    ...(result.removed.length > 0 ? [`removed ${result.removed.map((k) => PERMISSION_MODULE_LABELS[k]).join(", ")}`] : []),
  ];
  if (parts.length > 0) {
    const ref = await getTaskRef(taskId);
    if (ref) await notifyTaskHolders(actor, ref, `changed what this task grants: ${parts.join("; ")}`);
  }
  return result;
}
