import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { budgetLine, budgetSection } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { AppError } from "@/lib/errors";
import { getBudgetCycle } from "./cycles";
import { getOwed, listBudgetEntries } from "./ledger";
import { getBudgetSections } from "./sections";

type Member = typeof memberTable.$inferSelect;

// Getting the numbers out (docs/plans/budget-overhaul-plan.md B15): CSV of the
// plan's lines (estimate against actual), of the ledger, and of who is owed,
// so the holder can always slice the app's numbers in a spreadsheet. Each reads
// through the same functions as the page, so a CSV never shows anyone more than
// the page does: the holder gets every entry, a section's manager their
// sections' entries and their own, anyone else their own rows.
//
// Amounts are plain decimals with a point ("74.95", "-74.95"); entries are
// oldest first, as a sheet is kept.

export type ExportKind = "lines" | "ledger" | "owed";

/** Text, an amount in cents, or empty. */
export type Cell = string | { cents: number } | null;

/** Cents as "74.95"; negative keeps its sign. */
export function centsToDecimal(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

// A text cell a spreadsheet would read as a formula is prefixed with a quote,
// so a description like "=HYPERLINK(…)" stays text. Amounts are written as
// they are: "-74.95" is a number, not a formula.
function cellText(cell: Cell): string {
  if (cell === null) return "";
  if (typeof cell === "object") return centsToDecimal(cell.cents);
  const s = /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: Cell[][]): string {
  return rows.map((row) => row.map(cellText).join(",")).join("\r\n");
}

const amount = (cents: number): Cell => ({ cents });

export async function exportBudgetCsv(
  actor: Member,
  budgetCycleId: string,
  kind: ExportKind,
): Promise<{ filename: string; csv: string }> {
  const budget = await getBudgetCycle(actor, budgetCycleId);
  if (budget.cycleId === null) throw new AppError("Export is for an event's budget");
  const slug = budget.title
      .normalize("NFD")
      .replace(/[^A-Za-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .toLowerCase() || "budget";

  if (kind === "lines") {
    const { sections } = await getBudgetSections(actor, budgetCycleId);
    const rows: Cell[][] = [["Section", "Line", "Direction", "Estimate", "Actual", "Counts as", "Left", "Done", "Note"]];
    for (const s of sections) {
      for (const l of s.lines) {
        rows.push([
          s.section.name,
          l.line.label,
          l.line.direction === "income" ? "Income" : "Cost",
          amount(l.estimate),
          amount(l.actual),
          amount(l.countsAs),
          amount(l.estimate - l.actual),
          l.line.doneAt ? "Yes" : "",
          l.line.note ?? "",
        ]);
      }
    }
    return { filename: `${slug}-lines.csv`, csv: toCsv(rows) };
  }

  if (kind === "owed") {
    const owed = await getOwed(actor, budgetCycleId);
    const rows: Cell[][] = [["Member", "Paid out of pocket", "Paid back", "Still owed", "Waiting to be confirmed"]];
    for (const o of owed) rows.push([o.name, amount(o.fronted), amount(o.paidBack), amount(o.owed), amount(o.waiting)]);
    return { filename: `${slug}-owed.csv`, csv: toCsv(rows) };
  }

  const { entries } = await listBudgetEntries(actor, budgetCycleId);
  const lines = await db
    .select({ id: budgetLine.id, label: budgetLine.label, section: budgetSection.name })
    .from(budgetLine)
    .innerJoin(budgetSection, eq(budgetSection.id, budgetLine.sectionId))
    .where(and(eq(budgetLine.budgetCycleId, budgetCycleId), eq(budgetLine.communityId, actor.communityId)));
  const lineOf = new Map(lines.map((l) => [l.id, l] as const));
  const KIND: Record<string, string> = {
    expense: "Expense",
    income: "Income",
    contribution: "Contribution",
    reimbursement: "Paid back",
    adjustment: "Correction",
    allocation: "Transfer",
    settlement: "Settlement",
    opening_balance: "Opening balance",
  };
  const rows: Cell[][] = [
    ["Date", "Kind", "Section", "Line", "Description", "Amount", "Paid by", "Receipt", "Status", "Line done", "Flag", "Entered by", "Reverses"],
  ];
  for (const { entry, memberName, submitterName } of [...entries].reverse()) {
    const line = entry.lineId ? lineOf.get(entry.lineId) : undefined;
    const paidBy =
      entry.kind === "expense" || (entry.kind === "adjustment" && entry.amount > 0) ? (memberName ?? "Event account") : (memberName ?? "");
    rows.push([
      entry.occurredOn,
      KIND[entry.kind] ?? entry.kind,
      line?.section ?? "",
      line?.label ?? "",
      entry.description,
      amount(entry.amount),
      paidBy,
      entry.receipt === "have" ? "Yes" : entry.receipt === "missing" ? "No" : "",
      entry.status === "confirmed" ? "Counted" : entry.status === "pending" ? "Waiting" : "Rejected",
      entry.closesLine ? "Yes" : "",
      entry.flagNote ?? "",
      submitterName,
      entry.reversesEntryId ? "Yes" : "",
    ]);
  }
  return { filename: `${slug}-ledger.csv`, csv: toCsv(rows) };
}
