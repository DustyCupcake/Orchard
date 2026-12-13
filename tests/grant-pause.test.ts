import { beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { taskAssignment } from "@/db/schema";
import { isBackstopForScope } from "@/lib/backstop";
import { holdsBudgetGrant } from "@/lib/budget/owner";
import { isConflictTeamMember, listConflictTeamMemberIds } from "@/lib/conflict";
import { isCoordinationHolder } from "@/lib/coordination";
import { isRealCuratorFor } from "@/lib/curation";
import { ForbiddenError } from "@/lib/errors";
import { isEventSchedulingOwner } from "@/lib/event-scheduling/conflicts";
import { isKitchenOwner } from "@/lib/kitchen/access";
import { isShiftManagerForScope, listShiftManagerScopesForMember } from "@/lib/shifts/management";
import { isAnnouncementTaskHolder } from "@/lib/messages";
import { isMediationMember } from "@/lib/recruitment/mediation";
import { isRecruitmentTaskHolder, listHeldRecruitmentScopes } from "@/lib/recruitment/access";
import { isAdminHolder, requireAdmins } from "@/lib/settings/admins";
import { isSpatialPlanningHolder } from "@/lib/spatial-planning/access";
import { isSupportHolder } from "@/lib/view-as";
import { listHoldersOfTasks, type PermissionModuleKey } from "@/lib/permissions";
import { createFixtures, holdAdminsTask, holdGrantTask, insertMember, resetDatabase } from "./helpers";

// Slice 7b (docs/plans/permissions-overhaul-plan.md §2.8): a handler of a conduct
// objection can pause a holder's grants. There is no single holder query behind
// the authority resolvers, so the pause is one column every resolver reads
// (src/lib/grant-pause.ts). This file tests it per module family, and walks the
// source so a resolver added later cannot forget it.

async function setPaused(taskId: string, memberId: string, paused: boolean) {
  await db
    .update(taskAssignment)
    .set({ grantsPausedAt: paused ? new Date() : null })
    .where(and(eq(taskAssignment.taskId, taskId), eq(taskAssignment.memberId, memberId)));
}

describe("a paused holder lacks the grants of that task, per module family", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  // One holder, one task granting `moduleKey`: authority, then paused (none), then resumed (back).
  async function sweep(
    moduleKey: PermissionModuleKey,
    check: (m: Awaited<ReturnType<typeof insertMember>>, fx: Awaited<ReturnType<typeof createFixtures>>) => Promise<boolean>,
  ) {
    const fx = await createFixtures();
    const carol = await insertMember(fx.community.id, "Carol");
    // Carol is the one real admin, so alice is an ordinary member and the latch is set.
    await holdAdminsTask(carol, fx.branch.id);
    const t = await holdGrantTask(fx.alice, fx.branch.id, moduleKey);
    expect(await check(fx.alice, fx), `${moduleKey}: holds before the pause`).toBe(true);
    // Somebody else's pause never touches her.
    await setPaused(t.id, carol.id, true);
    expect(await check(fx.alice, fx), `${moduleKey}: unaffected by another holder's pause`).toBe(true);
    await setPaused(t.id, fx.alice.id, true);
    expect(await check(fx.alice, fx), `${moduleKey}: lacks it while paused`).toBe(false);
    await setPaused(t.id, fx.alice.id, false);
    expect(await check(fx.alice, fx), `${moduleKey}: has it back on resume`).toBe(true);
  }

  it("admin (admins.ts: requireAdmins, isAdminHolder)", async () => {
    await sweep("admin", (m) => isAdminHolder(m));
    await resetDatabase();
    const fx = await createFixtures();
    const t = await holdAdminsTask(fx.alice, fx.branch.id);
    await expect(requireAdmins(fx.alice)).resolves.toBeUndefined();
    await setPaused(t.id, fx.alice.id, true);
    await expect(requireAdmins(fx.alice)).rejects.toBeInstanceOf(ForbiddenError);
    await setPaused(t.id, fx.alice.id, false);
    await expect(requireAdmins(fx.alice)).resolves.toBeUndefined();
  });

  it("curation (curation.ts)", async () => {
    await sweep("task_curation", (m, fx) => isRealCuratorFor(m, { branchId: fx.branch.id, cycleId: null }));
    await resetDatabase();
    await sweep("community_task_curation", (m, fx) => isRealCuratorFor(m, { branchId: fx.branch.id, cycleId: null }));
  });

  it("coordination (coordination.ts), branch and community", async () => {
    await sweep("branch_coordination", (m, fx) => isCoordinationHolder(m, fx.branch.id));
    await resetDatabase();
    await sweep("community_coordination", (m, fx) => isCoordinationHolder(m, fx.branch.id));
  });

  it("backstop (backstop.ts)", async () => {
    await sweep("backstop", (m) => isBackstopForScope(m, null));
  });

  it("budget (budget/owner.ts holdsBudgetGrant)", async () => {
    await sweep("budget", (m) => holdsBudgetGrant(m, { cycleId: null }));
  });

  it("kitchen (kitchen/access.ts)", async () => {
    await sweep("kitchen", (m) => isKitchenOwner(m));
  });

  it("the module helpers in permissions.ts and beside it: recruitment, mediation, conflict team, support, announcements, scheduling, spatial planning, shifts", async () => {
    await sweep("recruitment", async (m) => (await isRecruitmentTaskHolder(m)) && (await listHeldRecruitmentScopes(m)).size > 0);
    await resetDatabase();
    await sweep("recruitment_mediation", (m) => isMediationMember(m));
    await resetDatabase();
    await sweep("conflict_team", async (m, fx) => (await isConflictTeamMember(m)) && (await listConflictTeamMemberIds(fx.community.id)).includes(m.id));
    await resetDatabase();
    await sweep("support", (m) => isSupportHolder(m));
    await resetDatabase();
    await sweep("announcements", (m) => isAnnouncementTaskHolder(m));
    await resetDatabase();
    await sweep("event_scheduling_owner", (m) => isEventSchedulingOwner(m));
    await resetDatabase();
    await sweep("spatial_planning", (m, fx) => isSpatialPlanningHolder(m, fx.community));
    await resetDatabase();
    await sweep("shift_management", async (m) => (await isShiftManagerForScope(m, null)) && (await listShiftManagerScopesForMember(m)).length > 0);
  });

  it("listHoldersOfTasks does not count a paused holder as one", async () => {
    const fx = await createFixtures();
    const t = await holdGrantTask(fx.alice, fx.branch.id, "kitchen");
    expect((await listHoldersOfTasks([t.id])).map((h) => h.memberId)).toEqual([fx.alice.id]);
    await setPaused(t.id, fx.alice.id, true);
    expect(await listHoldersOfTasks([t.id])).toEqual([]);
  });

  it("pausing one task's grants leaves the same person's other tasks alone", async () => {
    const fx = await createFixtures();
    const kitchen = await holdGrantTask(fx.alice, fx.branch.id, "kitchen");
    await holdGrantTask(fx.alice, fx.branch.id, "support");
    await setPaused(kitchen.id, fx.alice.id, true);
    expect(await isKitchenOwner(fx.alice)).toBe(false);
    expect(await isSupportHolder(fx.alice)).toBe(true);
  });
});

// The part that keeps it honest: any file that reads task_assignment AND decides
// authority from a grant has to apply the pause. A new resolver that joins the two
// and forgets fails here, with the file named. The allowlist is files that touch
// both but never answer "does this member hold a task that grants X".
describe("every grant resolver applies the pause", () => {
  const ALLOWED_WITHOUT_PAUSE: Record<string, string> = {
    "src/lib/accompaniment.ts": "picks a stand-in author for a system-made task; not an authority question",
    "src/lib/cycles/crud.ts": "copies a backstop grant and its holder into a cloned event",
    "src/lib/tasks/crud.ts": "task CRUD: placement, deletion, who is listed on a task",
  };

  function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full, out);
      else if (/\.tsx?$/.test(name)) out.push(full);
    }
    return out;
  }

  it("no file joins task_assignment to a grant without grant-pause", () => {
    const missing: string[] = [];
    for (const file of walk("src/lib")) {
      if (file.endsWith("grant-pause.ts")) continue;
      const text = readFileSync(file, "utf8");
      const readsAssignments = text.includes("taskAssignment");
      const readsGrants = /permissionGrant|listGrantingTaskIds|listGrantingTaskIdsForScope|listConferringAdminTaskIds/.test(text);
      if (!readsAssignments || !readsGrants) continue;
      if (text.includes("holdsGrants")) continue;
      if (ALLOWED_WITHOUT_PAUSE[file]) continue;
      missing.push(file);
    }
    expect(missing).toEqual([]);
  });
});
