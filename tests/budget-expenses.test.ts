import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { budgetEntry, budgetEntryEdit, budgetLine, member, task } from "@/db/schema";
import { claimTask } from "@/lib/tasks";
import { updateCommunity } from "@/lib/settings";
import {
  confirmEntry,
  createBudgetLine,
  createBudgetSection,
  editPendingEntry,
  flagEntry,
  getBudgetCycleForCycle,
  getBudgetMoney,
  getBudgetSections,
  getBudgetTodo,
  getContributionSummary,
  getOwed,
  listMyOwed,
  payBack,
  recordEntry,
  rejectEntry,
  reverseEntry,
  settleEventBudget,
} from "@/lib/budget";
import { createCycle } from "@/lib/cycles";
import { setModuleOpen, setPermissionGrant } from "@/lib/permissions";
import { AppError, ConflictError, ForbiddenError } from "@/lib/errors";
import { parseMoney } from "@/lib/money";
import { actorFor, createFixtures, insertTask, resetDatabase } from "./helpers";

// Slice C of docs/plans/budget-overhaul-plan.md: expenses against lines, the
// trust rule, done-from-expense, receipts, flags, editing what's waiting, and
// who is owed. Amounts are cents.

const TODAY = new Date().toISOString().slice(0, 10);

async function insertHolderTask(communityId: string, branchId: string, createdBy: string, cycleId: string) {
  const [row] = await db
    .insert(task)
    .values({ communityId, branchId, cycleId, title: "Budget holder", effort: "owns_a_thing", effortMagnitude: { hours_per_week: 2 }, createdBy })
    .returning();
  await setPermissionGrant(await actorFor(communityId), "budget", row.id);
  return row;
}

// Alice holds the event's budget; Dani holds the kitchen task, which manages
// the Fruit section; Bob is a member. Wood has no manager.
async function setUp() {
  const { alice, bob, branch } = await createFixtures();
  await updateCommunity(alice, { modulesEnabled: ["budget"], cyclesEnabled: true });
  const [dani] = await db.insert(member).values({ communityId: alice.communityId, name: "Dani" }).returning();
  const event = await createCycle(alice, { source: "blank", name: "Camp" });
  const budget = (await getBudgetCycleForCycle(alice, event.id))!;
  await claimTask(alice, (await insertHolderTask(alice.communityId, branch.id, alice.id, event.id)).id);
  const kitchen = await insertTask(alice.communityId, branch.id, alice.id, { cycleId: event.id, title: "Kitchen lead" });
  await claimTask(dani, kitchen.id);
  const fruit = await createBudgetSection(alice, budget.id, { name: "Kitchen", taskId: kitchen.id, contingencyBp: 800 });
  const wood = await createBudgetSection(alice, budget.id, { name: "Build" });
  const food = await createBudgetLine(alice, fruit.id, { label: "Event food", amount: 160000 });
  const power = await createBudgetLine(alice, wood.id, { label: "Power", amount: 53100 });
  return { alice, bob, dani, event, budget, fruit, wood, food, power };
}

const spend = (amount: number, lineId: string | null, extra: Record<string, unknown> = {}) => ({
  kind: "expense" as const,
  amount,
  description: "Shopping",
  occurredOn: TODAY,
  lineId,
  ...extra,
});

describe("Who an expense counts for at once", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("counts a section manager's expense in their own section at once, and waits for anyone else's", async () => {
    const { bob, dani, budget, food, power } = await setUp();
    const own = await recordEntry(dani, budget.id, spend(5000, food.id));
    expect(own).toMatchObject({ status: "confirmed", memberId: dani.id, confirmedBy: dani.id });
    const fromPot = await recordEntry(dani, budget.id, spend(3000, food.id, { paidFromPot: true }));
    expect(fromPot).toMatchObject({ status: "confirmed", memberId: null });

    // Another section's line, or no line at all, waits like anyone's.
    expect((await recordEntry(dani, budget.id, spend(100, power.id))).status).toBe("pending");
    expect((await recordEntry(dani, budget.id, spend(100, null))).status).toBe("pending");
    expect((await recordEntry(bob, budget.id, spend(100, food.id))).status).toBe("pending");

    // Only the holder or the line's manager say the event's account paid.
    await expect(recordEntry(bob, budget.id, spend(100, food.id, { paidFromPot: true }))).rejects.toThrow(ForbiddenError);
    await expect(recordEntry(dani, budget.id, spend(100, power.id, { paidFromPot: true }))).rejects.toThrow(ForbiddenError);
  });

  it("doesn't let an open Budget module make everyone's expenses count", async () => {
    const { alice, bob, budget, food } = await setUp();
    await setModuleOpen(await actorFor(alice.communityId), "budget", true);
    expect((await recordEntry(bob, budget.id, spend(100, food.id))).status).toBe("pending");
  });
});

describe("Done from an expense", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("closes the line at once when the expense counts, or when it's confirmed", async () => {
    const { alice, bob, dani, budget, food, power } = await setUp();
    const doneAt = async (lineId: string) => (await db.select().from(budgetLine).where(eq(budgetLine.id, lineId)))[0].doneAt;

    await recordEntry(dani, budget.id, spend(158000, food.id, { lineDone: true }));
    expect(await doneAt(food.id)).not.toBeNull();

    const claim = await recordEntry(bob, budget.id, spend(50000, power.id, { lineDone: true }));
    expect(await doneAt(power.id)).toBeNull();
    await rejectEntry(alice, claim.id, { note: "Not ours" });
    expect(await doneAt(power.id)).toBeNull();

    const again = await recordEntry(bob, budget.id, spend(50000, power.id, { lineDone: true }));
    await confirmEntry(alice, again.id);
    expect(await doneAt(power.id)).not.toBeNull();
    const view = (await getBudgetSections(alice, budget.id)).sections.flatMap((s) => s.lines).find((l) => l.line.id === power.id)!;
    expect(view.countsAs).toBe(50000);

    await expect(recordEntry(alice, budget.id, spend(1, null, { lineDone: true }))).rejects.toThrow(AppError);
  });
});

describe("What people are owed", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("pays back in part, and never touches the balance or the spending", async () => {
    const { alice, bob, budget, food } = await setUp();
    const claim = await recordEntry(bob, budget.id, spend(7495, food.id, { receipt: "missing" }));
    await confirmEntry(alice, claim.id);
    expect(await getBudgetMoney(alice, budget.id)).toMatchObject({ balance: -7495, spent: 7495, owed: 7495 });

    await payBack(alice, budget.id, { memberId: bob.id, amount: 5000 });
    expect((await getOwed(alice, budget.id))[0]).toMatchObject({ name: "Bob", fronted: 7495, paidBack: 5000, owed: 2495 });
    expect(await getBudgetMoney(alice, budget.id)).toMatchObject({ balance: -7495, spent: 7495, owed: 2495 });
    expect((await getBudgetSections(alice, budget.id)).sections.flatMap((s) => s.lines).find((l) => l.line.id === food.id)!.actual).toBe(7495);
  });

  it("counts it as their contribution, from the expense or afterwards, and undoes both halves together", async () => {
    const { alice, bob, dani, budget, food } = await setUp();
    // Dani manages Kitchen, so this counts at once and offsets at once.
    await recordEntry(dani, budget.id, spend(18150, food.id, { asContribution: true }));
    expect((await getOwed(alice, budget.id)).find((o) => o.name === "Dani")).toMatchObject({ fronted: 18150, owed: 0 });
    expect((await getContributionSummary(alice, budget.id)).paidIn).toBe(18150);
    // Spent 181.50, contributed 181.50: no cash moved, the balance nets to zero.
    expect((await getBudgetMoney(alice, budget.id)).balance).toBe(0);

    const claim = await recordEntry(bob, budget.id, spend(4000, food.id));
    await confirmEntry(alice, claim.id);
    await payBack(alice, budget.id, { memberId: bob.id, amount: 4000, how: "contribution" });
    expect((await getContributionSummary(alice, budget.id)).paidIn).toBe(22150);

    const [contribution] = await db
      .select()
      .from(budgetEntry)
      .where(eq(budgetEntry.memberId, bob.id))
      .then((rows) => rows.filter((r) => r.kind === "contribution"));
    await reverseEntry(alice, contribution.id, { note: "Paid in cash after all" });
    expect((await getOwed(alice, budget.id)).find((o) => o.name === "Bob")).toMatchObject({ owed: 4000, paidBack: 0 });
    expect((await getContributionSummary(alice, budget.id)).paidIn).toBe(18150);
  });

  it("shows a member only their own, and lists it on My money", async () => {
    const { alice, bob, dani, budget, food } = await setUp();
    await recordEntry(dani, budget.id, spend(1000, food.id));
    const claim = await recordEntry(bob, budget.id, spend(2000, food.id));
    expect((await getOwed(bob, budget.id)).map((o) => [o.name, o.owed, o.waiting])).toEqual([["Bob", 0, 2000]]);
    await confirmEntry(alice, claim.id);
    await payBack(alice, budget.id, { memberId: bob.id, amount: 500 });
    expect((await getOwed(alice, budget.id)).map((o) => o.name)).toEqual(["Bob", "Dani"]);

    const [group] = await listMyOwed(bob);
    expect(group).toMatchObject({ title: "Camp", fronted: 2000, paidBack: 500, owed: 1500 });
    expect(group.entries.map((e) => e.kind)).toEqual(["expense", "reimbursement"]);
  });

  it("leaves out an expense marked paid back before reimbursements were entries", async () => {
    const { alice, bob, budget, food } = await setUp();
    const claim = await recordEntry(bob, budget.id, spend(3000, food.id));
    await confirmEntry(alice, claim.id);
    await db.update(budgetEntry).set({ reimbursedAt: new Date() }).where(eq(budgetEntry.id, claim.id));
    expect(await getOwed(alice, budget.id)).toEqual([]);
  });

  it("won't settle the books while someone is still owed", async () => {
    const { alice, bob, budget, food } = await setUp();
    await recordEntry(alice, budget.id, { kind: "contribution", amount: 10000, description: "", occurredOn: TODAY, memberId: bob.id });
    const claim = await recordEntry(bob, budget.id, spend(3000, food.id));
    await confirmEntry(alice, claim.id);
    await expect(settleEventBudget(alice, budget.id)).rejects.toThrow(/still owed 30/);
    await payBack(alice, budget.id, { memberId: bob.id, amount: 3000 });
    const settled = await settleEventBudget(alice, budget.id);
    expect(settled.budget.settledAt).not.toBeNull();
    await expect(payBack(alice, budget.id, { memberId: bob.id, amount: 1 })).rejects.toThrow(ConflictError);
  });
});

describe("Flags, receipts and changing what's waiting", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("lets the holder flag a counted entry, which still counts", async () => {
    const { alice, bob, dani, budget, food } = await setUp();
    const entry = await recordEntry(dani, budget.id, spend(9999, food.id));
    await expect(flagEntry(bob, entry.id, { note: "Hm" })).rejects.toThrow(ForbiddenError);
    const flagged = await flagEntry(alice, entry.id, { note: "That's a lot of crisps" });
    expect(flagged).toMatchObject({ flagNote: "That's a lot of crisps", flaggedBy: alice.id, status: "confirmed" });
    expect((await getBudgetTodo(alice, budget.id)).holder!.flagged).toBe(1);
    await flagEntry(alice, entry.id, null);
    expect((await getBudgetTodo(alice, budget.id)).holder!.flagged).toBe(0);

    const claim = await recordEntry(bob, budget.id, spend(100, food.id));
    await expect(flagEntry(alice, claim.id, { note: "Hm" })).rejects.toThrow(ConflictError);
  });

  it("lets whoever entered a waiting entry change it, keeping what it said", async () => {
    const { alice, bob, budget, food, power } = await setUp();
    const claim = await recordEntry(bob, budget.id, spend(1200, food.id, { receipt: "missing" }));
    await expect(editPendingEntry(alice, claim.id, { amount: 1 })).rejects.toThrow(ForbiddenError);
    const edited = await editPendingEntry(bob, claim.id, { amount: 1250, receipt: "have", lineId: power.id, description: "Shopping" });
    expect(edited).toMatchObject({ amount: -1250, receipt: "have", lineId: power.id });
    const [history] = await db.select().from(budgetEntryEdit).where(eq(budgetEntryEdit.entryId, claim.id));
    expect(history.before).toEqual({ amount: -1200, receipt: "missing", lineId: food.id });

    await confirmEntry(alice, claim.id);
    await expect(editPendingEntry(bob, claim.id, { amount: 1 })).rejects.toThrow(ConflictError);
  });
});

describe("The to-do strip", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("gives the holder what waits on them, and a manager their own sections", async () => {
    const { alice, bob, dani, budget, fruit, food } = await setUp();
    await createBudgetLine(dani, fruit.id, { label: "Soft drinks", amount: 0 });
    await createBudgetLine(dani, fruit.id, { label: "Fridge", amount: 0, gifted: true });
    await recordEntry(dani, budget.id, spend(170000, food.id));
    await recordEntry(bob, budget.id, spend(100, null, { receipt: "missing" }));
    await recordEntry(bob, budget.id, { kind: "contribution", amount: 5000, description: "", occurredOn: TODAY });
    await recordEntry(alice, budget.id, spend(100, null, { receipt: "missing" }));

    const holder = await getBudgetTodo(alice, budget.id);
    expect(holder.holder).toEqual({
      expensesToConfirm: 1,
      contributionsToConfirm: 1,
      flagged: 0,
      missingReceipts: 1,
      owed: { count: 1, total: 170000 },
      sectionsWithoutManager: expect.arrayContaining(["Build", "General"]),
    });
    expect(holder.holder!.sectionsWithoutManager).not.toContain("Kitchen");

    const manager = await getBudgetTodo(dani, budget.id);
    expect(manager.holder).toBeNull();
    expect(manager.managedSectionIds).toEqual([fruit.id]);
    expect(manager.managed).toEqual([{ sectionId: fruit.id, name: "Kitchen", noEstimate: ["Soft drinks"], over: [{ label: "Event food", by: 10000 }] }]);

    expect(await getBudgetTodo(bob, budget.id)).toEqual({ holder: null, managed: [], managedSectionIds: [] });
  });
});

// The 2026 camp workbook's In-and-Out sheet (names invented), entered against
// lines the way the treasurer would have: every row by the holder, with who paid
// it. The realisation per line is the workbook's own column B wherever that
// column is built from these rows; the people still owed are the ones its
// Reimbursements sheet and "Reimbursed?" column leave unpaid. The loan row is
// slice E's, and the playspace dome is a project there too, so here it is a
// plain line.
describe("The 2026 expenses, entered against lines", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("gives the workbook's realisation per line and owes the same people", async () => {
    const { alice, branch } = await createFixtures();
    await updateCommunity(alice, { modulesEnabled: ["budget"], cyclesEnabled: true });
    const event = await createCycle(alice, { source: "blank", name: "Camp 2026" });
    const budget = (await getBudgetCycleForCycle(alice, event.id))!;
    // Alice holds the budget.
    await claimTask(alice, (await insertHolderTask(alice.communityId, branch.id, alice.id, event.id)).id);
    const people: Record<string, string> = {};
    for (const name of ["Ash", "Briar", "Cedar", "Dune", "Elm", "Fern", "Grove", "Hazel"]) {
      const [m] = await db.insert(member).values({ communityId: alice.communityId, name }).returning();
      people[name] = m.id;
    }
    const plan: Record<string, Record<string, number>> = {
      Wood: { Power: 53100, "Extension cords": 8000, "Shade net bowls": 3000 },
      Blossom: { "Outdoor play": 10000, "Playspace lights": 0 },
      Fruit: { "Kitchen equipment": 25000, "Build kitchen": 46400, "Supermarket ice": 0, "Event food": 160000, "Rehydration cooler": 5000 },
      "Barrio support": {
        "Container storage and delivery": 55660,
        "Water cubes": 6000,
        "Water vouchers": 27500,
        "Kitchen fire safety and propane": 20000,
        Auger: 6000,
        Ice: 10000,
      },
      Projects: { "Playspace dome": 150000 },
    };
    const lineId: Record<string, string> = {};
    for (const [sectionName, lines] of Object.entries(plan)) {
      const section = await createBudgetSection(alice, budget.id, { name: sectionName });
      for (const [label, amount] of Object.entries(lines)) {
        lineId[label] = (await createBudgetLine(alice, section.id, { label, amount })).id;
      }
    }

    // [line, description, amount as written, who paid ("pot" for the event's account), receipt]
    const rows: [string, string, string, string, "have" | "missing"][] = [
      ["Extension cords", "Power cord", "74.95", "Ash", "have"],
      ["Extension cords", "Power splitter", "23.88", "Ash", "have"],
      ["Playspace dome", "Dome", "20", "Briar", "have"],
      ["Playspace dome", "Dome", "317", "Ash", "have"],
      ["Shade net bowls", "Shade pole bowls", "52.34", "Cedar", "have"],
      ["Playspace lights", "Chandelier", "35", "Ash", "missing"],
      ["Outdoor play", "Cart", "81.97", "Dune", "have"],
      ["Playspace dome", "Dome pipes", "769.92", "pot", "have"],
      ["Power", "Solar panels", "181.5", "Elm", "missing"],
      ["Power", "Power grid", "350", "pot", "have"],
      ["Kitchen fire safety and propane", "Gas", "118.77", "pot", "have"],
      ["Water vouchers", "Water vouchers", "275", "pot", "have"],
      ["Container storage and delivery", "Container transport", "556.6", "pot", "have"],
      ["Water cubes", "Water cube", "59.99", "pot", "have"],
      ["Auger", "Auger", "54.99", "pot", "have"],
      ["Kitchen fire safety and propane", "Fire extinguisher", "48.1", "pot", "have"],
      ["Ice", "Ice tokens", "90.02", "pot", "have"],
      ["Playspace dome", "PVC glue", "17.39", "Ash", "have"],
      ["Playspace dome", "Dome", "15.56", "Briar", "have"],
      ["Playspace dome", "Dome", "30.35", "Briar", "have"],
      ["Playspace dome", "Dome workshop", "90.75", "Briar", "have"],
      ["Playspace dome", "Dome workshop", "217.8", "Briar", "have"],
      ["Kitchen equipment", "Washing-up tubs", "17.94", "Fern", "have"],
      ["Kitchen equipment", "Gloves", "16.9", "Grove", "have"],
      ["Kitchen equipment", "Fan", "79.9", "Grove", "have"],
      ["Kitchen equipment", "Table", "134.99", "Grove", "have"],
      ["Rehydration cooler", "Rehydration container", "45.99", "Grove", "have"],
      ["Build kitchen", "Build fruit and veg", "386", "Hazel", "missing"],
      ["Build kitchen", "Build drinks", "163,53", "pot", "have"],
      ["Kitchen equipment", "Water dispenser", "49.8", "pot", "have"],
      ["Supermarket ice", "Ice", "31.2", "pot", "have"],
      ["Event food", "Event fruit and veg", "386", "pot", "have"],
      ["Event food", "Event food", "880.59", "pot", "have"],
      ["Event food", "Event fruit and veg", "316.41", "pot", "have"],
      ["Event food", "Event food", "38.35", "pot", "have"],
    ];
    for (const [line, description, written, paidBy, receipt] of rows) {
      const amount = parseMoney(written);
      if (amount === null) throw new Error(`Not an amount: ${written}`);
      await recordEntry(alice, budget.id, {
        kind: "expense",
        amount,
        description,
        occurredOn: TODAY,
        lineId: lineId[line],
        receipt,
        ...(paidBy === "pot" ? { paidFromPot: true } : { memberId: people[paidBy] }),
        // "Deducted from contribution" in the workbook.
        asContribution: paidBy === "Elm",
      });
    }
    // The Reimbursements sheet: two people paid back in full.
    await payBack(alice, budget.id, { memberId: people.Hazel, amount: 38600 });
    await payBack(alice, budget.id, { memberId: people.Briar, amount: 37446 });

    const actual = new Map(
      (await getBudgetSections(alice, budget.id)).sections.flatMap((s) => s.lines).map((l) => [l.line.label, l.actual] as const),
    );
    // Column B of the workbook's Budget sheet.
    expect(Object.fromEntries(actual)).toMatchObject({
      Power: 53150,
      "Extension cords": 9883,
      "Shade net bowls": 5234,
      "Outdoor play": 8197,
      "Playspace lights": 3500,
      "Kitchen equipment": 29953,
      "Build kitchen": 54953,
      "Supermarket ice": 3120,
      "Event food": 162135,
      "Rehydration cooler": 4599,
      "Container storage and delivery": 55660,
      "Water cubes": 5999,
      "Water vouchers": 27500,
      "Kitchen fire safety and propane": 16687,
      Auger: 5499,
      Ice: 9002,
    });
    // The workbook's playspace figure (1,531.11) also counts the shade pole
    // bowls, which it lists under Wood as well; without them it is this.
    expect(actual.get("Playspace dome")).toBe(153111 - 5234);

    expect((await getOwed(alice, budget.id)).filter((o) => o.owed > 0).map((o) => [o.name, o.owed])).toEqual([
      ["Ash", 46822],
      ["Grove", 27778],
      ["Dune", 8197],
      ["Cedar", 5234],
      ["Fern", 1794],
    ]);
    const todo = (await getBudgetTodo(alice, budget.id)).holder!;
    expect(todo.owed).toEqual({ count: 5, total: 46822 + 27778 + 8197 + 5234 + 1794 });
    expect(todo.missingReceipts).toBe(3);
    expect((await getContributionSummary(alice, budget.id)).paidIn).toBe(18150);
  });
});
