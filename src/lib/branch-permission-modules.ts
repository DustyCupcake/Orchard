import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { branch, branchPermissionModule } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { AppError, NotFoundError } from "./errors";
import { isSensitivePermissionModule, PERMISSION_MODULE_KEYS, PERMISSION_MODULE_LABELS, type PermissionModuleKey } from "./permissions";
import { recordSettingChanges } from "./settings/history";
import { requireAdmins } from "./settings/admins";

type Member = typeof memberTable.$inferSelect;

// The branch ↔ module links (docs/plans/permissions-overhaul-plan.md §2.2):
// which non-sensitive modules the curators of a branch may hand out on tasks
// in that branch. Only an admin edits them — they are the one thing that has
// to come from someone who knows how the community is set up — and every
// change goes to settings_change like the other permission settings.

// The modules a branch may be linked to: every module that is not
// sensitive. The tier is a constant (permissions.ts), not a setting.
export const LINKABLE_PERMISSION_MODULE_KEYS: readonly PermissionModuleKey[] = PERMISSION_MODULE_KEYS.filter(
  (k) => !isSensitivePermissionModule(k),
);

export type BranchPermissionLink = { branchId: string; moduleKey: PermissionModuleKey };

// Every link in the community — what the Settings editor renders.
export async function listBranchPermissionLinks(communityId: string): Promise<BranchPermissionLink[]> {
  return db
    .select({ branchId: branchPermissionModule.branchId, moduleKey: branchPermissionModule.moduleKey })
    .from(branchPermissionModule)
    .where(eq(branchPermissionModule.communityId, communityId));
}

// The modules linked to one branch — what canAttachGrant reads for a branch
// curator.
export async function listLinkedModuleKeys(communityId: string, branchId: string): Promise<Set<PermissionModuleKey>> {
  const rows = await db
    .select({ moduleKey: branchPermissionModule.moduleKey })
    .from(branchPermissionModule)
    .where(and(eq(branchPermissionModule.communityId, communityId), eq(branchPermissionModule.branchId, branchId)));
  return new Set(rows.map((r) => r.moduleKey));
}

async function requireBranchInCommunity(communityId: string, branchId: string) {
  const [row] = await db
    .select({ id: branch.id, name: branch.name })
    .from(branch)
    .where(and(eq(branch.id, branchId), eq(branch.communityId, communityId)));
  if (!row) throw new NotFoundError("Branch not found in your community");
  return row;
}

function requireLinkableModule(moduleKey: PermissionModuleKey) {
  if (!(PERMISSION_MODULE_KEYS as readonly string[]).includes(moduleKey)) {
    throw new AppError("Unknown permission module");
  }
  // A link would let a branch curator attach the module; the sensitive tier
  // is admin-only by definition.
  if (isSensitivePermissionModule(moduleKey)) {
    throw new AppError(`${PERMISSION_MODULE_LABELS[moduleKey]} is admin-only and cannot be linked to a branch`);
  }
}

// Admin-gated with requireAdmins (so the Admins bootstrap counts, as it does
// for every Settings write). Adding an existing link is a no-op with no log
// line, like addPermissionGrant.
export async function addBranchPermissionLink(
  actor: Member,
  branchId: string,
  moduleKey: PermissionModuleKey,
): Promise<void> {
  await requireAdmins(actor);
  requireLinkableModule(moduleKey);
  const b = await requireBranchInCommunity(actor.communityId, branchId);
  await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(branchPermissionModule)
      .values({ communityId: actor.communityId, branchId, moduleKey })
      .onConflictDoNothing()
      .returning({ moduleKey: branchPermissionModule.moduleKey });
    if (inserted.length === 0) return;
    await recordSettingChanges(tx, {
      actor,
      entity: "permission_grant",
      action: "created",
      entityId: branchId,
      entityLabel: `Branch link: ${b.name}`,
      current: {},
      changes: { branchLinkedModule: PERMISSION_MODULE_LABELS[moduleKey] },
    });
  });
}

export async function removeBranchPermissionLink(
  actor: Member,
  branchId: string,
  moduleKey: PermissionModuleKey,
): Promise<void> {
  await requireAdmins(actor);
  const b = await requireBranchInCommunity(actor.communityId, branchId);
  await db.transaction(async (tx) => {
    const removed = await tx
      .delete(branchPermissionModule)
      .where(
        and(
          eq(branchPermissionModule.communityId, actor.communityId),
          eq(branchPermissionModule.branchId, branchId),
          eq(branchPermissionModule.moduleKey, moduleKey),
        ),
      )
      .returning({ moduleKey: branchPermissionModule.moduleKey });
    if (removed.length === 0) return;
    await recordSettingChanges(tx, {
      actor,
      entity: "permission_grant",
      action: "deleted",
      entityId: branchId,
      entityLabel: `Branch link: ${b.name}`,
      current: { branchLinkedModule: PERMISSION_MODULE_LABELS[moduleKey] },
      changes: { branchLinkedModule: null },
    });
  });
}

// Make a branch's links exactly `moduleKeys` — what the Settings editor
// submits. Diffs against the current links, so only real changes are written
// and logged. A sensitive or unknown key refuses the whole save, unwritten.
export async function setBranchPermissionLinks(
  actor: Member,
  branchId: string,
  moduleKeys: readonly PermissionModuleKey[],
): Promise<void> {
  await requireAdmins(actor);
  for (const k of moduleKeys) requireLinkableModule(k);
  await requireBranchInCommunity(actor.communityId, branchId);
  const wanted = new Set(moduleKeys);
  const current = await listLinkedModuleKeys(actor.communityId, branchId);
  for (const k of wanted) if (!current.has(k)) await addBranchPermissionLink(actor, branchId, k);
  for (const k of current) if (!wanted.has(k)) await removeBranchPermissionLink(actor, branchId, k);
}
