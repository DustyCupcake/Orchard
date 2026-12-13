import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { community, cycle, task, taskAssignment } from "@/db/schema";
import { ConflictError, ForbiddenError } from "@/lib/errors";
import { addPermissionGrant } from "@/lib/permissions";
import { isAdmin, isAdminHolder, requireAdmins } from "@/lib/settings/admins";
import { updateTask } from "@/lib/tasks";
import { createFixtures, holdGrantTask, insertMember, insertTask, resetDatabase } from "./helpers";

// Slice 7 of docs/plans/permissions-overhaul-plan.md (§2.7): admin succession by
// event. Events are told apart by their start date; "open" means not closed.

async function setup() {
  const fx = await createFixtures();
  const [spring] = await db
    .insert(cycle)
    .values({ communityId: fx.community.id, name: "Spring", status: "active", startDate: "2026-03-01" })
    .returning();
  const [autumn] = await db
    .insert(cycle)
    .values({ communityId: fx.community.id, name: "Autumn", status: "active", startDate: "2026-09-01" })
    .returning();
  const carol = await insertMember(fx.community.id, "Carol");
  const dave = await insertMember(fx.community.id, "Dave");
  return { ...fx, spring, autumn, carol, dave };
}
type Setup = Awaited<ReturnType<typeof setup>>;

async function closeEvent(id: string) {
  await db.update(cycle).set({ closedAt: new Date() }).where(eq(cycle.id, id));
}
async function latch(s: Setup) {
  await db.update(community).set({ adminsEverClaimed: true }).where(eq(community.id, s.community.id));
}
// An admin-granting task placed in `cycleId`, held by `holder` when given.
async function adminTask(s: Setup, cycleId: string | null, holder: { id: string } | null, title = "Admins") {
  const t = await insertTask(s.community.id, s.branch.id, s.alice.id, { title, cycleId, capacity: null, status: "unclaimed" });
  await addPermissionGrant(s.alice, "admin", t.id);
  if (holder) {
    await db.insert(taskAssignment).values({ taskId: t.id, memberId: holder.id });
    await db.update(task).set({ status: "claimed" }).where(eq(task.id, t.id));
  }
  return t;
}

describe("admin succession: one open event at a time", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("refuses to attach admin to a task in an open event while another open event has one", async () => {
    const s = await setup();
    await adminTask(s, s.spring.id, null, "Spring admins");

    const autumnTask = await insertTask(s.community.id, s.branch.id, s.alice.id, { cycleId: s.autumn.id });
    await expect(addPermissionGrant(s.alice, "admin", autumnTask.id)).rejects.toThrow(ConflictError);
    await expect(addPermissionGrant(s.alice, "admin", autumnTask.id)).rejects.toThrow(/Spring admins/);

    // Closing the other event clears the way.
    await closeEvent(s.spring.id);
    await addPermissionGrant(s.alice, "admin", autumnTask.id);
  });

  it("allows a second admin task in the same event, and any number of cycle-less ones", async () => {
    const s = await setup();
    await adminTask(s, s.spring.id, null, "One");
    await adminTask(s, s.spring.id, null, "Two");
    await adminTask(s, null, null, "Evergreen one");
    await adminTask(s, null, null, "Evergreen two");
  });

  it("does not count an event that is already closed", async () => {
    const s = await setup();
    await adminTask(s, s.spring.id, null);
    await closeEvent(s.spring.id);
    await adminTask(s, s.autumn.id, null, "Autumn admins");
  });

  it("refuses to move an admin-granting task into an open event with another open event's admin", async () => {
    const s = await setup();
    await adminTask(s, s.spring.id, null, "Spring admins");
    const floating = await adminTask(s, null, null, "Evergreen admins");
    // Alice is not yet a curator; let her curate so the move is allowed on its merits.
    await holdGrantTask(s.alice, s.branch.id, "community_task_curation");

    await expect(updateTask(s.alice, floating.id, { cycleId: s.autumn.id })).rejects.toThrow(ConflictError);
    // Moving it into the event that already has an admin task is fine.
    const moved = await updateTask(s.alice, floating.id, { cycleId: s.spring.id });
    expect(moved.cycleId).toBe(s.spring.id);
  });

  it("does not stop an ordinary task, or a different grant, moving into the other open event", async () => {
    const s = await setup();
    await adminTask(s, s.spring.id, null);
    const plain = await insertTask(s.community.id, s.branch.id, s.alice.id);
    await holdGrantTask(s.alice, s.branch.id, "community_task_curation");
    await updateTask(s.alice, plain.id, { cycleId: s.autumn.id });
    await holdGrantTask(s.carol, s.branch.id, "kitchen", s.autumn.id);
  });
});

describe("admin succession: a newer event's admin replaces an older one's", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("keeps the old admin working until the new task has a holder, even after the new event's own admin appears", async () => {
    const s = await setup();
    await adminTask(s, s.spring.id, s.carol, "Spring admins");
    await closeEvent(s.spring.id);
    const autumn = await adminTask(s, s.autumn.id, null, "Autumn admins");
    await latch(s);

    // No gap: the new task exists, nobody holds it, Spring's admin still works.
    expect(await isAdminHolder(s.carol)).toBe(true);
    await expect(requireAdmins(s.carol)).resolves.toBeUndefined();
    expect(await isAdmin(s.dave)).toBe(false);

    // Dave takes the Autumn seat: Carol's older grant stops conferring admin.
    await db.insert(taskAssignment).values({ taskId: autumn.id, memberId: s.dave.id });
    expect(await isAdminHolder(s.dave)).toBe(true);
    expect(await isAdminHolder(s.carol)).toBe(false);
    await expect(requireAdmins(s.carol)).rejects.toThrow(ForbiddenError);
    expect(await isAdmin(s.carol)).toBe(false);
    await expect(requireAdmins(s.dave)).resolves.toBeUndefined();
  });

  it("holds even after the new event itself has closed while its task is unheld", async () => {
    const s = await setup();
    await adminTask(s, s.spring.id, s.carol);
    await closeEvent(s.spring.id);
    await adminTask(s, s.autumn.id, null);
    await closeEvent(s.autumn.id);
    await latch(s);
    expect(await isAdminHolder(s.carol)).toBe(true);
  });

  it("does not count a shadow or a lapsed holder as the new admin, but does count one stepping back", async () => {
    const s = await setup();
    await adminTask(s, s.spring.id, s.carol);
    await closeEvent(s.spring.id);
    const autumn = await adminTask(s, s.autumn.id, null);
    await latch(s);

    await db.insert(taskAssignment).values({ taskId: autumn.id, memberId: s.dave.id, isShadow: true });
    expect(await isAdminHolder(s.carol)).toBe(true);
    expect(await isAdminHolder(s.dave)).toBe(false);

    await db.delete(taskAssignment).where(eq(taskAssignment.taskId, autumn.id));
    await db
      .insert(taskAssignment)
      .values({ taskId: autumn.id, memberId: s.dave.id, isOutgoing: true, confirmationLapsedAt: new Date() });
    expect(await isAdminHolder(s.carol)).toBe(true);

    // Stepping back is a handover with no gap: they already hold the new admin task.
    await db.update(taskAssignment).set({ confirmationLapsedAt: null }).where(eq(taskAssignment.taskId, autumn.id));
    expect(await isAdminHolder(s.dave)).toBe(true);
    expect(await isAdminHolder(s.carol)).toBe(false);
  });

  it("changes nothing for an event with no admin task (a reunion weekend)", async () => {
    const s = await setup();
    await adminTask(s, s.spring.id, s.carol);
    await closeEvent(s.spring.id);
    await db.insert(cycle).values({ communityId: s.community.id, name: "Reunion", status: "active", startDate: "2026-12-01" });
    await latch(s);
    expect(await isAdminHolder(s.carol)).toBe(true);
  });

  it("never supersedes a cycle-less admin task", async () => {
    const s = await setup();
    await adminTask(s, null, s.carol, "Evergreen admins");
    await adminTask(s, s.autumn.id, s.dave, "Autumn admins");
    await latch(s);
    expect(await isAdminHolder(s.carol)).toBe(true);
    expect(await isAdminHolder(s.dave)).toBe(true);
  });

  it("does not let an older event replace a newer one", async () => {
    const s = await setup();
    // The newer event's admin is held first; an older event gains a holder later.
    await adminTask(s, s.autumn.id, s.dave, "Autumn admins");
    await closeEvent(s.autumn.id);
    await adminTask(s, s.spring.id, s.carol, "Spring admins");
    await latch(s);
    expect(await isAdminHolder(s.dave)).toBe(true);
    // Spring is the older event: its task is superseded by Autumn's holder.
    expect(await isAdminHolder(s.carol)).toBe(false);
  });

  it("keeps the bootstrap: with no admin grant at all every member passes", async () => {
    const s = await setup();
    await expect(requireAdmins(s.dave)).resolves.toBeUndefined();
  });

  it("leaves several admin tasks in the newest event all conferring", async () => {
    const s = await setup();
    await adminTask(s, s.spring.id, s.carol, "Spring admins");
    await closeEvent(s.spring.id);
    await adminTask(s, s.autumn.id, s.dave, "Autumn admins one");
    await adminTask(s, s.autumn.id, s.bob, "Autumn admins two");
    await latch(s);
    expect(await isAdminHolder(s.dave)).toBe(true);
    expect(await isAdminHolder(s.bob)).toBe(true);
    expect(await isAdminHolder(s.carol)).toBe(false);
  });
});
