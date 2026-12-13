import { beforeEach, describe, expect, it } from "vitest";
import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { budgetCycle, budgetEntry, budgetProposal, member, task } from "@/db/schema";
import { claimTask } from "@/lib/tasks";
import { updateCommunity } from "@/lib/settings";
import {
  approveBudgetProposal,
  closeBudgetProposal,
  confirmEntry,
  declineBudgetProposal,
  getBudgetCycleForCycle,
  getBudgetMoney,
  getOwed,
  listBudgetNeedsAction,
  payBack,
  recordEntry,
  rejectEntry,
  requestEventAllocation,
  reverseEntry,
  settleEventBudget,
  submitBudgetProposal,
} from "@/lib/budget";
import { createCycle } from "@/lib/cycles";
import { addPermissionGrant } from "@/lib/permissions";
import { ConflictError } from "@/lib/errors";
import { actorFor, createFixtures, resetDatabase } from "./helpers";

// Several tasks may grant `budget` (permissions overhaul §2.3), so two holders
// can act on the same money at the same moment. Each decision is a guarded
// update inside the transaction that moves the money, and the loser gets a
// ConflictError and posts nothing. These tests force the interleaving: a
// separate transaction holds the row lock while both holders run their checks,
// then lets go, so both have passed every pre-check and are racing the write.

const TODAY = new Date().toISOString().slice(0, 10);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function addMember(communityId: string, name: string) {
  const [row] = await db.insert(member).values({ communityId, name }).returning();
  return row;
}

async function holdBudget(communityId: string, branchId: string, holder: typeof member.$inferSelect, cycleId: string | null) {
  const [row] = await db
    .insert(task)
    .values({
      communityId,
      branchId,
      cycleId,
      title: `Budget ${holder.name}`,
      effort: "owns_a_thing",
      effortMagnitude: { hours_per_week: 2 },
      createdBy: holder.id,
    })
    .returning();
  await addPermissionGrant(await actorFor(communityId), "budget", row.id);
  await claimTask(holder, row.id);
  return row;
}

// An event with two budget-holding tasks (Alice, Grace) and the community's own
// budget with two (Dave, Frank, 1000 to start). Bob is an ordinary member.
async function setUp() {
  const { alice, bob, branch } = await createFixtures();
  await updateCommunity(alice, { modulesEnabled: ["budget"], cyclesEnabled: true });
  const grace = await addMember(alice.communityId, "Grace");
  const dave = await addMember(alice.communityId, "Dave");
  const frank = await addMember(alice.communityId, "Frank");
  const event = await createCycle(alice, { source: "blank", name: "Reunion" });
  const budget = (await getBudgetCycleForCycle(alice, event.id))!;
  await holdBudget(alice.communityId, branch.id, alice, event.id);
  await holdBudget(alice.communityId, branch.id, grace, event.id);
  await holdBudget(alice.communityId, branch.id, dave, null);
  await holdBudget(alice.communityId, branch.id, frank, null);
  await recordEntry(dave, null, { kind: "opening_balance", amount: 1000, description: "Brought forward", occurredOn: TODAY });
  return { alice, bob, grace, dave, frank, branch, event, budget };
}

// Holds a FOR UPDATE lock on one row until released, so work started meanwhile
// passes its reads and then queues on the write.
async function lockRow(select: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => PromiseLike<unknown>) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let locked!: () => void;
  const ready = new Promise<void>((r) => (locked = r));
  const held = db.transaction(async (tx) => {
    await select(tx);
    locked();
    await gate;
  });
  await ready;
  return async () => {
    release();
    await held;
  };
}

const outcome = <T>(p: Promise<T>) =>
  p.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );

async function transferEntries(transferId: string) {
  return db.select().from(budgetEntry).where(eq(budgetEntry.transferId, transferId));
}

describe("two budget holders acting on the same thing", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("both holders hold the budget: either can confirm, and both are nudged", async () => {
    const { alice, bob, grace, dave, frank, budget } = await setUp();
    const claim = await recordEntry(bob, budget.id, { kind: "expense", amount: 500, description: "Rope", occurredOn: TODAY });
    for (const holder of [alice, grace]) {
      expect((await listBudgetNeedsAction(holder)).personal).toContainEqual(
        expect.objectContaining({ kind: "confirm_entries", scopeCycleId: budget.cycleId }),
      );
    }
    // The community budget's holders are not the event's.
    expect((await listBudgetNeedsAction(dave)).personal.some((i) => i.kind === "confirm_entries")).toBe(false);
    expect((await listBudgetNeedsAction(frank)).personal.some((i) => i.kind === "confirm_entries")).toBe(false);
    expect((await confirmEntry(grace, claim.id)).status).toBe("confirmed");
  });

  it("two holders approving one funding request post its transfer once", async () => {
    const { alice, dave, frank, budget } = await setUp();
    const req = await requestEventAllocation(alice, budget.id, { amount: 300 });

    const release = await lockRow((tx) => tx.select().from(budgetProposal).where(eq(budgetProposal.id, req.id)).for("update"));
    const first = outcome(approveBudgetProposal(dave, req.id));
    const second = outcome(approveBudgetProposal(frank, req.id));
    await sleep(300);
    await release();
    const results = await Promise.all([first, second]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const lost = results.find((r) => !r.ok);
    expect(lost && !lost.ok && lost.error).toBeInstanceOf(ConflictError);
    // One paired transfer (two entries), not two.
    expect(await transferEntries(req.id)).toHaveLength(2);
    expect((await getBudgetMoney(dave, null)).balance).toBe(700);
    const [row] = await db.select().from(budgetProposal).where(eq(budgetProposal.id, req.id));
    expect(row.status).toBe("approved");
  });

  it("one holder approving while another declines leaves exactly one decision", async () => {
    const { alice, dave, frank, budget } = await setUp();
    const req = await requestEventAllocation(alice, budget.id, { amount: 300 });

    const release = await lockRow((tx) => tx.select().from(budgetProposal).where(eq(budgetProposal.id, req.id)).for("update"));
    const approve = outcome(approveBudgetProposal(dave, req.id));
    const decline = outcome(declineBudgetProposal(frank, req.id, { note: "Not this time" }));
    await sleep(300);
    await release();
    const [approved, declined] = await Promise.all([approve, decline]);

    expect([approved.ok, declined.ok].filter(Boolean)).toHaveLength(1);
    const [row] = await db.select().from(budgetProposal).where(eq(budgetProposal.id, req.id));
    expect(row.status).toBe(approved.ok ? "approved" : "declined");
    expect(await transferEntries(req.id)).toHaveLength(approved.ok ? 2 : 0);
  });

  it("two holders closing one approved proposal: one closes it, the other is told", async () => {
    const { alice, bob, grace, budget } = await setUp();
    const p = await submitBudgetProposal(bob, budget.id, { title: "Marquee", lineItems: [{ label: "Marquee", amount: 400 }] });
    await approveBudgetProposal(alice, p.id);

    const release = await lockRow((tx) => tx.select().from(budgetProposal).where(eq(budgetProposal.id, p.id)).for("update"));
    const first = outcome(closeBudgetProposal(alice, p.id));
    const second = outcome(closeBudgetProposal(grace, p.id));
    await sleep(300);
    await release();
    const results = await Promise.all([first, second]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const lost = results.find((r) => !r.ok);
    expect(lost && !lost.ok && lost.error).toBeInstanceOf(ConflictError);
  });

  it("two holders confirming one expense apply its offset against the contribution once", async () => {
    const { alice, bob, grace, budget } = await setUp();
    const claim = await recordEntry(bob, budget.id, {
      kind: "expense",
      amount: 800,
      description: "Tent hire",
      occurredOn: TODAY,
      asContribution: true,
    });

    const release = await lockRow((tx) => tx.select().from(budgetEntry).where(eq(budgetEntry.id, claim.id)).for("update"));
    const first = outcome(confirmEntry(alice, claim.id));
    const second = outcome(confirmEntry(grace, claim.id));
    await sleep(300);
    await release();
    const results = await Promise.all([first, second]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const lost = results.find((r) => !r.ok);
    expect(lost && !lost.ok && lost.error).toBeInstanceOf(ConflictError);
    // The offset is one reimbursement and one contribution, not two of each.
    const offsets = await db
      .select()
      .from(budgetEntry)
      .where(and(eq(budgetEntry.cycleId, budget.cycleId!), isNotNull(budgetEntry.offsetId)));
    expect(offsets).toHaveLength(2);
  });

  it("one holder confirming while another rejects leaves one decision", async () => {
    const { alice, bob, grace, budget } = await setUp();
    const claim = await recordEntry(bob, budget.id, { kind: "expense", amount: 300, description: "Rope", occurredOn: TODAY });

    const release = await lockRow((tx) => tx.select().from(budgetEntry).where(eq(budgetEntry.id, claim.id)).for("update"));
    const confirm = outcome(confirmEntry(alice, claim.id));
    const reject = outcome(rejectEntry(grace, claim.id, { note: "No receipt" }));
    await sleep(300);
    await release();
    const [confirmed, rejected] = await Promise.all([confirm, reject]);

    expect([confirmed.ok, rejected.ok].filter(Boolean)).toHaveLength(1);
    const [row] = await db.select().from(budgetEntry).where(eq(budgetEntry.id, claim.id));
    expect(row.status).toBe(confirmed.ok ? "confirmed" : "rejected");
  });

  it("two holders reversing one entry record one reversal", async () => {
    const { alice, grace, budget } = await setUp();
    const income = await recordEntry(alice, budget.id, { kind: "income", amount: 200, description: "Tickets", occurredOn: TODAY });

    const release = await lockRow((tx) => tx.select().from(budgetEntry).where(eq(budgetEntry.id, income.id)).for("update"));
    const first = outcome(reverseEntry(alice, income.id, { note: "Typo" }));
    const second = outcome(reverseEntry(grace, income.id, { note: "Typo" }));
    await sleep(300);
    await release();
    const results = await Promise.all([first, second]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const reversals = await db.select().from(budgetEntry).where(eq(budgetEntry.reversesEntryId, income.id));
    expect(reversals).toHaveLength(1);
  });

  it("two holders paying the same person back cannot pay more than is owed", async () => {
    const { alice, bob, grace, budget } = await setUp();
    const claim = await recordEntry(bob, budget.id, { kind: "expense", amount: 800, description: "Tent hire", occurredOn: TODAY });
    await confirmEntry(alice, claim.id);

    const results = await Promise.all([
      outcome(payBack(alice, budget.id, { memberId: bob.id, amount: 800 })),
      outcome(payBack(grace, budget.id, { memberId: bob.id, amount: 800 })),
    ]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect((await getOwed(alice, budget.id)).find((o) => o.memberId === bob.id)).toMatchObject({ paidBack: 800, owed: 0 });
  });

  it("two holders settling one event return its surplus once", async () => {
    const { alice, grace, dave, budget } = await setUp();
    await recordEntry(alice, budget.id, { kind: "income", amount: 400, description: "Tickets", occurredOn: TODAY });

    const release = await lockRow((tx) => tx.select().from(budgetCycle).where(eq(budgetCycle.id, budget.id)).for("update"));
    const first = outcome(settleEventBudget(alice, budget.id));
    const second = outcome(settleEventBudget(grace, budget.id));
    await sleep(300);
    await release();
    const results = await Promise.all([first, second]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const lost = results.find((r) => !r.ok);
    expect(lost && !lost.ok && lost.error).toBeInstanceOf(ConflictError);
    // 1000 + 400 returned once, not twice.
    expect((await getBudgetMoney(dave, null)).balance).toBe(1400);
    const [row] = await db.select().from(budgetCycle).where(eq(budgetCycle.id, budget.id));
    expect(row.settledAt).not.toBeNull();
  });

  it("two holders settling an overspent event open one request to cover it", async () => {
    const { alice, grace, budget } = await setUp();
    await recordEntry(alice, budget.id, { kind: "expense", amount: 300, description: "Hall", occurredOn: TODAY, paidFromPot: true });

    const release = await lockRow((tx) => tx.select().from(budgetCycle).where(eq(budgetCycle.id, budget.id)).for("update"));
    const first = outcome(settleEventBudget(alice, budget.id));
    const second = outcome(settleEventBudget(grace, budget.id));
    await sleep(300);
    await release();
    const results = await Promise.all([first, second]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const deficits = await db
      .select()
      .from(budgetProposal)
      .where(and(eq(budgetProposal.kind, "event_deficit"), eq(budgetProposal.eventCycleId, budget.cycleId!)));
    expect(deficits).toHaveLength(1);
  });
});
