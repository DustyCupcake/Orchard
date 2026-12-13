import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { budgetCycle, budgetLine, budgetSection, member, task } from "@/db/schema";
import { claimTask } from "@/lib/tasks";
import { updateCommunity } from "@/lib/settings";
import {
  addSectionsFromBranches,
  confirmEntry,
  createBudgetLine,
  createBudgetSection,
  deleteBudgetLine,
  deleteBudgetSection,
  getBudgetCycleForCycle,
  getBudgetSections,
  getEventPlan,
  lineCountsAs,
  lineEstimate,
  moveBudgetSection,
  publishBudgetAsk,
  recordEntry,
  reverseEntry,
  sectionFigures,
  setBudgetLineDone,
  submitBudgetProposal,
  approveBudgetProposal,
  tiersFor,
  updateBudgetCycle,
  updateBudgetLine,
  updateBudgetSection,
} from "@/lib/budget";
import type { LineFigures } from "@/lib/budget";
import { createCycle } from "@/lib/cycles";
import { declareParticipation } from "@/lib/participation";
import { addPermissionGrant } from "@/lib/permissions";
import { AppError, ConflictError, ForbiddenError } from "@/lib/errors";
import { actorFor, createFixtures, insertTask, resetDatabase } from "./helpers";

// Slice B of docs/plans/budget-overhaul-plan.md: an event's budget is sections
// of lines, and the ask falls out of the totals as tiers. Amounts are cents.

const TODAY = new Date().toISOString().slice(0, 10);

const line = (overrides: Partial<LineFigures> = {}): LineFigures => ({
  direction: "cost",
  estimateKind: "amount",
  amount: 0,
  quantity: null,
  days: null,
  gifted: false,
  done: false,
  ...overrides,
});

describe("Estimates", () => {
  it("works out each rule", () => {
    expect(lineEstimate(line({ amount: 53100 }), 31)).toBe(53100);
    expect(lineEstimate(line({ estimateKind: "per_person", amount: 300 }), 31)).toBe(9300);
    expect(lineEstimate(line({ estimateKind: "per_person_day", amount: 900, days: 6 }), 31)).toBe(167400);
    expect(lineEstimate(line({ estimateKind: "quantity", amount: 2000, quantity: 4 }), 31)).toBe(8000);
    expect(lineEstimate(line({ amount: 60000, gifted: true }), 31)).toBe(0);
  });

  it("counts a line at its estimate or what was spent, whichever is more, until it's done", () => {
    const food = line({ amount: 25000 });
    expect(lineCountsAs(food, 1, 0)).toBe(25000);
    expect(lineCountsAs(food, 1, 29953)).toBe(29953);
    expect(lineCountsAs({ ...food, done: true }, 1, 29953)).toBe(29953);
    // Done for less than the estimate: the saving shows.
    expect(lineCountsAs({ ...food, done: true }, 1, 4599)).toBe(4599);
  });

  it("adds contingency only on cost lines not done yet, rounded up to the cent, and takes income off", () => {
    const figures = sectionFigures(
      [
        { ...line({ amount: 10001 }), actual: 0 },
        { ...line({ amount: 5000, done: true }), actual: 4000 },
        { ...line({ amount: 8000, direction: "income" }), actual: 0 },
        { ...line({ amount: 3000 }), actual: 3500 },
      ],
      800,
      10,
    );
    // Open costs 10001 + 3500 = 13501; 8% is 1080.08, rounded up to 1081.
    expect(figures).toMatchObject({
      costs: 10001 + 4000 + 3500,
      income: 8000,
      contingency: 1081,
      planned: 10001 + 4000 + 3500 + 1081 - 8000,
      spent: 7500,
      lineCount: 4,
      doneCount: 1,
      overCount: 1,
    });
  });

  it("gives the ask as tiers, each rounded up to a whole unit, and nothing below zero", () => {
    expect(tiersFor({ base: 691057, approved: 75000, waiting: 50000 }, 31)).toEqual({
      base: 22300,
      withApproved: 24800,
      everything: 26400,
    });
    expect(tiersFor({ base: -500, approved: 0, waiting: 0 }, 3)).toEqual({ base: 0, withApproved: 0, everything: 0 });
    expect(tiersFor({ base: 1000, approved: 0, waiting: 0 }, 0)).toBeNull();
  });
});

async function insertHolderTask(communityId: string, branchId: string, createdBy: string, cycleId: string) {
  const [row] = await db
    .insert(task)
    .values({ communityId, branchId, cycleId, title: "Budget holder", effort: "owns_a_thing", effortMagnitude: { hours_per_week: 2 }, createdBy })
    .returning();
  await addPermissionGrant(await actorFor(communityId), "budget", row.id);
  return row;
}

// Alice holds the event's budget; Dani holds the kitchen task; Bob is a member.
async function setUp() {
  const { alice, bob, branch } = await createFixtures();
  await updateCommunity(alice, { modulesEnabled: ["budget"], cyclesEnabled: true });
  const [dani] = await db.insert(member).values({ communityId: alice.communityId, name: "Dani" }).returning();
  const event = await createCycle(alice, { source: "blank", name: "Camp" });
  const budget = (await getBudgetCycleForCycle(alice, event.id))!;
  await claimTask(alice, (await insertHolderTask(alice.communityId, branch.id, alice.id, event.id)).id);
  const kitchen = await insertTask(alice.communityId, branch.id, alice.id, { cycleId: event.id, title: "Kitchen lead" });
  await claimTask(dani, kitchen.id);
  return { alice, bob, dani, branch, event, budget, kitchen };
}

describe("Sections and lines", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  // The 2026 planning column of the camp's workbook, entered as sections. Its
  // contingency is 8% per branch section; its kitchen line was a flat figure.
  // The workbook's own total of costs is 9,141.69, but its Blossom contingency
  // cell is text, so its SUM skipped 22.08 of it; less the projects (2,100,
  // which are slice E's), the base is 7,063.77 in costs, and 6,910.57 once the
  // container rent and the propane deposit come off.
  it("gives the 2026 workbook's base total from its plan entered as sections", async () => {
    const { alice, budget } = await setUp();
    await updateBudgetCycle(alice, budget.id, { peopleOverride: 31 });
    const plan: [string, number, [string, number, boolean?][]][] = [
      ["Wood", 800, [["Power", 53100], ["Build materials", 1200], ["Furniture", 0, true], ["Extension cords", 8000], ["Charging station", 0], ["Shade net bowls", 3000], ["Flood lights", 2500], ["Washing station", 5000]]],
      ["Blossom", 800, [["Outdoor play", 10000], ["Playspace lights", 0], ["Perimeter lights", 2100], ["Fans", 8000], ["Consumables", 0], ["Gloves for ice", 2500], ["Wellbeing and first aid", 5000]]],
      ["Fruit", 800, [["Kitchen equipment", 25000], ["Build kitchen", 46400], ["Supermarket ice", 0], ["Event food", 160000], ["Event soft drinks", 20000], ["Rehydration salts", 3500], ["Rehydration cooler", 5000]]],
      ["Barrio support", 0, [["Container storage and delivery", 55660], ["Water cubes", 6000], ["Water vouchers", 27500], ["Kitchen fire safety and propane", 20000], ["Auger", 6000], ["Ice", 10000]]],
      ["Shared costs", 0, [["Marketing", 5000], ["Leave No Trace", 3000]]],
      ["Last year's loans", 0, [["2025 loans pay-off", 134093]]],
      ["Peach Bank", 0, [["Reserve for future projects", 50000]]],
    ];
    for (const [name, contingencyBp, lines] of plan) {
      const section = await createBudgetSection(alice, budget.id, { name, contingencyBp });
      for (const [label, amount, gifted] of lines) {
        await createBudgetLine(alice, section.id, { label, amount, gifted: gifted ?? false });
      }
    }
    const income = await createBudgetSection(alice, budget.id, { name: "Other income" });
    await createBudgetLine(alice, income.id, { label: "Container partial rent-out", amount: 8000, direction: "income" });
    await createBudgetLine(alice, income.id, { label: "Propane deposit", amount: 7320, direction: "income" });

    const result = await getBudgetSections(alice, budget.id);
    const byName = new Map(result.sections.map((s) => [s.section.name, s.figures]));
    expect(byName.get("Wood")).toMatchObject({ contingency: 5824, planned: 78624 });
    expect(byName.get("Blossom")).toMatchObject({ contingency: 2208, planned: 29808 });
    expect(byName.get("Fruit")).toMatchObject({ contingency: 20792, planned: 280692 });
    expect(byName.get("Other income")).toMatchObject({ planned: -15320 });
    expect(result.baseTotal).toBe(706377 - 15320);
    expect(result.tiers?.base).toBe(22300);
  });

  it("moves a per-person-per-day line when someone signs up, and the base with it", async () => {
    const { alice, bob, dani, event, budget } = await setUp();
    const fruit = await createBudgetSection(alice, budget.id, { name: "Fruit", contingencyBp: 800 });
    await createBudgetLine(alice, fruit.id, { label: "Event food", estimateKind: "per_person_day", amount: 900, days: 6 });

    await declareParticipation(alice, event.id, { status: "coming" });
    await declareParticipation(dani, event.id, { status: "coming" });
    let result = await getBudgetSections(alice, budget.id);
    expect(result.people).toMatchObject({ counted: 2, source: "coming" });
    expect(result.sections.find((s) => s.section.id === fruit.id)!.lines[0].estimate).toBe(10800);

    await declareParticipation(bob, event.id, { status: "coming" });
    result = await getBudgetSections(alice, budget.id);
    const food = result.sections.find((s) => s.section.id === fruit.id)!;
    expect(food.lines[0].estimate).toBe(16200);
    // 16200 + 8% (1296) over three people.
    expect(result.baseTotal).toBe(17496);
    expect(result.tiers?.base).toBe(5900);

    // The holder's own figure wins over sign-ups, for every per-person line too.
    await updateBudgetCycle(alice, budget.id, { peopleOverride: 10 });
    result = await getBudgetSections(alice, budget.id);
    expect(result.people.source).toBe("override");
    expect(result.sections.find((s) => s.section.id === fruit.id)!.lines[0].estimate).toBe(54000);
  });

  it("makes a line known when it's done: it counts at what was spent, and its contingency drops out", async () => {
    const { alice, bob, budget } = await setUp();
    const wood = await createBudgetSection(alice, budget.id, { name: "Wood", contingencyBp: 1000 });
    const power = await createBudgetLine(alice, wood.id, { label: "Power", amount: 50000 });
    const view = async () => (await getBudgetSections(alice, budget.id)).sections.find((s) => s.section.id === wood.id)!;
    expect((await view()).figures.planned).toBe(55000);

    // A member's expense against the line counts once confirmed.
    const claim = await recordEntry(bob, budget.id, { kind: "expense", amount: 18150, description: "Generator hire", occurredOn: TODAY, lineId: power.id });
    expect((await view()).lines[0]).toMatchObject({ actual: 0, pendingCount: 1 });
    await confirmEntry(alice, claim.id);
    await recordEntry(alice, budget.id, { kind: "expense", amount: 35000, description: "Fuel", occurredOn: TODAY, lineId: power.id });
    // 531.50 spent, over the 500 estimate: it counts at what was spent, plus contingency, until done.
    expect((await view()).lines[0]).toMatchObject({ estimate: 50000, actual: 53150, countsAs: 53150, entryCount: 2 });
    expect((await view()).figures).toMatchObject({ planned: 58465, overCount: 1 });

    await setBudgetLineDone(alice, power.id, true);
    expect((await view()).figures).toMatchObject({ planned: 53150, contingency: 0, doneCount: 1 });

    // A reversal against it carries the line, so the line nets out.
    await reverseEntry(alice, claim.id, { note: "Wrong event" });
    expect((await view()).lines[0]).toMatchObject({ actual: 35000, countsAs: 35000 });

    await setBudgetLineDone(alice, power.id, false);
    expect((await view()).lines[0].countsAs).toBe(50000);
  });

  it("counts spending and income entered against no line", async () => {
    const { alice, budget } = await setUp();
    await recordEntry(alice, budget.id, { kind: "expense", amount: 3500, description: "Chandelier", occurredOn: TODAY });
    await recordEntry(alice, budget.id, { kind: "income", amount: 1000, description: "Raffle", occurredOn: TODAY });
    expect(await getBudgetSections(alice, budget.id)).toMatchObject({ unplannedSpent: 3500, unplannedIncome: 1000, baseTotal: 2500 });
  });

  it("puts an expense only on a cost line of the same budget, and income only on an income line", async () => {
    const { alice, budget } = await setUp();
    const section = await createBudgetSection(alice, budget.id, { name: "Barrio" });
    const water = await createBudgetLine(alice, section.id, { label: "Water", amount: 6000 });
    const rent = await createBudgetLine(alice, section.id, { label: "Container rent", amount: 8000, direction: "income" });
    await expect(
      recordEntry(alice, budget.id, { kind: "expense", amount: 100, description: "X", occurredOn: TODAY, lineId: rent.id }),
    ).rejects.toThrow("An expense goes against a cost line");
    await expect(
      recordEntry(alice, budget.id, { kind: "income", amount: 100, description: "X", occurredOn: TODAY, lineId: water.id }),
    ).rejects.toThrow("Income goes against an income line");

    const other = await createCycle(alice, { source: "blank", name: "Other", confirmed: true });
    const otherBudget = (await getBudgetCycleForCycle(alice, other.id))!;
    await expect(
      recordEntry(alice, otherBudget.id, { kind: "expense", amount: 100, description: "X", occurredOn: TODAY, lineId: water.id }),
    ).rejects.toThrow("That line isn't part of this budget");
  });

  it("keeps a line or section with money against it", async () => {
    const { alice, budget } = await setUp();
    const section = await createBudgetSection(alice, budget.id, { name: "Barrio" });
    const water = await createBudgetLine(alice, section.id, { label: "Water", amount: 6000 });
    await recordEntry(alice, budget.id, { kind: "expense", amount: 5999, description: "Cubes", occurredOn: TODAY, lineId: water.id });
    await expect(deleteBudgetLine(alice, water.id)).rejects.toThrow(ConflictError);
    await expect(deleteBudgetSection(alice, section.id)).rejects.toThrow(ConflictError);
    await expect(updateBudgetLine(alice, water.id, { label: "Water", amount: 6000, direction: "income" })).rejects.toThrow(ConflictError);

    const spare = await createBudgetLine(alice, section.id, { label: "Spare", amount: 100 });
    await deleteBudgetLine(alice, spare.id);
    expect((await db.select().from(budgetLine).where(eq(budgetLine.id, spare.id))).length).toBe(0);
  });

  it("asks a rule for its own figures and drops another rule's", async () => {
    const { alice, budget } = await setUp();
    const section = await createBudgetSection(alice, budget.id, { name: "Wood" });
    await expect(createBudgetLine(alice, section.id, { label: "Tables", amount: 2000, estimateKind: "quantity" })).rejects.toThrow(AppError);
    await expect(createBudgetLine(alice, section.id, { label: "Food", amount: 900, estimateKind: "per_person_day" })).rejects.toThrow(AppError);
    const tables = await createBudgetLine(alice, section.id, { label: "Tables", amount: 2000, estimateKind: "quantity", quantity: 4, days: 3 });
    expect(tables).toMatchObject({ quantity: 4, days: null });
    const income = await createBudgetLine(alice, section.id, { label: "Deposit", amount: 7320, direction: "income", gifted: true });
    expect(income.gifted).toBe(false);
  });
});

describe("Who manages a section", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("is the holder of its linked task, for that section's lines only", async () => {
    const { alice, bob, dani, budget, kitchen } = await setUp();
    const fruit = await createBudgetSection(alice, budget.id, { name: "Fruit", taskId: kitchen.id });
    const wood = await createBudgetSection(alice, budget.id, { name: "Wood" });

    const food = await createBudgetLine(dani, fruit.id, { label: "Event food", amount: 160000 });
    await updateBudgetLine(dani, food.id, { label: "Event food", amount: 900, estimateKind: "per_person_day", days: 6 });
    await setBudgetLineDone(dani, food.id, true);
    await updateBudgetSection(dani, fruit.id, { contingencyBp: 800, description: "Kitchen and food" });

    await expect(createBudgetLine(dani, wood.id, { label: "Power", amount: 100 })).rejects.toThrow(ForbiddenError);
    await expect(updateBudgetSection(dani, fruit.id, { name: "Dani's kitchen" })).rejects.toThrow(ForbiddenError);
    await expect(updateBudgetSection(dani, fruit.id, { taskId: null })).rejects.toThrow(ForbiddenError);
    await expect(createBudgetLine(bob, fruit.id, { label: "Snacks", amount: 100 })).rejects.toThrow(ForbiddenError);
    await expect(createBudgetSection(dani, budget.id, { name: "Mine" })).rejects.toThrow(ForbiddenError);

    const views = await getBudgetSections(dani, budget.id);
    expect(views.sections.find((s) => s.section.id === fruit.id)).toMatchObject({ canManage: true, managers: ["Dani"], taskTitle: "Kitchen lead" });
    expect(views.sections.find((s) => s.section.id === wood.id)!.canManage).toBe(false);
    expect(views.isHolder).toBe(false);
  });

  it("links only a task of this event or a standing one", async () => {
    const { alice, branch, budget } = await setUp();
    const other = await createCycle(alice, { source: "blank", name: "Other", confirmed: true });
    const elsewhere = await insertTask(alice.communityId, branch.id, alice.id, { cycleId: other.id, title: "Other kitchen" });
    await expect(createBudgetSection(alice, budget.id, { name: "Fruit", taskId: elsewhere.id })).rejects.toThrow(AppError);
    const standing = await insertTask(alice.communityId, branch.id, alice.id, { cycleId: null, title: "Finances" });
    expect((await createBudgetSection(alice, budget.id, { name: "Shared", taskId: standing.id })).taskId).toBe(standing.id);
  });

  it("orders sections, and starts from the branches only while there are none", async () => {
    const { alice, budget } = await setUp();
    // A new event's budget already has its branch sections.
    expect(await addSectionsFromBranches(alice, budget.id)).toEqual([]);
    await db.delete(budgetSection).where(eq(budgetSection.budgetCycleId, budget.id));
    expect((await addSectionsFromBranches(alice, budget.id)).map((s) => s.name)).toEqual(["Fruit", "General"]);

    const names = async () => (await getBudgetSections(alice, budget.id)).sections.map((s) => s.section.name);
    const general = (await getBudgetSections(alice, budget.id)).sections[1];
    await moveBudgetSection(alice, general.section.id, "up");
    expect(await names()).toEqual(["General", "Fruit"]);
    await moveBudgetSection(alice, general.section.id, "up");
    expect(await names()).toEqual(["General", "Fruit"]);
  });
});

describe("The published ask", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("records the tiers and the people it was set against, and never locks anything", async () => {
    const { alice, bob, budget } = await setUp();
    await updateBudgetCycle(alice, budget.id, { peopleOverride: 10 });
    const section = await createBudgetSection(alice, budget.id, { name: "Barrio" });
    const water = await createBudgetLine(alice, section.id, { label: "Water", amount: 100000 });
    const dome = await submitBudgetProposal(bob, budget.id, { title: "Dome", lineItems: [{ label: "Frame", amount: 50000 }] });
    await approveBudgetProposal(alice, dome.id);
    await submitBudgetProposal(bob, budget.id, { title: "Sails", lineItems: [{ label: "Sails", amount: 20000 }] });

    const published = await publishBudgetAsk(alice, budget.id, { amount: 15000 });
    expect(published).toMatchObject({
      contributionPerMember: 15000,
      publishedTiers: { base: 10000, withApproved: 15000, everything: 17000 },
      publishedPeople: 10,
      publishedBy: alice.id,
    });
    expect(published.publishedAt).not.toBeNull();

    // The plan moves on; the published figures stay as they were.
    await updateBudgetLine(alice, water.id, { label: "Water", amount: 120000 });
    const plan = await getEventPlan(alice, budget.id);
    expect(plan.tiers).toEqual({ base: 12000, withApproved: 17000, everything: 19000 });
    const [row] = await db.select().from(budgetCycle).where(eq(budgetCycle.id, budget.id));
    expect(row.publishedTiers).toEqual({ base: 10000, withApproved: 15000, everything: 17000 });

    await expect(publishBudgetAsk(bob, budget.id, { amount: 100 })).rejects.toThrow(ForbiddenError);
    const cleared = await publishBudgetAsk(alice, budget.id, { amount: null });
    expect(cleared).toMatchObject({ contributionPerMember: null, publishedTiers: null, publishedAt: null });
  });
});

// Migration 0133 turns each budget's fixed costs into lines. The suite only
// ever migrates an empty database, so seed a budget the way it was stored
// before it (fixed costs, no sections) and run its data statements again.
describe("Migration 0133: fixed costs to lines", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("puts each budget's fixed costs into a section per branch they named, and General", async () => {
    const { alice, branch } = await createFixtures();
    const [budget] = await db
      .insert(budgetCycle)
      .values({
        communityId: alice.communityId,
        title: "Old event",
        createdBy: alice.id,
        fixedCosts: [
          { label: "Site fee", amount: 200000 },
          { label: "Tables", amount: 2000, quantity: 4, branchId: branch.id },
          { label: "Meals", amount: 900, perAttendee: true },
          { label: "Gone branch", amount: 500, branchId: "00000000-0000-0000-0000-000000000000" },
        ],
      })
      .returning();

    const file = readFileSync(path.join(process.cwd(), "drizzle", "0133_budget_sections_and_lines.sql"), "utf8");
    const statements = file.split("--> statement-breakpoint").filter((s) => /INSERT INTO "budget_(section|line)"/.test(s));
    expect(statements).toHaveLength(2);
    for (const statement of statements) await db.execute(sql.raw(statement));

    const sections = await db.select().from(budgetSection).where(eq(budgetSection.budgetCycleId, budget.id)).orderBy(budgetSection.position);
    expect(sections.map((s) => [s.name, s.branchId, s.position])).toEqual([
      ["General", null, 0],
      [branch.name, branch.id, 1],
    ]);
    const lines = await db.select().from(budgetLine).where(eq(budgetLine.budgetCycleId, budget.id)).orderBy(budgetLine.position);
    expect(lines.map((l) => [l.label, l.sectionId === sections[0].id ? "General" : "Branch", l.estimateKind, l.amount, l.quantity, l.position])).toEqual([
      ["Site fee", "General", "amount", 200000, null, 0],
      ["Tables", "Branch", "quantity", 2000, 4, 1],
      ["Meals", "General", "per_person", 900, null, 2],
      ["Gone branch", "General", "amount", 500, null, 3],
    ]);
  });
});
