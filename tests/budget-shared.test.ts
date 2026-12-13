import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { budgetLine, budgetSection, member, task } from "@/db/schema";
import { claimTask } from "@/lib/tasks";
import { updateCommunity } from "@/lib/settings";
import {
  approveBudgetProposal,
  confirmPayment,
  getBudgetCycleForCycle,
  getBudgetMoney,
  getOwed,
  getSettlementState,
  getSharedBalances,
  listBudgetEntries,
  payBack,
  publishBudgetAsk,
  recordEntry,
  recordPayment,
  rejectPayment,
  requestEventAllocation,
  setBudgetMode,
  setOptOut,
  setSharer,
  settleEventBudget,
  splitEvenly,
  suggestPayments,
  memberKey,
} from "@/lib/budget";
import { closeCycle, createCycle } from "@/lib/cycles";
import { declareParticipation } from "@/lib/participation";
import { addPermissionGrant } from "@/lib/permissions";
import { ConflictError, ForbiddenError } from "@/lib/errors";
import { actorFor, createFixtures, resetDatabase } from "./helpers";

// Slice F of docs/plans/budget-overhaul-plan.md: shared mode (§6).

async function insertOwnerTask(communityId: string, branchId: string, createdBy: string, cycleId: string | null = null) {
  const [row] = await db
    .insert(task)
    .values({ communityId, branchId, cycleId, title: "Budget owner", effort: "owns_a_thing", effortMagnitude: { hours_per_week: 2 }, createdBy })
    .returning();
  await addPermissionGrant(await actorFor(communityId), "budget", row.id);
  return row;
}

async function addMember(communityId: string, name: string) {
  const [row] = await db.insert(member).values({ communityId, name }).returning();
  return row;
}

const TODAY = new Date().toISOString().slice(0, 10);

// A weekend away: Alice holds the event's budget, and she, Bob, Carol and Dave
// are coming. Eve holds the community's budget, with 1,000 in it, and isn't coming.
async function setUp() {
  const { alice, bob, branch } = await createFixtures();
  await updateCommunity(alice, { modulesEnabled: ["budget"], cyclesEnabled: true });
  const carol = await addMember(alice.communityId, "Carol");
  const dave = await addMember(alice.communityId, "Dave");
  const eve = await addMember(alice.communityId, "Eve");
  const event = await createCycle(alice, { source: "blank", name: "Weekend away" });
  const budget = (await getBudgetCycleForCycle(alice, event.id))!;
  await claimTask(alice, (await insertOwnerTask(alice.communityId, branch.id, alice.id, event.id)).id);
  await claimTask(eve, (await insertOwnerTask(alice.communityId, branch.id, eve.id, null)).id);
  await recordEntry(eve, null, { kind: "opening_balance", amount: 100000, description: "Brought forward", occurredOn: TODAY });
  for (const m of [alice, bob, carol, dave]) await declareParticipation(m, event.id, { status: "coming" });
  await setBudgetMode(alice, budget.id, { mode: "shared" });
  const [general] = await db.select().from(budgetSection).where(eq(budgetSection.budgetCycleId, budget.id)).limit(1);
  const [food] = await db
    .insert(budgetLine)
    .values({ communityId: alice.communityId, budgetCycleId: budget.id, sectionId: general.id, label: "Food", direction: "cost", estimateKind: "amount", amount: 20000 })
    .returning();
  return { alice, bob, carol, dave, eve, branch, event, budget: (await getBudgetCycleForCycle(alice, event.id))!, food };
}

const expense = (amount: number, memberId: string, extra: Record<string, unknown> = {}) => ({
  kind: "expense" as const,
  amount,
  description: "Bought",
  occurredOn: TODAY,
  memberId,
  ...extra,
});

// Six expenses among four people, with opt-outs.
async function weekend() {
  const ctx = await setUp();
  const { alice, bob, carol, dave, budget, food } = ctx;
  await recordEntry(alice, budget.id, expense(12000, alice.id, { description: "Big shop", lineId: food.id }));
  const drinks = await recordEntry(alice, budget.id, expense(4567, bob.id, { description: "Drinks" }));
  await recordEntry(alice, budget.id, expense(3000, carol.id, { description: "Petrol" }));
  await recordEntry(alice, budget.id, expense(9999, dave.id, { description: "Second shop", lineId: food.id }));
  await recordEntry(alice, budget.id, expense(1001, bob.id, { description: "Ice", lineId: food.id }));
  const bread = await recordEntry(alice, budget.id, expense(700, alice.id, { description: "Bread" }));
  // Carol brought her own food; Carol doesn't drink; Dave had no bread.
  await setOptOut(carol, budget.id, { lineId: food.id, out: true });
  await setOptOut(carol, budget.id, { entryId: drinks.id, out: true });
  await setOptOut(alice, budget.id, { entryId: bread.id, memberId: dave.id, out: true });
  return { ...ctx, drinks, bread };
}

const balanceOf = (b: Awaited<ReturnType<typeof getSharedBalances>>, key: string) => b.parties.find((p) => p.key === key)?.balance ?? 0;

describe("Splitting (B18)", () => {
  it("shares always add up to the amount, and differ by at most a cent", () => {
    for (let amount = -503; amount <= 1009; amount += 7) {
      for (let n = 1; n <= 7; n++) {
        const ids = Array.from({ length: n }, (_, i) => `id-${i}`);
        for (const start of [0, 3]) {
          const shares = [...splitEvenly(amount, ids, start).values()];
          expect(shares.reduce((a, b) => a + b, 0)).toBe(amount);
          expect(Math.max(...shares) - Math.min(...shares)).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it("hands the odd cents out from where the last split left off", () => {
    expect([...splitEvenly(100, ["a", "b", "c"]).values()]).toEqual([34, 33, 33]);
    expect([...splitEvenly(100, ["a", "b", "c"], 1).values()]).toEqual([33, 34, 33]);
  });

  it("suggests payments that settle every balance exactly, the same way every time", () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let round = 0; round < 50; round++) {
      const n = 2 + Math.floor(rand() * 6);
      const balances = Array.from({ length: n - 1 }, (_, i) => ({ key: `m:${i}`, balance: Math.floor(rand() * 20000) - 10000 }));
      balances.push({ key: `m:${n}`, balance: -balances.reduce((s, b) => s + b.balance, 0) });
      const payments = suggestPayments(balances);
      const left = new Map(balances.map((b) => [b.key, b.balance]));
      for (const p of payments) {
        expect(p.amount).toBeGreaterThan(0);
        left.set(p.from, left.get(p.from)! + p.amount);
        left.set(p.to, left.get(p.to)! - p.amount);
      }
      expect([...left.values()].every((v) => v === 0)).toBe(true);
      expect(payments.length).toBeLessThan(n);
      expect(suggestPayments([...balances].reverse())).toEqual(payments);
    }
  });
});

describe("A shared weekend (§6)", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("splits six expenses among four people, with opt-outs, and balances to zero", async () => {
    const { alice, bob, carol, dave, budget } = await weekend();
    const b = await getSharedBalances(alice, budget.id);
    expect(b.total).toBe(12000 + 4567 + 3000 + 9999 + 1001 + 700);
    expect(b.parties.reduce((s, p) => s + p.balance, 0)).toBe(0);
    expect(b.parties.reduce((s, p) => s + p.share, 0)).toBe(b.total);

    // Food (23,000) among Alice, Bob and Dave; drinks among three; petrol among four;
    // bread among three.
    const share = (id: string) => b.parties.find((p) => p.memberId === id)!.share;
    // Petrol divides evenly; bread's odd cent goes to whoever's turn it is, which
    // depends on how the members' ids sort.
    expect([983, 984]).toContain(share(carol.id)); // 750 petrol + 233 or 234 bread
    expect(share(alice.id) + share(bob.id) + share(dave.id)).toBe(b.total - share(carol.id));
    const paid = (id: string) => b.parties.find((p) => p.memberId === id)!.paid;
    expect([paid(alice.id), paid(bob.id), paid(carol.id), paid(dave.id)]).toEqual([12700, 5568, 3000, 9999]);
  });

  it("settles every balance to exactly zero when the suggested payments are made and confirmed", async () => {
    const { alice, bob, carol, dave, budget } = await weekend();
    const people = new Map([alice, bob, carol, dave].map((m) => [memberKey(m.id), m] as const));
    const before = await getSharedBalances(bob, budget.id);
    expect(before.suggestions.length).toBeGreaterThan(0);
    for (const s of before.suggestions) {
      const payer = people.get(s.from)!;
      const payment = await recordPayment(payer, budget.id, { from: s.from, to: s.to, amount: s.amount, occurredOn: TODAY });
      expect(payment.status).toBe("pending");
      // A payment counts once whoever was paid confirms it.
      await confirmPayment(people.get(s.to)!, payment.id);
    }
    const after = await getSharedBalances(bob, budget.id);
    expect(after.parties.every((p) => p.balance === 0)).toBe(true);
    expect(after.suggestions).toEqual([]);
    // None of it went through the event's account.
    expect((await getBudgetMoney(alice, budget.id)).balance).toBe(0);
  });

  it("lets only the person paid (or the holder) confirm a payment, and refuses one for someone else", async () => {
    const { alice, bob, carol, dave, budget } = await weekend();
    const p = await recordPayment(carol, budget.id, { from: memberKey(carol.id), to: memberKey(alice.id), amount: 500, occurredOn: TODAY });
    await expect(confirmPayment(dave, p.id)).rejects.toThrow(ForbiddenError);
    await rejectPayment(alice, p.id, { note: "Never arrived" });
    await expect(confirmPayment(alice, p.id)).rejects.toThrow(ConflictError);
    await expect(
      recordPayment(dave, budget.id, { from: memberKey(carol.id), to: memberKey(bob.id), amount: 500, occurredOn: TODAY }),
    ).rejects.toThrow(ForbiddenError);
    // Recorded by whoever was paid, it counts at once.
    expect((await recordPayment(bob, budget.id, { from: memberKey(dave.id), to: memberKey(bob.id), amount: 100, occurredOn: TODAY })).status).toBe("confirmed");
  });

  it("shows everyone sharing every entry and balance, and anyone else only the total", async () => {
    const { carol, eve, budget } = await weekend();
    // Carol sees the others' expenses as well as her own.
    expect((await listBudgetEntries(carol, budget.id)).entries).toHaveLength(6);
    const outside = await getSharedBalances(eve, budget.id);
    // Eve holds the community's budget, so she sees it; a member who is neither sees the total only.
    expect(outside.canSee).toBe(true);
    const frank = await addMember(carol.communityId, "Frank");
    const theirs = await getSharedBalances(frank, budget.id);
    expect(theirs).toMatchObject({ canSee: false, parties: [], items: [], suggestions: [] });
    expect(theirs.total).toBe(31267);
    expect((await listBudgetEntries(frank, budget.id)).entries).toHaveLength(0);
  });

  it("follows who is coming, with the holder's corrections", async () => {
    const { alice, bob, carol, eve, budget, event, food } = await weekend();
    await declareParticipation(bob, event.id, { status: "not_coming" });
    expect((await getSharedBalances(alice, budget.id)).sharers.map((s) => s.name)).toEqual(["Alice", "Carol", "Dave"]);
    await setSharer(alice, budget.id, { memberId: bob.id, sharing: true });
    await setSharer(alice, budget.id, { memberId: eve.id, sharing: true });
    expect((await getSharedBalances(alice, budget.id)).sharers.map((s) => s.name)).toEqual(["Alice", "Bob", "Carol", "Dave", "Eve"]);
    await expect(setSharer(carol, budget.id, { memberId: eve.id, sharing: false })).rejects.toThrow(ForbiddenError);
    await expect(setOptOut(carol, budget.id, { lineId: food.id, memberId: bob.id, out: true })).rejects.toThrow(ForbiddenError);
  });
});

describe("What a shared budget doesn't do", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("has no ask, no contributions, no loans and no paying back from the event", async () => {
    const { alice, bob, budget } = await weekend();
    await expect(publishBudgetAsk(alice, budget.id, { amount: 1000 })).rejects.toThrow(/no ask/);
    await expect(recordEntry(bob, budget.id, { kind: "contribution", amount: 1000, description: "", occurredOn: TODAY })).rejects.toThrow(/shared/);
    await expect(recordEntry(alice, budget.id, { kind: "loan", amount: 1000, description: "Loan", occurredOn: TODAY, lenderName: "Jo" })).rejects.toThrow(/doesn't borrow/);
    expect(await getOwed(alice, budget.id)).toEqual([]);
    await expect(payBack(alice, budget.id, { memberId: bob.id, amount: 100, how: "paid" })).rejects.toThrow(/settle up with each other/);
  });

  it("changes mode only before anything is entered, and only by the holder", async () => {
    const { alice, bob, budget } = await weekend();
    await expect(setBudgetMode(alice, budget.id, { mode: "pooled" })).rejects.toThrow(/before anything is entered/);
    const other = await createCycle(alice, { source: "blank", name: "Another", confirmed: true });
    const otherBudget = (await getBudgetCycleForCycle(alice, other.id))!;
    await expect(setBudgetMode(bob, otherBudget.id, { mode: "shared" })).rejects.toThrow(ForbiddenError);
  });

  it("takes a loan payoff line away when shared, and a clone stays shared without one", async () => {
    const { alice, carol, branch, budget } = await setUp();
    // A pooled event borrows and settles, so a payoff line is carried.
    const pooled = await createCycle(alice, { source: "blank", name: "Build", confirmed: true });
    const pooledBudget = (await getBudgetCycleForCycle(alice, pooled.id))!;
    await claimTask(alice, (await insertOwnerTask(alice.communityId, branch.id, alice.id, pooled.id)).id);
    await recordEntry(alice, pooledBudget.id, { kind: "loan", amount: 5000, description: "Loan", occurredOn: TODAY, lenderMemberId: carol.id });
    await recordEntry(alice, pooledBudget.id, { kind: "expense", amount: 5000, description: "Wood", occurredOn: TODAY, paidFromPot: true });
    await closeCycle(alice, pooled.id, { overrideBudgetWarning: true });
    await settleEventBudget(alice, pooledBudget.id);
    // The weekend was shared before the settle, so it has no payoff line.
    const payoff = async (id: string) =>
      (await db.select().from(budgetLine).where(eq(budgetLine.budgetCycleId, id))).filter((l) => l.loanPayoff);
    expect(await payoff(budget.id)).toHaveLength(0);
    // Back to pooled, the line comes; shared again, it goes.
    await setBudgetMode(alice, budget.id, { mode: "pooled" });
    expect(await payoff(budget.id)).toHaveLength(1);
    await setBudgetMode(alice, budget.id, { mode: "shared" });
    expect(await payoff(budget.id)).toHaveLength(0);
  });

  it("starts a clone of a shared event shared", async () => {
    const { alice, budget, event } = await setUp();
    await closeCycle(alice, event.id, { overrideBudgetWarning: true });
    await settleEventBudget(alice, budget.id);
    const next = await createCycle(alice, { source: "clone_previous", name: "Weekend again" });
    expect((await getBudgetCycleForCycle(alice, next.id))!.mode).toBe("shared");
  });

  it("settles with nothing owed to the event, since what members paid was never the event's", async () => {
    const { alice, budget, event } = await weekend();
    expect((await getSettlementState(alice, budget.id)).balance).toBe(0);
    await closeCycle(alice, event.id, { overrideBudgetWarning: true });
    const { budget: settled, deficitProposal, surplusReturned } = await settleEventBudget(alice, budget.id);
    expect(settled.settledAt).not.toBeNull();
    expect(deficitProposal).toBeNull();
    expect(surplusReturned).toBe(0);
  });
});

describe("The event's account and the community's budget (B19)", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("can pay for things as one more payer, and is paid back like anyone", async () => {
    const { alice, bob, carol, dave, eve, budget } = await setUp();
    // The community's budget puts 200 in; the event's account buys the gas with it.
    const req = await requestEventAllocation(alice, budget.id, { amount: 20000 });
    await approveBudgetProposal(eve, req.id);
    await recordEntry(alice, budget.id, { kind: "expense", amount: 20000, description: "Gas", occurredOn: TODAY, paidFromPot: true });
    const b = await getSharedBalances(alice, budget.id);
    expect(balanceOf(b, "pot")).toBe(20000);
    for (const m of [alice, bob, carol, dave]) expect(balanceOf(b, memberKey(m.id))).toBe(-5000);

    // Bob pays the event's account; it waits for the holder.
    const p = await recordPayment(bob, budget.id, { from: memberKey(bob.id), to: "pot", amount: 5000, occurredOn: TODAY });
    expect(p.status).toBe("pending");
    await confirmPayment(alice, p.id);
    expect((await getBudgetMoney(alice, budget.id)).balance).toBe(5000);
    expect(balanceOf(await getSharedBalances(alice, budget.id), "pot")).toBe(15000);
  });

  it("makes someone still owed whole after the books close, and is owed by whoever hasn't paid", async () => {
    const { alice, bob, carol, dave, eve, budget, event } = await setUp();
    // Bob pays for the whole 400 house; Carol and Dave pay him back, Alice doesn't.
    await recordEntry(alice, budget.id, expense(40000, bob.id, { description: "House" }));
    for (const m of [carol, dave]) {
      await recordPayment(bob, budget.id, { from: memberKey(m.id), to: memberKey(bob.id), amount: 10000, occurredOn: TODAY });
    }
    await expect(
      recordPayment(eve, budget.id, { from: "fund", to: memberKey(bob.id), amount: 10000, occurredOn: TODAY }),
    ).rejects.toThrow(/once the event's books are closed/);
    await closeCycle(alice, event.id, { overrideBudgetWarning: true });
    await settleEventBudget(alice, budget.id);

    let b = await getSharedBalances(eve, budget.id);
    expect(balanceOf(b, memberKey(bob.id))).toBe(10000);
    expect(balanceOf(b, memberKey(alice.id))).toBe(-10000);

    // Only the community budget's holder pays from it, and only what Bob is owed.
    await expect(recordPayment(bob, budget.id, { from: "fund", to: memberKey(bob.id), amount: 10000, occurredOn: TODAY })).rejects.toThrow(ForbiddenError);
    await expect(recordPayment(eve, budget.id, { from: "fund", to: memberKey(bob.id), amount: 10001, occurredOn: TODAY })).rejects.toThrow(/owed/);
    const cover = await recordPayment(eve, budget.id, { from: "fund", to: memberKey(bob.id), amount: 10000, occurredOn: TODAY });
    expect(cover).toMatchObject({ cycleId: null, aboutCycleId: event.id, status: "confirmed" });
    expect((await getBudgetMoney(eve, null)).balance).toBe(90000);

    b = await getSharedBalances(eve, budget.id);
    expect(balanceOf(b, memberKey(bob.id))).toBe(0);
    expect(balanceOf(b, "fund")).toBe(10000);
    expect(b.suggestions).toEqual([{ from: memberKey(alice.id), to: "fund", amount: 10000 }]);

    // Alice pays the community's budget; its holder confirms.
    const back = await recordPayment(alice, budget.id, { from: memberKey(alice.id), to: "fund", amount: 10000, occurredOn: TODAY });
    expect(back.status).toBe("pending");
    await confirmPayment(eve, back.id);
    expect((await getBudgetMoney(eve, null)).balance).toBe(100000);
    expect((await getSharedBalances(eve, budget.id)).parties.every((p) => p.balance === 0)).toBe(true);
  });

  it("hands what was owed to the event's account on to the community's budget when the books close", async () => {
    const { alice, bob, carol, dave, eve, budget, event } = await setUp();
    const req = await requestEventAllocation(alice, budget.id, { amount: 20000 });
    await approveBudgetProposal(eve, req.id);
    await recordEntry(alice, budget.id, { kind: "expense", amount: 20000, description: "Gas", occurredOn: TODAY, paidFromPot: true });
    for (const m of [alice, bob, carol]) {
      await recordPayment(alice, budget.id, { from: memberKey(m.id), to: "pot", amount: 5000, occurredOn: TODAY });
    }
    await closeCycle(alice, event.id, { overrideBudgetWarning: true });
    const { surplusReturned } = await settleEventBudget(alice, budget.id);
    expect(surplusReturned).toBe(15000);
    // The community's budget put in 200 and got 150 back: Dave owes it the rest.
    expect((await getBudgetMoney(eve, null)).balance).toBe(95000);
    const b = await getSharedBalances(eve, budget.id);
    expect(b.parties.find((p) => p.key === "pot")).toBeUndefined();
    expect(b.suggestions).toEqual([{ from: memberKey(dave.id), to: "fund", amount: 5000 }]);
    await expect(recordPayment(dave, budget.id, { from: memberKey(dave.id), to: "pot", amount: 5000, occurredOn: TODAY })).rejects.toThrow(/books are closed/);
  });
});
