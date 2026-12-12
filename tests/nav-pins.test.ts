import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { cycle, member, taskAssignment } from "@/db/schema";
import { getCompositionBreakdown } from "@/lib/composition";
import { getNavContext } from "@/lib/nav";
import { createFixtures, grantPermission, insertTask, resetDatabase } from "./helpers";

// Nav auto-pins follow the switcher's selected event: a specific event pins
// only its own held work plus community-wide grants, "active" pins any open
// event's, and a closed event's holds never pin.

async function insertEvent(communityId: string, name: string) {
  const [row] = await db.insert(cycle).values({ communityId, name, startedAt: new Date() }).returning();
  return row;
}

async function markClosed(cycleId: string) {
  await db.update(cycle).set({ closedAt: new Date() }).where(eq(cycle.id, cycleId));
}

async function select(memberId: string, cycleId: string | null) {
  await db.update(member).set({ lastViewedCycleId: cycleId }).where(eq(member.id, memberId));
  const [row] = await db.select().from(member).where(eq(member.id, memberId));
  return row;
}

async function holdGrantTask(
  fixtures: Awaited<ReturnType<typeof createFixtures>>,
  cycleId: string | null,
) {
  const { alice, bob, branch } = fixtures;
  const held = await insertTask(alice.communityId, branch.id, alice.id, { title: "Conflict team", cycleId });
  await db.insert(taskAssignment).values({ taskId: held.id, memberId: bob.id, isShadow: false });
  await grantPermission(alice.communityId, "conflict_team", held.id);
  return held;
}

describe("nav auto-pins follow the selected event", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("a selected closed event renders, keeping community-wide pins and dropping its own", async () => {
    const fixtures = await createFixtures();
    const closed = await insertEvent(fixtures.alice.communityId, "Last season");
    await holdGrantTask(fixtures, closed.id);
    await markClosed(closed.id);

    // Selecting a closed event used to compare task.cycle_id with a
    // non-uuid sentinel, which Postgres rejects, taking the nav down.
    let bob = await select(fixtures.bob.id, closed.id);
    let ctx = await getNavContext(bob);
    expect(ctx.pinnedKeys).not.toContain("conflict-reports");

    await holdGrantTask(fixtures, null);
    bob = await select(fixtures.bob.id, closed.id);
    ctx = await getNavContext(bob);
    expect(ctx.pinnedKeys).toContain("conflict-reports");
  });

  it("a selected open event pins only its own holds; 'active' pins any open event's", async () => {
    const fixtures = await createFixtures();
    const here = await insertEvent(fixtures.alice.communityId, "Here");
    const elsewhere = await insertEvent(fixtures.alice.communityId, "Elsewhere");
    await holdGrantTask(fixtures, elsewhere.id);

    let bob = await select(fixtures.bob.id, here.id);
    expect((await getNavContext(bob)).pinnedKeys).not.toContain("conflict-reports");

    bob = await select(fixtures.bob.id, null);
    expect((await getNavContext(bob)).pinnedKeys).toContain("conflict-reports");

    await holdGrantTask(fixtures, here.id);
    bob = await select(fixtures.bob.id, here.id);
    expect((await getNavContext(bob)).pinnedKeys).toContain("conflict-reports");
  });
});

describe("composition and closed events", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("drops closed-event holdings, unless the view is narrowed to that event", async () => {
    const fixtures = await createFixtures();
    const { alice, bob, branch } = fixtures;
    const closed = await insertEvent(alice.communityId, "Last season");
    const held = await insertTask(alice.communityId, branch.id, alice.id, { cycleId: closed.id });
    await db.insert(taskAssignment).values({ taskId: held.id, memberId: bob.id, isShadow: false });
    await markClosed(closed.id);

    const count = (r: Awaited<ReturnType<typeof getCompositionBreakdown>>) =>
      r.branchSpread.find((b) => b.id === branch.id)!.memberCount;

    expect(count(await getCompositionBreakdown(alice))).toBe(0);
    expect(count(await getCompositionBreakdown(alice, { cycleIds: [closed.id] }))).toBe(0);
    expect(count(await getCompositionBreakdown(alice, { cycleIds: [closed.id], includeClosed: true }))).toBe(1);
  });
});
