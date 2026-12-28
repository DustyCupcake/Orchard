import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  admission,
  budgetEntry,
  budgetProposal,
  community,
  cycle,
  dutyLook,
  engagementEvent,
  eventProposal,
  foodIdea,
  member,
  menuPlan,
  openPermissionGrant,
  placement,
  plot,
  shiftOccurrence,
  shiftSeries,
  shiftSignup,
  task,
  taskAssignment,
  taskJoinRequest,
} from "@/db/schema";
import { recomputeAttentionLevels, recordDutyLook, type LookDuty } from "@/lib/attention";
import { fileConflictReport } from "@/lib/conflict";
import type { PermissionModuleKey } from "@/lib/permissions";
import { proposePlacementMove } from "@/lib/spatial-planning";
import { createFixtures, holdGrantTask, insertMember, insertTask, resetDatabase, setLanes } from "./helpers";

type FixtureMember = typeof member.$inferSelect;

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);
const day = (offset: number) => daysAgo(-offset).toISOString().slice(0, 10);

let home: string;
let branchId: string;
let alice: FixtureMember;
let bob: FixtureMember;

beforeEach(async () => {
  await resetDatabase();
  const fx = await createFixtures();
  home = fx.community.id;
  branchId = fx.branch.id;
  alice = fx.alice;
  bob = fx.bob;
  await db
    .update(community)
    .set({
      dutiesCountedFrom: daysAgo(365),
      cyclesEnabled: true,
      modulesEnabled: ["event_scheduling", "budget", "kitchen", "spatial_planning", "recruitment", "shifts"],
    })
    .where(eq(community.id, home));
});

async function insertEvent(name: string, startsIn = 30) {
  const [row] = await db
    .insert(cycle)
    .values({ communityId: home, name, startDate: day(startsIn), endDate: day(startsIn + 10) })
    .returning();
  return row.id;
}

/** `who` has held a task granting `key` for a long time. */
async function hold(who: FixtureMember, key: PermissionModuleKey, cycleId: string | null = null) {
  const held = await holdGrantTask(who, branchId, key, cycleId);
  await db.update(task).set({ status: "claimed", statusChangedAt: daysAgo(200) }).where(eq(task.id, held.id));
  return held.id;
}

function propose(cycleId: string | null, createdAt: Date) {
  return db
    .insert(eventProposal)
    .values({ communityId: home, cycleId, submittedBy: bob.id, host: "Bob", title: "Yoga", durationMinutes: 60, createdAt });
}

async function flag(taskId: string) {
  const [row] = await db.select().from(task).where(eq(task.id, taskId));
  return { level: row.attentionLevel, reason: row.attentionReason };
}

const look = (who: FixtureMember, duty: LookDuty, cycleId: string | null, viewAs: unknown = null) =>
  recordDutyLook({ real: who, viewAs }, duty, cycleId);

describe("ignored duties", () => {
  it("flag the task of the item's own event, and no other", async () => {
    const summer = await insertEvent("Summer");
    const winter = await insertEvent("Winter", 200);
    const [summerTask, winterTask, standingTask] = [
      await hold(alice, "event_scheduling_owner", summer),
      await hold(alice, "event_scheduling_owner", winter),
      await hold(alice, "event_scheduling_owner"),
    ];
    await propose(summer, daysAgo(9));
    await propose(summer, daysAgo(1));

    await recomputeAttentionLevels();
    expect(await flag(summerTask)).toMatchObject({
      level: "soft",
      reason: { kind: "duty_ignored", duty: "programme_proposals", count: 2 },
    });
    expect((await flag(winterTask)).level).toBe("ok");
    expect((await flag(standingTask)).level).toBe("ok");
  });

  it("clear as soon as a holder looks, and flag again only for what came later", async () => {
    const summer = await insertEvent("Summer");
    const held = await hold(alice, "event_scheduling_owner", summer);
    await propose(summer, daysAgo(20));
    await recomputeAttentionLevels();
    expect((await flag(held)).level).toBe("hard");

    await look(alice, "programme_proposals", summer);
    expect(await flag(held)).toEqual({ level: "ok", reason: null });

    await db.update(dutyLook).set({ lookedAt: daysAgo(10) });
    await propose(summer, daysAgo(8));
    await recomputeAttentionLevels();
    expect(await flag(held)).toMatchObject({ level: "soft", reason: { kind: "duty_ignored", count: 1 } });
  });

  it("flag again when the event starts with something seen still undecided", async () => {
    const summer = await insertEvent("Summer", -2);
    const held = await hold(alice, "event_scheduling_owner", summer);
    await propose(summer, daysAgo(20));
    await look(alice, "programme_proposals", summer);

    await recomputeAttentionLevels();
    expect(await flag(held)).toMatchObject({
      level: "soft",
      reason: { kind: "duty_undecided", duty: "programme_proposals", count: 1, label: "Summer" },
    });
  });

  it("are looked at only by somebody holding them, in person", async () => {
    const summer = await insertEvent("Summer");
    const held = await hold(alice, "event_scheduling_owner", summer);
    const carol = await insertMember(home, "Carol");
    await db.insert(taskAssignment).values({ taskId: held, memberId: carol.id, isShadow: true });
    await db.insert(openPermissionGrant).values({ communityId: home, moduleKey: "event_scheduling_owner", openedBy: alice.id });

    await look(bob, "programme_proposals", summer); // in only because the module is open
    await look(carol, "programme_proposals", summer); // a shadow
    await look(alice, "programme_proposals", summer, { viewedMember: bob }); // viewing as somebody
    await look(alice, "programme_proposals", null); // another list
    expect(await db.select().from(dutyLook)).toEqual([]);

    await look(alice, "programme_proposals", summer);
    expect(await db.select().from(dutyLook)).toHaveLength(1);
  });

  it("are shared by every task that carries them: one look settles all", async () => {
    const summer = await insertEvent("Summer");
    const first = await hold(alice, "event_scheduling_owner", summer);
    const second = await hold(bob, "event_scheduling_owner", summer);
    await propose(summer, daysAgo(9));
    await recomputeAttentionLevels();
    expect([(await flag(first)).level, (await flag(second)).level]).toEqual(["soft", "soft"]);

    await look(bob, "programme_proposals", summer);
    expect([(await flag(first)).level, (await flag(second)).level]).toEqual(["ok", "ok"]);
  });

  it("don't flag anybody for a module that is only open, switched off, or whose holder can't act", async () => {
    const summer = await insertEvent("Summer");
    await propose(summer, daysAgo(90));
    await db.insert(openPermissionGrant).values({ communityId: home, moduleKey: "event_scheduling_owner", openedBy: alice.id });
    const bystander = await insertTask(home, branchId, alice.id, { status: "claimed", cycleId: summer });
    await db.insert(taskAssignment).values({ taskId: bystander.id, memberId: bob.id });
    await recomputeAttentionLevels();
    expect((await flag(bystander.id)).level).toBe("ok");

    const held = await hold(alice, "event_scheduling_owner", summer);
    await db.update(taskAssignment).set({ displacedAt: new Date() }).where(eq(taskAssignment.taskId, held));
    await recomputeAttentionLevels();
    expect((await flag(held)).level).toBe("ok");

    await db.update(taskAssignment).set({ displacedAt: null }).where(eq(taskAssignment.taskId, held));
    await db.update(community).set({ modulesEnabled: [] }).where(eq(community.id, home));
    await recomputeAttentionLevels();
    expect((await flag(held)).level).toBe("ok");
  });

  it("hold nothing from before the upgrade against anyone", async () => {
    const summer = await insertEvent("Summer");
    const held = await hold(alice, "event_scheduling_owner", summer);
    await propose(summer, daysAgo(90));
    await db.update(community).set({ dutiesCountedFrom: new Date() }).where(eq(community.id, home));
    await recomputeAttentionLevels();
    expect((await flag(held)).level).toBe("ok");
  });

  it("leave out a list from outside every event while an event hides it", async () => {
    const held = await hold(alice, "event_scheduling_owner");
    await propose(null, daysAgo(9));
    await recomputeAttentionLevels();
    expect((await flag(held)).level).toBe("soft");

    await insertEvent("Summer");
    await recomputeAttentionLevels();
    expect((await flag(held)).level).toBe("ok");
  });

  it("on a parked task are not a check-in ignored", async () => {
    const held = await hold(alice, "event_scheduling_owner");
    await db.update(task).set({ status: "waiting", nextCheckinAt: daysAgo(-30) }).where(eq(task.id, held));
    await propose(null, daysAgo(20));
    await recomputeAttentionLevels();
    expect((await flag(held)).level).toBe("hard");
    expect(await db.select().from(engagementEvent).where(eq(engagementEvent.kind, "nudge_ignored"))).toEqual([]);
  });

  it("never include a conflict report", async () => {
    const held = await hold(alice, "conflict_team");
    await db.update(community).set({ stalenessSoftDays: 0, stalenessHardDays: 0 }).where(eq(community.id, home));
    await fileConflictReport(bob, { description: "Something happened", excludeMemberIds: [] });
    await recomputeAttentionLevels();
    expect((await flag(held)).level).toBe("ok");
  });
});

describe("each kind of duty", () => {
  it("budget proposals wait on a look; budget entries on an answer", async () => {
    const held = await hold(alice, "budget");
    await db.insert(budgetProposal).values({ communityId: home, submittedBy: bob.id, title: "Tent", totalAmount: 100, submittedAt: daysAgo(9) });
    await recomputeAttentionLevels();
    expect((await flag(held)).reason).toMatchObject({ duty: "budget_proposals", count: 1 });

    await db.insert(budgetEntry).values({
      communityId: home,
      kind: "expense",
      amount: -500,
      submittedBy: bob.id,
      description: "Rope",
      occurredOn: day(-8),
      createdAt: daysAgo(8),
    });
    await look(alice, "budget_proposals", null);
    expect(await flag(held)).toMatchObject({ level: "soft", reason: { duty: "budget_entries", count: 1 } });
  });

  it("kitchen suggestions count on the menu being drafted only", async () => {
    const held = await hold(alice, "kitchen");
    const plan = async (createdAt: Date) =>
      (await db.insert(menuPlan).values({ communityId: home, title: "Menu", createdBy: alice.id, createdAt }).returning())[0].id;
    const older = await plan(daysAgo(60));
    const idea = (menuPlanId: string) =>
      db.insert(foodIdea).values({ menuPlanId, kind: "dish_request", title: "Soup", suggestedBy: bob.id, createdAt: daysAgo(9) });
    await idea(older);
    const current = await plan(daysAgo(30));
    await recomputeAttentionLevels();
    expect((await flag(held)).level).toBe("ok");

    await idea(current);
    await recomputeAttentionLevels();
    expect((await flag(held)).reason).toMatchObject({ duty: "kitchen_ideas", count: 1 });
  });

  it("a layout change waits from its first move, not its last", async () => {
    const held = await hold(alice, "spatial_planning");
    const linked = await insertTask(home, branchId, alice.id, { status: "claimed" });
    await db.insert(taskAssignment).values({ taskId: linked.id, memberId: bob.id });
    const [site] = await db.insert(plot).values({ communityId: home, name: "Field" }).returning();
    const at = (x: number) => ({ x, y: 1, width: 2, height: 2, rotation: 0 });
    const [tent] = await db
      .insert(placement)
      .values({ plotId: site.id, shapeType: "rectangle", geometry: at(1), label: "Tent", category: "tent", linkedTaskId: linked.id })
      .returning();
    await proposePlacementMove(bob, tent.id, { geometry: at(2) });
    await db.update(placement).set({ pendingSince: daysAgo(9) });
    await proposePlacementMove(bob, tent.id, { geometry: at(3) });

    await recomputeAttentionLevels();
    expect(await flag(held)).toMatchObject({ level: "soft", reason: { duty: "placement_changes", count: 1 } });
  });

  it("people joining are one duty, so a flag never says that somebody was declined", async () => {
    const held = await hold(alice, "recruitment");
    const [lane] = await setLanes(home, [{ name: "Apply", kind: "public" }]);
    const arrive = (name: string, over: Partial<typeof admission.$inferInsert>) =>
      db.insert(admission).values({
        communityId: home,
        laneId: lane.id,
        route: "application",
        name,
        email: `${name}@example.org`,
        token: `token-${name}`,
        supportToken: `support-${name}`,
        ...over,
      });
    await arrive("Dee", { declinedAt: daysAgo(9) });
    await arrive("Told", { declinedAt: daysAgo(90), declineToldAt: daysAgo(80), declineTold: "handled" });
    await arrive("Eve", {
      createdAt: daysAgo(10),
      applicationSubmittedAt: daysAgo(10),
      requiredInterview: false,
      reportsNeeded: 2,
    });
    await recomputeAttentionLevels();
    expect(await flag(held)).toMatchObject({ level: "soft", reason: { duty: "joining", count: 2 } });
  });

  it("a past shift counts once, until everyone on it is marked", async () => {
    const held = await hold(alice, "shift_management");
    const [series] = await db
      .insert(shiftSeries)
      .values({ communityId: home, title: "Dishes", defaultCapacity: 3, createdBy: alice.id, confirmedAt: daysAgo(30) })
      .returning();
    const [over] = await db
      .insert(shiftOccurrence)
      .values({ seriesId: series.id, startsAt: daysAgo(9), endsAt: daysAgo(8) })
      .returning();
    await db.insert(shiftSignup).values([
      { occurrenceId: over.id, memberId: alice.id },
      { occurrenceId: over.id, memberId: bob.id },
    ]);
    await recomputeAttentionLevels();
    expect((await flag(held)).reason).toMatchObject({ duty: "shift_marks", count: 1 });

    await db.update(shiftSignup).set({ status: "completed" });
    await recomputeAttentionLevels();
    expect((await flag(held)).level).toBe("ok");
  });

  describe("a request to join", () => {
    async function requested(openness: "request" | "coordination_approved") {
      const wanted = await insertTask(home, branchId, alice.id, { status: "claimed", openness, capacity: 3, statusChangedAt: daysAgo(200) });
      await db.insert(taskAssignment).values({ taskId: wanted.id, memberId: alice.id });
      const carol = await insertMember(home, "Carol");
      await db.insert(taskJoinRequest).values({ taskId: wanted.id, memberId: carol.id, requestedAt: daysAgo(9) });
      return { wanted: wanted.id, carol };
    }

    it("waits on the task itself when its holders decide", async () => {
      const coordination = await hold(bob, "community_coordination");
      const { wanted } = await requested("request");
      await recomputeAttentionLevels();
      expect((await flag(wanted)).reason).toMatchObject({ duty: "join_requests", count: 1 });
      expect((await flag(coordination)).level).toBe("ok");
    });

    it("waits on the coordination covering it when coordination decides", async () => {
      const coordination = await hold(bob, "community_coordination");
      const elsewhere = await hold(bob, "community_coordination", await insertEvent("Summer"));
      const { wanted } = await requested("coordination_approved");
      await recomputeAttentionLevels();
      expect((await flag(coordination)).reason).toMatchObject({ duty: "join_requests", count: 1 });
      expect((await flag(elsewhere)).level).toBe("ok");
      expect((await flag(wanted)).level).toBe("ok");
    });

    it("falls back to the task's holders when the only coordinator is the one asking", async () => {
      const { wanted, carol } = await requested("coordination_approved");
      const coordination = await hold(carol, "community_coordination");
      await recomputeAttentionLevels();
      expect((await flag(wanted)).level).toBe("soft");
      expect((await flag(coordination)).level).toBe("ok");

      await db
        .update(taskJoinRequest)
        .set({ status: "declined" })
        .where(and(eq(taskJoinRequest.taskId, wanted), eq(taskJoinRequest.memberId, carol.id)));
      await recomputeAttentionLevels();
      expect((await flag(wanted)).level).toBe("ok");
    });
  });
});
