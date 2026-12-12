import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { budgetLine, budgetSection, member, task } from "@/db/schema";
import { claimTask } from "@/lib/tasks";
import { updateCommunity } from "@/lib/settings";
import {
  approveBudgetProposal,
  getAllocationOutlook,
  getBudgetCycleForCycle,
  getBudgetMoney,
  getBudgetSections,
  getCommunityLoans,
  getEventPlan,
  getOwed,
  listBudgetEntries,
  loanPart,
  recordEntry,
  requestEventAllocation,
  reverseEntry,
  setBudgetProposalSupport,
  setProjectLoanShare,
  settleEventBudget,
  submitBudgetProposal,
} from "@/lib/budget";
import { closeCycle, createCycle } from "@/lib/cycles";
import { setPermissionGrant } from "@/lib/permissions";
import { AppError, ConflictError, ForbiddenError } from "@/lib/errors";
import { actorFor, createFixtures, resetDatabase } from "./helpers";

// Slice E of docs/plans/budget-overhaul-plan.md: projects without backing (B6),
// their loan share and the loans that pay for it (B7), and the event's plain
// request to the community fund (B17).

async function insertOwnerTask(communityId: string, branchId: string, createdBy: string, cycleId: string | null = null) {
  const [row] = await db
    .insert(task)
    .values({
      communityId,
      branchId,
      cycleId,
      title: "Budget owner",
      effort: "owns_a_thing",
      effortMagnitude: { hours_per_week: 2 },
      createdBy,
    })
    .returning();
  await setPermissionGrant(await actorFor(communityId), "budget", row.id);
  return row;
}

async function addMember(communityId: string, name: string) {
  const [row] = await db.insert(member).values({ communityId, name }).returning();
  return row;
}

const TODAY = new Date().toISOString().slice(0, 10);

// One event (Alice holds its budget), the community's own budget (Dave holds it),
// and Bob, Carol and Eve as ordinary members. A per-backer amount is set on
// purpose: since B6 it limits nothing.
async function setUp() {
  const { alice, bob, branch } = await createFixtures();
  await updateCommunity(alice, { modulesEnabled: ["budget"], cyclesEnabled: true, fundSupportPerBacker: 1000 });
  const carol = await addMember(alice.communityId, "Carol");
  const dave = await addMember(alice.communityId, "Dave");
  const eve = await addMember(alice.communityId, "Eve");
  const event = await createCycle(alice, { source: "blank", name: "Camp 2026" });
  const budget = (await getBudgetCycleForCycle(alice, event.id))!;
  const ownerTask = await insertOwnerTask(alice.communityId, branch.id, alice.id, event.id);
  await claimTask(alice, ownerTask.id);
  await claimTask(dave, (await insertOwnerTask(alice.communityId, branch.id, dave.id, null)).id);
  await recordEntry(dave, null, { kind: "opening_balance", amount: 500000, description: "Brought forward", occurredOn: TODAY });
  return { alice, bob, carol, dave, eve, branch, event, budget, ownerTask };
}

// The 2026 projects, with invented proposers: a 1,500 playspace half funded by a
// loan, and a 300 shade sail with none.
async function withProjects() {
  const ctx = await setUp();
  const playspace = await submitBudgetProposal(ctx.bob, ctx.budget.id, {
    title: "Playspace",
    lineItems: [{ label: "Climbing frame and fall mats", amount: 150000 }],
  });
  const shade = await submitBudgetProposal(ctx.eve, ctx.budget.id, { title: "Shade sail", lineItems: [{ label: "Sail", amount: 30000 }] });
  return { ...ctx, playspace, shade };
}

const loan = (amount: number, extra: Record<string, unknown> = {}) => ({
  kind: "loan" as const,
  amount,
  description: "Loan for the playspace",
  occurredOn: TODAY,
  ...extra,
});
const repayment = (amount: number, extra: Record<string, unknown> = {}) => ({
  kind: "loan_repayment" as const,
  amount,
  description: "Loan paid back",
  occurredOn: TODAY,
  ...extra,
});

describe("Projects without backing (B6)", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("are approved for what was asked with nobody behind them, whatever the old per-backer amount says", async () => {
    const { alice, playspace } = await withProjects();
    const approved = await approveBudgetProposal(alice, playspace.id);
    expect(approved).toMatchObject({ status: "approved", approvedAmount: 150000 });
  });

  it("can still be approved for less, and an endorsement changes nothing about what can be approved", async () => {
    const { alice, carol, shade } = await withProjects();
    await setBudgetProposalSupport(carol, shade.id, true);
    await expect(approveBudgetProposal(alice, shade.id, { amount: 40000 })).rejects.toThrow(/more than was asked/);
    expect(await approveBudgetProposal(alice, shade.id, { amount: 20000 })).toMatchObject({ approvedAmount: 20000 });
  });
});

describe("A project's loan share (B7)", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("puts only the part not borrowed into its tier", async () => {
    const { alice, budget, playspace, shade } = await withProjects();
    await setProjectLoanShare(alice, playspace.id, { loanBp: 5000 });
    await approveBudgetProposal(alice, playspace.id);

    const sections = await getBudgetSections(alice, budget.id);
    // Half the 1,500 playspace counts; the other half is borrowed.
    expect(sections.approvedTotal).toBe(75000);
    expect(sections.approvedBorrowed).toBe(75000);
    // The shade sail still waits, in full.
    expect(sections.waitingTotal).toBe(30000);
    expect(sections.waitingBorrowed).toBe(0);

    const plan = await getEventPlan(alice, budget.id);
    expect(plan.approvedTotal).toBe(75000);
    expect(plan.planTotal).toBe(plan.baseTotal + 75000);

    // A waiting project's loan share comes off what is waiting too.
    await setProjectLoanShare(alice, shade.id, { loanBp: 2500 });
    const after = await getBudgetSections(alice, budget.id);
    expect(after.waitingTotal).toBe(22500);
    expect(after.waitingBorrowed).toBe(7500);
  });

  it("is set by the holder, between 0% and 100%, at approval or after", async () => {
    const { alice, bob, playspace, shade } = await withProjects();
    await expect(setProjectLoanShare(bob, playspace.id, { loanBp: 5000 })).rejects.toThrow(ForbiddenError);
    await expect(setProjectLoanShare(alice, playspace.id, { loanBp: 10001 })).rejects.toThrow(/at most 100%/);
    await expect(setProjectLoanShare(alice, playspace.id, { loanBp: -1 })).rejects.toThrow(/negative/);

    const approved = await approveBudgetProposal(alice, shade.id, { loanBp: 3000 });
    expect(approved.loanBp).toBe(3000);
    expect((await setProjectLoanShare(alice, shade.id, { loanBp: 0 })).loanBp).toBe(0);
  });

  it("belongs to an event's projects only, not to the community budget's spending", async () => {
    const { bob, dave } = await setUp();
    const p = await submitBudgetProposal(bob, null, { title: "New tools", lineItems: [{ label: "Tools", amount: 10000 }] });
    await expect(setProjectLoanShare(dave, p.id, { loanBp: 5000 })).rejects.toThrow(/Only an event's project/);
    await expect(approveBudgetProposal(dave, p.id, { loanBp: 5000 })).rejects.toThrow(/Only an event's project/);
  });

  it("rounds to the cent", () => {
    expect(loanPart(150000, 5000)).toBe(75000);
    expect(loanPart(333, 3333)).toBe(111);
    expect(loanPart(1000, 0)).toBe(0);
  });
});

describe("Loans and their lenders (B7)", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("records a loan against a lender, as money in that no member is owed", async () => {
    const { alice, carol, budget, playspace } = await withProjects();
    await setProjectLoanShare(alice, playspace.id, { loanBp: 5000 });
    await approveBudgetProposal(alice, playspace.id);

    const entry = await recordEntry(alice, budget.id, loan(75000, { lenderMemberId: carol.id, proposalId: playspace.id }));
    expect(entry).toMatchObject({ kind: "loan", amount: 75000, lenderMemberId: carol.id, memberId: null, status: "confirmed" });

    const money = await getBudgetMoney(alice, budget.id);
    expect(money.borrowed).toBe(75000);
    expect(money.balance).toBe(75000);
    // Borrowed money isn't spent against the project.
    expect(money.spent).toBe(0);
    // Carol lent it; she isn't owed it the way someone who paid for something is.
    expect((await getOwed(alice, budget.id)).find((o) => o.memberId === carol.id)).toBeUndefined();

    const loans = await getCommunityLoans(alice, budget.cycleId);
    expect(loans).toMatchObject({ outstanding: 75000, carried: 0 });
    expect(loans.lenders).toEqual([expect.objectContaining({ name: "Carol", lent: 75000, repaid: 0, outstanding: 75000, withOpenEvents: 75000 })]);
  });

  it("needs exactly one lender, the event's holder, and no line", async () => {
    const { alice, bob, carol, budget, playspace } = await withProjects();
    await expect(recordEntry(alice, budget.id, loan(1000))).rejects.toThrow(/Say who lent it/);
    await expect(recordEntry(alice, budget.id, loan(1000, { lenderMemberId: carol.id, lenderName: "Someone" }))).rejects.toThrow(/Name the lender once/);
    await expect(recordEntry(bob, budget.id, loan(1000, { lenderName: "Bank of Aunt Jo" }))).rejects.toThrow(ForbiddenError);
    await expect(recordEntry(alice, null, loan(1000, { lenderName: "Bank of Aunt Jo" }))).rejects.toThrow(AppError);
    const [section] = await db.select().from(budgetSection).where(eq(budgetSection.budgetCycleId, budget.id)).limit(1);
    const [line] = await db
      .insert(budgetLine)
      .values({ communityId: alice.communityId, budgetCycleId: budget.id, sectionId: section.id, label: "Toilets", direction: "cost", estimateKind: "amount", amount: 5000 })
      .returning();
    await expect(recordEntry(alice, budget.id, loan(1000, { lenderName: "Bank of Aunt Jo", lineId: line.id }))).rejects.toThrow(/not a line/);
    // A loan goes against an approved project only.
    await expect(recordEntry(alice, budget.id, loan(1000, { lenderName: "Bank of Aunt Jo", proposalId: playspace.id }))).rejects.toThrow(
      /A loan can only be tied to an approved project/,
    );
    await approveBudgetProposal(alice, playspace.id);
    // A lender on anything but a loan is refused.
    await expect(
      recordEntry(alice, budget.id, { kind: "income", amount: 1000, description: "Tickets", occurredOn: TODAY, lenderName: "Jo" }),
    ).rejects.toThrow(AppError);
    // Someone outside the community is a name.
    expect(await recordEntry(alice, budget.id, loan(1000, { lenderName: "Bank of Aunt Jo", proposalId: playspace.id }))).toMatchObject({
      lenderMemberId: null,
      lenderName: "Bank of Aunt Jo",
    });
  });

  it("pays a lender back no more than is owed to them", async () => {
    const { alice, carol, budget } = await withProjects();
    await recordEntry(alice, budget.id, loan(50000, { lenderMemberId: carol.id }));
    await recordEntry(alice, budget.id, loan(20000, { lenderName: "Bank of Aunt Jo" }));

    await expect(recordEntry(alice, budget.id, repayment(60000, { lenderMemberId: carol.id }))).rejects.toThrow(/still owed to them/);
    await expect(recordEntry(alice, budget.id, repayment(100, { lenderName: "Nobody" }))).rejects.toThrow(ConflictError);

    const paid = await recordEntry(alice, budget.id, repayment(30000, { lenderMemberId: carol.id }));
    expect(paid.amount).toBe(-30000);
    // A name matches whatever its case.
    await recordEntry(alice, budget.id, repayment(20000, { lenderName: "bank of aunt jo" }));

    const loans = await getCommunityLoans(alice, budget.cycleId);
    expect(loans.outstanding).toBe(20000);
    expect(loans.lenders.find((l) => l.name === "Carol")).toMatchObject({ lent: 50000, repaid: 30000, outstanding: 20000 });
    expect(loans.lenders.find((l) => l.name === "Bank of Aunt Jo")).toMatchObject({ outstanding: 0 });
    expect((await getBudgetMoney(alice, budget.id)).spent).toBe(50000);
  });

  it("is undone by reversing the entry", async () => {
    const { alice, carol, budget } = await withProjects();
    const entry = await recordEntry(alice, budget.id, loan(50000, { lenderMemberId: carol.id }));
    await reverseEntry(alice, entry.id, { note: "Entered twice" });
    expect((await getCommunityLoans(alice, budget.cycleId)).outstanding).toBe(0);
    expect((await getBudgetMoney(alice, budget.id)).borrowed).toBe(0);
  });

  it("shows who lent what only to a holder and to each lender for their own", async () => {
    const { alice, bob, carol, dave, budget } = await withProjects();
    await recordEntry(alice, budget.id, loan(50000, { lenderMemberId: carol.id }));
    await recordEntry(alice, budget.id, loan(20000, { lenderName: "Bank of Aunt Jo" }));

    // Everyone sees the totals.
    expect(await getCommunityLoans(bob, budget.cycleId)).toEqual({ outstanding: 70000, carried: 0, lenders: [] });
    // Carol sees her own loan.
    expect((await getCommunityLoans(carol, budget.cycleId)).lenders.map((l) => l.name)).toEqual(["Carol"]);
    // Both holders see every lender.
    expect((await getCommunityLoans(alice, budget.cycleId)).lenders).toHaveLength(2);
    expect((await getCommunityLoans(dave)).lenders).toHaveLength(2);
    // An ordinary member's ledger doesn't show a loan someone else made.
    const bobsView = await listBudgetEntries(bob, budget.id);
    expect(bobsView.entries.some((e) => e.entry.kind === "loan")).toBe(false);
    // Carol's does show hers, named.
    const carolsView = await listBudgetEntries(carol, budget.id);
    expect(carolsView.entries.map((e) => [e.entry.kind, e.lenderName])).toEqual([["loan", "Carol"]]);
    // The holder sees both, each with its lender.
    const lenders = (await listBudgetEntries(alice, budget.id)).entries.map((e) => e.lenderName).sort();
    expect(lenders).toEqual(["Bank of Aunt Jo", "Carol"]);
  });
});

describe("Carrying loans to the next event (B7)", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  // The playspace, half borrowed from Carol, built and paid for; the event then
  // closes and settles with nothing left over.
  async function settledWithLoan() {
    const ctx = await withProjects();
    const { alice, carol, budget, event, playspace } = ctx;
    await setProjectLoanShare(alice, playspace.id, { loanBp: 5000 });
    await approveBudgetProposal(alice, playspace.id);
    await recordEntry(alice, budget.id, loan(75000, { lenderMemberId: carol.id, proposalId: playspace.id }));
    await recordEntry(alice, budget.id, {
      kind: "expense",
      amount: 75000,
      description: "Climbing frame",
      occurredOn: TODAY,
      proposalId: playspace.id,
      paidFromPot: true,
    });
    await closeCycle(alice, event.id, { overrideBudgetWarning: true });
    await settleEventBudget(alice, budget.id);
    return ctx;
  }

  const payoffLines = (budgetCycleId: string) =>
    db.select().from(budgetLine).where(and(eq(budgetLine.budgetCycleId, budgetCycleId), eq(budgetLine.loanPayoff, true)));

  it("opens the next event with a loan payoff line for what is still owed", async () => {
    const { alice } = await settledWithLoan();
    expect((await getCommunityLoans(alice)).carried).toBe(75000);

    const next = await createCycle(alice, { source: "blank", name: "Camp 2027" });
    const nextBudget = (await getBudgetCycleForCycle(alice, next.id))!;
    const lines = await payoffLines(nextBudget.id);
    expect(lines).toEqual([expect.objectContaining({ label: "Loan payoff", amount: 75000, direction: "cost" })]);

    // It sits in the base section, so it is in the base tier.
    const sections = await getBudgetSections(alice, nextBudget.id);
    const general = sections.sections.find((s) => s.lines.some((l) => l.line.loanPayoff));
    expect(general?.section.name).toBe("General");
    expect(sections.baseTotal).toBeGreaterThanOrEqual(75000);
  });

  it("is paid down by a repayment against the line, and the event after gets none", async () => {
    const { alice, carol, branch } = await settledWithLoan();
    const next = await createCycle(alice, { source: "blank", name: "Camp 2027" });
    const nextBudget = (await getBudgetCycleForCycle(alice, next.id))!;
    // Alice holds the new event's budget too.
    await claimTask(alice, (await insertOwnerTask(alice.communityId, branch.id, alice.id, next.id)).id);
    const [line] = await payoffLines(nextBudget.id);

    await recordEntry(alice, nextBudget.id, { kind: "income", amount: 75000, description: "Contributions", occurredOn: TODAY });
    await recordEntry(alice, nextBudget.id, repayment(75000, { lenderMemberId: carol.id, lineId: line.id }));
    expect((await getCommunityLoans(alice)).outstanding).toBe(0);
    const sections = await getBudgetSections(alice, nextBudget.id);
    const payoff = sections.sections.flatMap((s) => s.lines).find((l) => l.line.loanPayoff);
    expect(payoff?.actual).toBe(75000);

    await closeCycle(alice, next.id, { overrideBudgetWarning: true });
    await settleEventBudget(alice, nextBudget.id);

    // A clone of the year that paid it off doesn't copy its payoff line.
    const third = await createCycle(alice, { source: "clone_previous", name: "Camp 2028" });
    const thirdBudget = (await getBudgetCycleForCycle(alice, third.id))!;
    expect(await payoffLines(thirdBudget.id)).toHaveLength(0);
  });

  it("asks only one open event to pay it off", async () => {
    const { alice } = await settledWithLoan();
    const first = await createCycle(alice, { source: "blank", name: "Camp 2027" });
    const second = await createCycle(alice, { source: "blank", name: "Spring work weekend", confirmed: true });
    expect(await payoffLines((await getBudgetCycleForCycle(alice, first.id))!.id)).toHaveLength(1);
    expect(await payoffLines((await getBudgetCycleForCycle(alice, second.id))!.id)).toHaveLength(0);
  });

  it("isn't carried while the event that borrowed is still open", async () => {
    const { alice, carol, budget } = await withProjects();
    await recordEntry(alice, budget.id, loan(75000, { lenderMemberId: carol.id }));
    expect(await getCommunityLoans(alice)).toMatchObject({ outstanding: 75000, carried: 0 });
    const other = await createCycle(alice, { source: "blank", name: "Spring work weekend", confirmed: true });
    expect(await payoffLines((await getBudgetCycleForCycle(alice, other.id))!.id)).toHaveLength(0);
  });
});

describe("Asking the community fund for an amount (B17)", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("asks for any amount, with a reason, before any ask is published", async () => {
    const { alice, dave, budget } = await setUp();
    expect((await getAllocationOutlook(alice, budget.id)).canRequest).toBe(true);
    const req = await requestEventAllocation(alice, budget.id, { amount: 40000, note: "Deposit on the field" });
    expect(req).toMatchObject({ kind: "event_allocation", totalAmount: 40000 });
    expect(req.description).toMatch(/^Deposit on the field/);
    expect((await getAllocationOutlook(alice, budget.id)).reason).toMatch(/already waiting/);

    // The fund's holder decides it, with nobody behind it.
    const approved = await approveBudgetProposal(dave, req.id, { amount: 30000 });
    expect(approved).toMatchObject({ status: "approved", approvedAmount: 30000 });
    expect((await getBudgetMoney(alice, budget.id)).balance).toBe(30000);
  });

  it("needs an amount when the plan shows nothing short, and is the holder's to make", async () => {
    const { alice, bob, budget } = await setUp();
    await expect(requestEventAllocation(alice, budget.id)).rejects.toThrow(/say how much/);
    await expect(requestEventAllocation(bob, budget.id, { amount: 1000 })).rejects.toThrow();
  });
});
