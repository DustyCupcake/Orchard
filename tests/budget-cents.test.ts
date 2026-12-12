import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { budgetCycle, budgetEntry, budgetPledge, budgetProposal, budgetVote, community, member, settingsChange, task } from "@/db/schema";
import { claimTask } from "@/lib/tasks";
import { updateCommunity } from "@/lib/settings";
import {
  approveBudgetProposal,
  confirmEntry,
  getBudgetCycleForCycle,
  getBudgetMoney,
  getEventPlan,
  listBudgetEntries,
  recordEntry,
  reverseEntry,
  settleEventBudget,
  submitBudgetProposal,
  lineItemInput,
  payBack,
} from "@/lib/budget";
import { createCycle } from "@/lib/cycles";
import { setPermissionGrant } from "@/lib/permissions";
import { formatMoney } from "@/lib/money";
import { actorFor, createFixtures, resetDatabase } from "./helpers";
import { planLines } from "./budget-helpers";

// Slice A of docs/plans/budget-overhaul-plan.md: every amount in the Budget
// module is integer cents. "Done when a 74.95 expense round-trips through the
// form, the ledger, a reversal and the settlement transfer unrounded."

const TODAY = new Date().toISOString().slice(0, 10);

async function insertOwnerTask(communityId: string, branchId: string, createdBy: string, cycleId: string | null) {
  const [row] = await db
    .insert(task)
    .values({ communityId, branchId, cycleId, title: "Budget owner", effort: "owns_a_thing", effortMagnitude: { hours_per_week: 2 }, createdBy })
    .returning();
  await setPermissionGrant(await actorFor(communityId), "budget", row.id);
  return row;
}

// Alice holds the event's budget, Dave the community's own (opening at 1000.00),
// Bob is an ordinary member.
async function setUp() {
  const { alice, bob, branch } = await createFixtures();
  await updateCommunity(alice, { modulesEnabled: ["budget"], cyclesEnabled: true });
  const [dave] = await db.insert(member).values({ communityId: alice.communityId, name: "Dave" }).returning();
  const event = await createCycle(alice, { source: "blank", name: "Camp" });
  const budget = (await getBudgetCycleForCycle(alice, event.id))!;
  await claimTask(alice, (await insertOwnerTask(alice.communityId, branch.id, alice.id, event.id)).id);
  await claimTask(dave, (await insertOwnerTask(alice.communityId, branch.id, dave.id, null)).id);
  await recordEntry(dave, null, { kind: "opening_balance", amount: 100000, description: "Brought forward", occurredOn: TODAY });
  return { alice, bob, dave, event, budget };
}

describe("Amounts in cents", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("carries a 74.95 expense through the ledger, a reversal and settlement without rounding", async () => {
    const { alice, bob, dave, budget } = await setUp();
    await recordEntry(alice, budget.id, { kind: "income", amount: 10000, description: "Container rent", occurredOn: TODAY });

    const claim = await recordEntry(bob, budget.id, { kind: "expense", amount: 7495, description: "Power cord", occurredOn: TODAY });
    expect(claim.amount).toBe(-7495);
    await confirmEntry(alice, claim.id);
    expect(await getBudgetMoney(alice, budget.id)).toMatchObject({ balance: 2505, spent: 7495, income: 10000 });
    expect((await listBudgetEntries(bob, budget.id)).entries.map((e) => e.entry.amount)).toEqual([-7495]);

    await reverseEntry(alice, claim.id, { note: "Typed into the wrong event" });
    expect((await getBudgetMoney(alice, budget.id)).balance).toBe(10000);

    await recordEntry(alice, budget.id, { kind: "expense", amount: 7495, description: "Power cord", occurredOn: TODAY, memberId: bob.id });
    expect((await getBudgetMoney(alice, budget.id)).balance).toBe(2505);

    // Bob is paid back to the cent, and paying him moves no balance.
    await payBack(alice, budget.id, { memberId: bob.id, amount: 7495 });
    expect((await getBudgetMoney(alice, budget.id)).balance).toBe(2505);

    // The surplus goes back to the community's budget to the cent.
    await settleEventBudget(alice, budget.id);
    expect((await getBudgetMoney(alice, budget.id)).balance).toBe(0);
    expect((await getBudgetMoney(dave, null)).balance).toBe(102505);
  });

  it("refuses an amount that isn't whole cents", async () => {
    const { alice, budget } = await setUp();
    await expect(
      recordEntry(alice, budget.id, { kind: "expense", amount: 74.95, description: "Power cord", occurredOn: TODAY }),
    ).rejects.toThrow();
  });

  it("adds up line items with cents and quantities, and approves part of one exactly", async () => {
    const { alice, bob, budget } = await setUp();
    await planLines(alice, budget.id, [{ label: "Screws", amount: 1249 }]);
    const p = await submitBudgetProposal(bob, budget.id, {
      title: "Cables",
      lineItems: [
        { label: "Extension cable", amount: 1995, quantity: 3 },
        { label: "Splitter", amount: 2388 },
      ],
    });
    expect(p.totalAmount).toBe(8373);

    await expect(approveBudgetProposal(alice, p.id, { amount: 8374 })).rejects.toThrow(
      `That is more than was asked (${formatMoney(8373)})`,
    );
    await approveBudgetProposal(alice, p.id, { amount: 5050 });
    const plan = await getEventPlan(alice, budget.id);
    expect(plan).toMatchObject({ baseTotal: 1249, approvedTotal: 5050, planTotal: 6299 });
  });

  it("refuses a line item without a label, or with an amount that isn't positive", () => {
    expect(lineItemInput.safeParse({ label: "", amount: 100 }).error?.issues[0]?.message).toBe(
      "Every line item needs a label",
    );
    expect(lineItemInput.safeParse({ label: "Tape", amount: 0 }).error?.issues[0]?.message).toBe(
      "A line item needs an amount above zero",
    );
  });
});

// Migration 0129 multiplies every stored amount by 100. The suite only ever
// migrates an empty database, so seed whole-unit rows the way they looked before
// it and run its statements again over them.
describe("Migration 0129: amounts to cents", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("scales every amount, inside the jsonb too, and leaves everything else alone", async () => {
    const { alice, bob, budget } = await setUp();
    await db.delete(budgetEntry);
    await db.update(community).set({ fundSupportPerBacker: 30 }).where(eq(community.id, alice.communityId));
    await db
      .update(budgetCycle)
      .set({
        contributionPerMember: 220,
        fixedCosts: [
          { label: "Power", amount: 531 },
          { label: "Meals", amount: 9, perAttendee: true },
          { label: "Tables", amount: 20, quantity: 4, branchId: "00000000-0000-0000-0000-000000000000" },
        ],
      })
      .where(eq(budgetCycle.id, budget.id));
    const [proposal] = await db
      .insert(budgetProposal)
      .values({
        communityId: alice.communityId,
        cycleId: null,
        budgetCycleId: null,
        kind: "event_allocation",
        submittedBy: alice.id,
        title: "Funding for Camp",
        lineItems: [{ label: "Shortfall", amount: 400 }],
        totalAmount: 400,
        approvedAmount: 350,
        requestedContributionPerMember: 220,
        expectedContributors: 31,
        planSnapshot: {
          fixedTotal: 900,
          approved: [{ proposalId: "p1", title: "Dome", approvedAmount: 1500 }],
          planTotal: 2400,
          askPerMember: 220,
          expectedContributors: 31,
          askedInTotal: 6820,
          incomeRecorded: 80,
          allocatedSoFar: 0,
          shortfall: 400,
          takenAt: "2026-06-01T00:00:00.000Z",
        },
      })
      .returning();
    const [overspend] = await db
      .insert(budgetProposal)
      .values({
        communityId: alice.communityId,
        kind: "event_deficit",
        submittedBy: alice.id,
        title: "Overspend",
        lineItems: [],
        totalAmount: 75,
        planSnapshot: { balance: -75, settledBy: alice.id, takenAt: "2026-06-01T00:00:00.000Z" },
      })
      .returning();
    await db.insert(budgetEntry).values([
      { communityId: alice.communityId, cycleId: budget.cycleId, kind: "expense", amount: -181, status: "confirmed", submittedBy: alice.id, description: "Solar", occurredOn: TODAY },
      { communityId: alice.communityId, cycleId: budget.cycleId, kind: "contribution", amount: 220, status: "pending", submittedBy: bob.id, memberId: bob.id, description: "Contribution", occurredOn: TODAY },
    ]);
    await db.insert(budgetPledge).values({ budgetCycleId: budget.id, memberId: bob.id, amount: 200 });
    await db.insert(budgetVote).values({ budgetCycleId: budget.id, memberId: bob.id, rankedProposalIds: [], contributionSignal: 150 });
    await db.insert(settingsChange).values({
      communityId: alice.communityId,
      actorId: alice.id,
      entity: "community",
      action: "updated",
      field: "fundSupportPerBacker",
      oldValue: null,
      newValue: 30,
    });

    const file = readFileSync(path.join(process.cwd(), "drizzle", "0129_budget_amounts_in_cents.sql"), "utf8");
    for (const statement of file.split("--> statement-breakpoint")) {
      if (statement.replace(/--.*$/gm, "").trim()) await db.execute(sql.raw(statement));
    }

    const [c] = await db.select().from(community).where(eq(community.id, alice.communityId));
    expect(c.fundSupportPerBacker).toBe(3000);
    const [b] = await db.select().from(budgetCycle).where(eq(budgetCycle.id, budget.id));
    expect(b.contributionPerMember).toBe(22000);
    expect(b.fixedCosts).toEqual([
      { label: "Power", amount: 53100 },
      { label: "Meals", amount: 900, perAttendee: true },
      { label: "Tables", amount: 2000, quantity: 4, branchId: "00000000-0000-0000-0000-000000000000" },
    ]);
    const [p] = await db.select().from(budgetProposal).where(eq(budgetProposal.id, proposal.id));
    expect(p).toMatchObject({ totalAmount: 40000, approvedAmount: 35000, requestedContributionPerMember: 22000, expectedContributors: 31 });
    expect(p.lineItems).toEqual([{ label: "Shortfall", amount: 40000 }]);
    expect(p.planSnapshot).toEqual({
      fixedTotal: 90000,
      approved: [{ proposalId: "p1", title: "Dome", approvedAmount: 150000 }],
      planTotal: 240000,
      askPerMember: 22000,
      expectedContributors: 31,
      askedInTotal: 682000,
      incomeRecorded: 8000,
      allocatedSoFar: 0,
      shortfall: 40000,
      takenAt: "2026-06-01T00:00:00.000Z",
    });
    const [o] = await db.select().from(budgetProposal).where(eq(budgetProposal.id, overspend.id));
    expect(o).toMatchObject({ totalAmount: 7500, approvedAmount: null, lineItems: [] });
    expect(o.planSnapshot).toEqual({ balance: -7500, settledBy: alice.id, takenAt: "2026-06-01T00:00:00.000Z" });
    expect((await db.select({ amount: budgetEntry.amount }).from(budgetEntry)).map((r) => r.amount).sort((x, y) => x - y)).toEqual([-18100, 22000]);
    expect((await db.select().from(budgetPledge))[0].amount).toBe(20000);
    expect((await db.select().from(budgetVote))[0].contributionSignal).toBe(15000);
    expect((await db.select().from(settingsChange).where(eq(settingsChange.field, "fundSupportPerBacker")))[0]).toMatchObject({
      oldValue: null,
      newValue: 3000,
    });
  });
});
