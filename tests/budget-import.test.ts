import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { member, task } from "@/db/schema";
import { claimTask } from "@/lib/tasks";
import { updateCommunity } from "@/lib/settings";
import {
  createBudgetLine,
  createBudgetSection,
  exportBudgetCsv,
  getBudgetCycleForCycle,
  getBudgetSections,
  getOwed,
  guessLine,
  importRows,
  listBudgetEntries,
  parseSheetDate,
  parseTable,
  payBack,
  previewImport,
  recordEntry,
} from "@/lib/budget";
import type { EntryImportRow, ImportChoices } from "@/lib/budget";
import { createCycle } from "@/lib/cycles";
import { setPermissionGrant } from "@/lib/permissions";
import { AppError } from "@/lib/errors";
import { actorFor, createFixtures, insertTask, resetDatabase } from "./helpers";

// Slice D of docs/plans/budget-overhaul-plan.md: paste or CSV in, with a
// preview of every row's problems before anything is written, and CSV out.

async function insertHolderTask(communityId: string, branchId: string, createdBy: string, cycleId: string) {
  const [row] = await db
    .insert(task)
    .values({ communityId, branchId, cycleId, title: "Budget holder", effort: "owns_a_thing", effortMagnitude: { hours_per_week: 2 }, createdBy })
    .returning();
  await setPermissionGrant(await actorFor(communityId), "budget", row.id);
  return row;
}

describe("Reading a sheet", () => {
  it("reads tabs, commas and semicolons, with quoted cells", () => {
    expect(parseTable("a\tb\n1\t2,5\n")).toEqual([
      ["a", "b"],
      ["1", "2,5"],
    ]);
    expect(parseTable('Date,What,Amount\r\n1-2-2026,"Rope, 10m","1,234.50"\r\n')).toEqual([
      ["Date", "What", "Amount"],
      ["1-2-2026", "Rope, 10m", "1,234.50"],
    ]);
    expect(parseTable('Date;What;Amount\n1-2-2026;"Say ""hi""";12,50')).toEqual([
      ["Date", "What", "Amount"],
      ["1-2-2026", 'Say "hi"', "12,50"],
    ]);
  });

  it("reads dates day first, or as ISO", () => {
    expect(parseSheetDate("24-04-2026")).toBe("2026-04-24");
    expect(parseSheetDate("2/7/26")).toBe("2026-07-02");
    expect(parseSheetDate("08.06.2026")).toBe("2026-06-08");
    expect(parseSheetDate("2026-06-08")).toBe("2026-06-08");
    expect(parseSheetDate("31-02-2026")).toBeNull();
    expect(parseSheetDate("June 8")).toBeNull();
  });

  it("guesses a line from the category, then from the words", () => {
    const lines = [
      { id: "a", label: "Power", sectionName: "Wood", direction: "cost" as const },
      { id: "b", label: "Extension cords", sectionName: "Wood", direction: "cost" as const },
      { id: "c", label: "Event food", sectionName: "Fruit", direction: "cost" as const },
      { id: "d", label: "Water vouchers", sectionName: "Barrio support", direction: "cost" as const },
    ];
    expect(guessLine(lines, "Power", "", "Solar panels")).toEqual({ lineId: "a", match: "named" });
    expect(guessLine(lines, "Food", "", "Event food")).toMatchObject({ lineId: "c", match: "guessed" });
    expect(guessLine(lines, "Barrio support", "", "Water vouchers")).toMatchObject({ lineId: "d", match: "guessed" });
    expect(guessLine(lines, "Marketing", "", "Cart")).toEqual({ lineId: null, match: "none" });
  });
});

// The 2026 camp workbook's In-and-Out sheet as it would be pasted: its own
// columns, its own categories (coarser than the plan's lines), its own row
// numbers, and the camp's own name for "the camp's account paid". Member names
// are invented; the lender's is left out.
const SHEET_2026 = [
  ["Date", "Category", "Description", "Amount in", "Amount out", "Paid by", "Receipt", "added to budget realisation?", "Reimbursed?"],
  ["24-04-2026", "Power", "Power cord", "", "74.95", "Ash", "Yes", "", ""],
  ["24-04-2026", "Power", "Power splitter", "", "23.88", "Ash", "Yes", "", ""],
  ["14-05-2026", "Build materials", "Dome", "", "20", "Briar", "Yes", "", ""],
  ["20-05-2026", "Build materials", "Dome", "", "317", "Ash", "Yes", "", ""],
  ["20-05-2026", "Build materials", "Shade pole bowls", "", "52.34", "Cedar", "Yes", "", ""],
  ["20-05-2026", "Decor", "Chandelier", "", "35", "Ash", "No", "", ""],
  ["31-05-2026", "Marketing", "Cart", "", "81.97", "Dune", "Yes", "", ""],
  ["01-06-2026", "Build materials", "Dome pipes", "", "769.92", "Orchard Camp", "Yes", "", ""],
  ["02-06-2026", "Power", "Solar panels", "", "181.5", "Elm", "No", "", "Deducted from contribution"],
  ["05-06-2026", "Barrio support", "Power Grid", "", "350", "Orchard Camp", "", "", ""],
  ["05-06-2026", "Barrio support", "GAS", "", "118.77", "Orchard Camp", "", "", ""],
  ["05-06-2026", "Barrio support", "Water vouchers", "", "275", "Orchard Camp", "", "", ""],
  ["05-06-2026", "Barrio support", "Container transport", "", "556.6", "Orchard Camp", "", "", ""],
  ["05-06-2026", "Barrio support", "Water cube", "", "59.99", "Orchard Camp", "", "", ""],
  ["05-06-2026", "Barrio support", "Auger", "", "54.99", "Orchard Camp", "", "", ""],
  ["05-06-2026", "Barrio support", "Fire ext", "", "48.1", "Orchard Camp", "", "", ""],
  ["05-06-2026", "Barrio support", "Ice tokens", "", "90.02", "Orchard Camp", "", "", ""],
  ["13-06-2026", "Build materials", "PVC Glue", "", "17.39", "Ash", "Yes", "", ""],
  ["12-06-2026", "Build materials", "Dome", "", "15.56", "Briar", "Yes", "", ""],
  ["12-06-2026", "Build materials", "Dome", "", "30.35", "Briar", "Yes", "", ""],
  ["08-06-2026", "Build materials", "Dome Workshop", "", "90.75", "Briar", "Yes", "", ""],
  ["09-06-2026", "Build materials", "Dome Workshop", "", "217.8", "Briar", "Yes", "", ""],
  ["16-06-2026", "Kitchen equipment", "Washing up tubs", "", "17.94", "Fern", "Yes", "", ""],
  ["16-06-2026", "Kitchen equipment", "Gloves", "", "16.9", "Grove", "Yes", "", ""],
  ["16-06-2026", "Kitchen equipment", "Fan", "", "79.9", "Grove", "Yes", "", ""],
  ["16-06-2026", "Kitchen equipment", "Table", "", "134.99", "Grove", "Yes", "", ""],
  ["16-06-2026", "Kitchen equipment", "Rehy container", "", "45.99", "Grove", "Yes", "", ""],
  ["19-06-2026", "2026 Loan", "Lender", "337", "", "", "", "", ""],
  ["03-07-2026", "Food", "Build fruit & veg", "", "386", "Hazel", "", "", ""],
  ["02-07-2026", "Food", "Build drinks", "", "163,53", "Orchard Camp", "Yes", "", ""],
  ["02-07-2026", "Kitchen equipment", "Water dispenser", "", "49.8", "Orchard Camp", "Yes", "", ""],
  ["02-07-2026", "Food", "Ice from the supermarket", "", "31.2", "Orchard Camp", "Yes", "", ""],
  ["03-07-2026", "Food", "Event fruit & veg", "", "386", "Orchard Camp", "Yes", "", ""],
  ["06-07-2026", "Food", "Event food", "", "880.59", "Orchard Camp", "Yes", "", ""],
  ["06-07-2026", "Food", "Event fruit & veg", "", "316.41", "Orchard Camp", "Yes", "", ""],
  ["08-07-2026", "Food", "Event food", "", "38.35", "Orchard Camp", "Yes", "", ""],
]
  .map((r) => r.join("\t"))
  .join("\n");

// Which line each row of the sheet belongs to: the treasurer's own reading,
// the same as in tests/budget-expenses.test.ts.
const LINE_OF_ROW: Record<number, string> = {
  2: "Extension cords", 3: "Extension cords", 4: "Playspace dome", 5: "Playspace dome", 6: "Shade net bowls",
  7: "Playspace lights", 8: "Outdoor play", 9: "Playspace dome", 10: "Power", 11: "Power",
  12: "Kitchen fire safety and propane", 13: "Water vouchers", 14: "Container storage and delivery", 15: "Water cubes",
  16: "Auger", 17: "Kitchen fire safety and propane", 18: "Ice", 19: "Playspace dome", 20: "Playspace dome",
  21: "Playspace dome", 22: "Playspace dome", 23: "Playspace dome", 24: "Kitchen equipment", 25: "Kitchen equipment",
  26: "Kitchen equipment", 27: "Kitchen equipment", 28: "Rehydration cooler", 30: "Build kitchen", 31: "Build kitchen",
  32: "Kitchen equipment", 33: "Supermarket ice", 34: "Event food", 35: "Event food", 36: "Event food", 37: "Event food",
};

async function setUp2026() {
  const { alice, branch } = await createFixtures();
  await updateCommunity(alice, { name: "Orchard Camp", modulesEnabled: ["budget"], cyclesEnabled: true });
  const event = await createCycle(alice, { source: "blank", name: "Camp 2026" });
  const budget = (await getBudgetCycleForCycle(alice, event.id))!;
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
  return { alice, budget, people, lineId };
}

describe("The 2026 In-and-Out sheet, pasted in", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("flags only its two known-bad rows, and imports to the workbook's figures", async () => {
    const { alice, budget, people, lineId } = await setUp2026();

    const preview = await previewImport(alice, budget.id, SHEET_2026);
    expect(preview.kind).toBe("entries");
    if (preview.kind !== "entries") return;
    expect(preview.rows).toHaveLength(36);
    expect(preview.ignoredColumns).toEqual(["added to budget realisation?"]);

    // The two rows that need a person: the loan (money in the budget can't
    // record yet) and the second 386 on 3 July, which looks like the build
    // fruit and veg entered twice. Every other row reads cleanly.
    const flagged = preview.rows.filter((r) => r.problems.length > 0 || r.warnings.length > 0);
    expect(flagged.map((r) => [r.row, r.problems.length > 0 ? "problem" : "warning"])).toEqual([
      [29, "problem"],
      [34, "warning"],
    ]);
    expect(flagged[0].problems[0]).toMatch(/loan/);
    expect(flagged[1].warnings[0]).toMatch(/row 30/);
    expect(preview.rows.filter((r) => r.include)).toHaveLength(34);

    // Paid by: the camp's own name is its account; Elm's is deducted.
    const row = (n: number) => preview.rows.find((r) => r.row === n)!;
    expect(row(9).payer).toEqual({ kind: "pot" });
    expect(row(2).payer).toMatchObject({ kind: "member", name: "Ash" });
    expect(row(10)).toMatchObject({ asContribution: true, receipt: "missing" });
    expect(row(31).amount).toBe(16353);

    // The sheet's categories are coarser than the plan's lines, so some
    // guesses need correcting: these six of 35 are the rows the treasurer would
    // change (the cords filed under Power, a chandelier under Decor, the cart
    // under Marketing, "GAS", and the rehydration container under Kitchen
    // equipment). The PVC glue, filed only as "Build materials", goes to the
    // dome with the rest of that category's rows.
    const nameOf = new Map(Object.entries(lineId).map(([label, id]) => [id, label] as const));
    const wrong = preview.rows.filter((r) => LINE_OF_ROW[r.row] && nameOf.get(r.lineId ?? "") !== LINE_OF_ROW[r.row]);
    expect(wrong.map((r) => r.row)).toEqual([2, 3, 7, 8, 12, 28]);

    // The treasurer corrects those, and ticks row 34: the workbook counts both.
    const choices: ImportChoices = { "34": { include: true } };
    for (const r of wrong) choices[String(r.row)] = { lineId: lineId[LINE_OF_ROW[r.row]] };
    const result = await importRows(alice, budget.id, { text: SHEET_2026, choices });
    expect(result).toEqual({ kind: "entries", imported: 35, waiting: 0, sectionsAdded: 0, left: 1 });

    // The Reimbursements sheet: two people paid back in full.
    await payBack(alice, budget.id, { memberId: people.Hazel, amount: 38600 });
    await payBack(alice, budget.id, { memberId: people.Briar, amount: 37446 });

    const actual = new Map(
      (await getBudgetSections(alice, budget.id)).sections.flatMap((s) => s.lines).map((l) => [l.line.label, l.actual] as const),
    );
    // Column B of the workbook's Budget sheet, as in tests/budget-expenses.test.ts.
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
      "Playspace dome": 153111 - 5234,
    });
    expect((await getOwed(alice, budget.id)).filter((o) => o.owed > 0).map((o) => [o.name, o.owed])).toEqual([
      ["Ash", 46822],
      ["Grove", 27778],
      ["Dune", 8197],
      ["Cedar", 5234],
      ["Fern", 1794],
    ]);

    // Pasting the same sheet again: every row is already there.
    const again = await previewImport(alice, budget.id, SHEET_2026);
    if (again.kind !== "entries") throw new Error("expected entries");
    expect(again.rows.filter((r) => r.include)).toHaveLength(0);
    expect(row(2).warnings).toEqual([]);
    expect(again.rows.find((r) => r.row === 2)!.warnings[0]).toMatch(/Already in the ledger/);
  });

  it("refuses the whole import if a ticked row has a problem", async () => {
    const { alice, budget } = await setUp2026();
    await expect(importRows(alice, budget.id, { text: SHEET_2026, choices: { "29": { include: true } } })).rejects.toThrow(
      /row 29/,
    );
    expect((await listBudgetEntries(alice, budget.id)).entries).toHaveLength(0);
  });
});

// Alice holds the budget; Dani holds the kitchen task, which manages the
// Kitchen section; Bob is a member.
async function setUpRoles() {
  const { alice, bob, branch } = await createFixtures();
  await updateCommunity(alice, { modulesEnabled: ["budget"], cyclesEnabled: true });
  const [dani] = await db.insert(member).values({ communityId: alice.communityId, name: "Dani" }).returning();
  const event = await createCycle(alice, { source: "blank", name: "Camp" });
  const budget = (await getBudgetCycleForCycle(alice, event.id))!;
  await claimTask(alice, (await insertHolderTask(alice.communityId, branch.id, alice.id, event.id)).id);
  const kitchenTask = await insertTask(alice.communityId, branch.id, alice.id, { cycleId: event.id, title: "Kitchen lead" });
  await claimTask(dani, kitchenTask.id);
  const kitchen = await createBudgetSection(alice, budget.id, { name: "Kitchen", taskId: kitchenTask.id });
  const build = await createBudgetSection(alice, budget.id, { name: "Build" });
  const food = await createBudgetLine(alice, kitchen.id, { label: "Event food", amount: 160000 });
  const power = await createBudgetLine(alice, build.id, { label: "Power", amount: 53100 });
  return { alice, bob, dani, budget, kitchen, build, food, power };
}

const sheet = (...rows: string[][]) =>
  [["Date", "Line", "Description", "Amount", "Paid by", "Receipt"], ...rows].map((r) => r.join("\t")).join("\n");

describe("Who can import what", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("applies the trust rule row by row", async () => {
    const { bob, dani, budget } = await setUpRoles();

    // A member's own rows wait; someone else's are refused.
    const mine = await previewImport(
      bob,
      budget.id,
      sheet(["01-07-2026", "Power", "Cable", "12,50", "Bob", "yes"], ["01-07-2026", "Power", "Cable", "10", "Alice", "yes"]),
    );
    const rows = mine.rows as EntryImportRow[];
    expect(rows[0].problems).toEqual([]);
    expect(rows[1].problems).toContain("You can add only what you paid yourself");
    expect(await importRows(bob, budget.id, { text: sheet(["01-07-2026", "Power", "Cable", "12,50", "", "yes"]) })).toMatchObject({
      imported: 1,
      waiting: 1,
    });

    // A section's manager: the event's account, in their own section, counts at once.
    const managed = await previewImport(
      dani,
      budget.id,
      sheet(["02-07-2026", "Event food", "Market", "80", "the pot", ""], ["02-07-2026", "Power", "Fuel", "20", "the pot", ""]),
    );
    expect((managed.rows as EntryImportRow[]).map((r) => r.problems.length)).toEqual([0, 1]);
    expect(await importRows(dani, budget.id, { text: sheet(["02-07-2026", "Event food", "Market", "80", "the pot", ""]) })).toMatchObject({
      imported: 1,
      waiting: 0,
    });
  });

  it("says what's wrong with rows it can't read", async () => {
    const { alice, budget } = await setUpRoles();
    const preview = await previewImport(
      alice,
      budget.id,
      sheet(
        ["31-02-2026", "Power", "Cable", "10", "Bob", ""],
        ["01-07-2026", "Power", "Cable", "ten", "Bob", ""],
        ["01-07-2026", "Power", "Cable", "10", "Zed", ""],
        ["01-07-2026", "Power", "Cable", "10", "", ""],
      ),
    );
    expect((preview.rows as EntryImportRow[]).map((r) => r.problems[0])).toEqual([
      expect.stringMatching(/isn't a date/),
      expect.stringMatching(/isn't an amount/),
      expect.stringMatching(/No member called "Zed"/),
      expect.stringMatching(/Say who paid/),
    ]);
    await expect(previewImport(alice, budget.id, "Who\tWhat\nBob\tCable")).rejects.toThrow(AppError);
  });
});

describe("Importing a plan's lines", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("adds sections and lines, carrying the section down, and warns about a line that's there", async () => {
    const { alice, bob, budget } = await setUpRoles();
    const text = [
      ["Section", "Line", "Estimate", "Note"],
      ["Build", "Power", "531", ""],
      ["", "Screws", "12", "Bought by the box"],
      ["Marketing", "Flyers", "50", ""],
    ]
      .map((r) => r.join(";"))
      .join("\n");
    const preview = await previewImport(alice, budget.id, text);
    expect(preview.kind).toBe("lines");
    expect(preview.rows.map((r) => [r.row, r.include, r.warnings])).toEqual([
      [2, false, ["This section already has a line by that name"]],
      [3, true, []],
      [4, true, []],
    ]);
    expect(await importRows(alice, budget.id, { text })).toEqual({ kind: "lines", imported: 2, waiting: 0, sectionsAdded: 1, left: 1 });
    const labels = (await getBudgetSections(alice, budget.id)).sections
      .filter((s) => s.lines.length > 0)
      .map((s) => [s.section.name, s.lines.map((l) => l.line.label)]);
    expect(labels).toEqual([
      ["Kitchen", ["Event food"]],
      ["Build", ["Power", "Screws"]],
      ["Marketing", ["Flyers"]],
    ]);

    // A member manages no section, and adds none.
    const theirs = await previewImport(bob, budget.id, text);
    expect(theirs.rows.every((r) => r.problems.length > 0)).toBe(true);
  });
});

describe("CSV out", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("shows each person what the page shows them, no more", async () => {
    const { alice, bob, dani, budget, food, power } = await setUpRoles();
    await recordEntry(alice, budget.id, { kind: "expense", amount: 7495, description: "Power cord", occurredOn: "2026-04-24", lineId: power.id, memberId: bob.id, receipt: "have" });
    await recordEntry(alice, budget.id, { kind: "expense", amount: 2000, description: "=HYPERLINK(1)", occurredOn: "2026-04-25", lineId: food.id, paidFromPot: true });
    await recordEntry(dani, budget.id, { kind: "expense", amount: 1250, description: "Lemons, limes", occurredOn: "2026-04-26", lineId: food.id });

    const holder = (await exportBudgetCsv(alice, budget.id, "ledger")).csv.split("\r\n");
    expect(holder[0]).toBe("Date,Kind,Section,Line,Description,Amount,Paid by,Receipt,Status,Line done,Flag,Entered by,Reverses");
    expect(holder.slice(1)).toEqual([
      "2026-04-24,Expense,Build,Power,Power cord,-74.95,Bob,Yes,Counted,,,Alice,",
      "2026-04-25,Expense,Kitchen,Event food,'=HYPERLINK(1),-20.00,Event account,,Counted,,,Alice,",
      '2026-04-26,Expense,Kitchen,Event food,"Lemons, limes",-12.50,Dani,,Counted,,,Dani,',
    ]);

    // Bob: his own row. Dani: her section's rows, Bob's power cord not among them.
    expect((await exportBudgetCsv(bob, budget.id, "ledger")).csv.split("\r\n")).toHaveLength(2);
    const manager = (await exportBudgetCsv(dani, budget.id, "ledger")).csv.split("\r\n").slice(1);
    expect(manager.map((l) => l.split(",")[4])).toEqual(["'=HYPERLINK(1)", '"Lemons']);

    const lines = (await exportBudgetCsv(bob, budget.id, "lines")).csv.split("\r\n");
    expect(lines).toContain("Kitchen,Event food,Cost,1600.00,32.50,1600.00,1567.50,,");

    const owed = await exportBudgetCsv(alice, budget.id, "owed");
    expect(owed.filename).toBe("camp-budget-owed.csv");
    expect(owed.csv.split("\r\n")).toEqual([
      "Member,Paid out of pocket,Paid back,Still owed,Waiting to be confirmed",
      "Bob,74.95,0.00,74.95,0.00",
      "Dani,12.50,0.00,12.50,0.00",
    ]);
    expect((await exportBudgetCsv(bob, budget.id, "owed")).csv.split("\r\n")).toHaveLength(2);
  });
});
