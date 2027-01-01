import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { budgetEntry, budgetSection, community, cycle, member } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { AppError } from "@/lib/errors";
import { parseMoney } from "@/lib/money";
import { getBudgetCycle } from "./cycles";
import { payBack, recordEntry } from "./ledger";
import { holdsBudgetGrant } from "./owner";
import { requireEventTakingPart } from "./proposals";
import { canManageSection, createBudgetLine, createBudgetSection, listBudgetLineChoices, managedLineIds } from "./sections";
import { membersOf } from "../members/current";

type Member = typeof memberTable.$inferSelect;

// Getting a spreadsheet in (docs/plans/budget-overhaul-plan.md B15): a paste
// from a sheet, or a CSV, of expenses and money in, or of a plan's lines. It is
// always two steps. The preview reads every row and says what it would become
// and what is wrong with it, and writes nothing; the import reads the same text
// again with the choices made on the preview (which line each row goes
// against, which rows to leave out), refuses if any chosen row still has a
// problem, and only then writes.
//
// Each row is entered through the same functions as the forms (recordEntry,
// payBack, createBudgetLine), so the trust rule, privacy and every check apply
// unchanged: a member's rows wait for the holder, a section manager's count in
// their own section, the holder's count.
//
// A row has *problems* (it can't be imported as it stands) and *warnings* (it
// can, but probably shouldn't be: it looks like another row, or like something
// already in the ledger). A warned row is left out unless it is ticked.

// ---------------------------------------------------------------------------
// Reading the text
// ---------------------------------------------------------------------------

/**
 * A paste from a spreadsheet is tab-separated; a CSV is comma- or
 * semicolon-separated (the latter where a comma is the decimal mark). Quoted
 * cells may hold the separator, quotes ("") and line breaks.
 */
export function parseTable(raw: string): string[][] {
  const text = raw.replace(/^﻿/, "");
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const count = (ch: string) => firstLine.split(ch).length - 1;
  const sep = count("\t") > 0 ? "\t" : count(";") > count(",") ? ";" : ",";

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => c.trim()));
}

/** Lowercase, no accents, no punctuation: how names and labels are compared. */
export function normalise(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

type Column =
  | "date"
  | "line"
  | "section"
  | "description"
  | "amount"
  | "amountIn"
  | "amountOut"
  | "paidBy"
  | "receipt"
  | "paidBack"
  | "estimate"
  | "note";

const HEADERS: Record<Column, string[]> = {
  date: ["date", "datum", "day", "when"],
  line: ["line", "budget line", "category", "categorie", "item", "line item", "post"],
  section: ["section", "branch", "sectie"],
  description: ["description", "what", "details", "omschrijving", "for what", "label"],
  amount: ["amount", "bedrag", "cost", "price", "sum", "total"],
  amountIn: ["amount in", "in", "money in", "income", "received"],
  amountOut: ["amount out", "out", "money out", "spent", "expense", "expenses"],
  paidBy: ["paid by", "payer", "who paid", "who", "by", "from", "betaald door"],
  receipt: ["receipt", "receipts", "bon", "ticket", "proof"],
  paidBack: ["reimbursed", "paid back", "refunded", "terugbetaald", "settled"],
  estimate: ["estimate", "estimated", "planned", "plan", "budget", "budget planning"],
  note: ["note", "notes", "comment", "comments", "opmerking"],
};

const HEADER_OF = new Map<string, Column>(
  (Object.entries(HEADERS) as [Column, string[]][]).flatMap(([col, names]) => names.map((n) => [n, col] as const)),
);

function readHeader(header: string[]) {
  const at: Partial<Record<Column, number>> = {};
  const ignored: string[] = [];
  header.forEach((name, i) => {
    if (!name) return;
    const col = HEADER_OF.get(normalise(name));
    if (col && at[col] === undefined) at[col] = i;
    else ignored.push(name);
  });
  return { at, ignored };
}

const pick = (cells: string[], i: number | undefined) => (i === undefined ? "" : (cells[i] ?? "").trim());

/** "24-04-2026", "24/4/26", "24.04.2026" (day first, as written in Europe) or "2026-04-24". */
export function parseSheetDate(raw: string): string | null {
  const s = raw.trim();
  let y: number, m: number, d: number;
  let match = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match) {
    [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else if ((match = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/))) {
    [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (y < 100) y += 2000;
  } else {
    return null;
  }
  const iso = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso) ? iso : null;
}

const YES = new Set(["yes", "y", "have", "true", "1", "ja", "j", "x", "ok"]);
const NO = new Set(["no", "n", "missing", "false", "0", "nee", "none", "lost"]);

// Words that mean "the event's own account paid", besides the event's and the
// community's names.
const POT_WORDS = new Set(["pot", "account", "the account", "event account", "the pot", "bank", "camp", "the camp", "event", "cash", "kas", "pot account"]);

const STOP = new Set(["the", "and", "for", "with", "from", "van", "het", "een", "voor", "des", "les", "der"]);

function tokens(s: string): Set<string> {
  return new Set(
    normalise(s)
      .split(" ")
      .filter((t) => t.length >= 3 && !STOP.has(t))
      .map((t) => (t.length > 4 && t.endsWith("s") ? t.slice(0, -1) : t)),
  );
}

function overlap(a: Set<string>, b: Set<string>) {
  let n = 0;
  for (const t of a) if (b.has(t)) n++;
  return n;
}

// ---------------------------------------------------------------------------
// Previews
// ---------------------------------------------------------------------------

export type ImportPayer = { kind: "pot" } | { kind: "member"; id: string; name: string } | { kind: "none" };

export interface EntryImportRow {
  /** The row's number in the sheet, counting the header as row 1. */
  row: number;
  kind: "expense" | "income" | "contribution" | null;
  amount: number | null;
  occurredOn: string | null;
  description: string;
  /** What the row's category or line column said. */
  category: string;
  payer: ImportPayer;
  /** What the row's paid-by column said. */
  payerText: string;
  receipt: "have" | "missing" | null;
  /** "Deducted from contribution": counted as what they paid in. */
  asContribution: boolean;
  /** Already paid back, so a reimbursement is written with it. */
  paidBack: boolean;
  lineId: string | null;
  /** How the line was found: the row named it, a guess from its words, or none. */
  lineMatch: "named" | "guessed" | "none" | "chosen";
  problems: string[];
  warnings: string[];
  /** Imported unless left out: rows with a warning start left out. */
  include: boolean;
}

export interface LineImportRow {
  row: number;
  section: string;
  /** The section it goes in, if it exists already; otherwise it is added. */
  sectionId: string | null;
  label: string;
  amount: number | null;
  note: string;
  problems: string[];
  warnings: string[];
  include: boolean;
}

export interface LineChoice {
  id: string;
  label: string;
  sectionName: string;
  direction: "cost" | "income";
}

export type ImportPreview =
  | {
      kind: "entries";
      columns: string[];
      ignoredColumns: string[];
      rows: EntryImportRow[];
      lines: LineChoice[];
      asHolder: boolean;
    }
  | { kind: "lines"; columns: string[]; ignoredColumns: string[]; rows: LineImportRow[]; asHolder: boolean };

/** What the person changed on the preview, by sheet row number. */
export const importChoicesInput = z.record(
  z.string(),
  z.object({
    include: z.boolean().optional(),
    // "" or null: no line.
    lineId: z.string().uuid().or(z.literal("")).nullable().optional(),
  }),
);
export type ImportChoices = z.infer<typeof importChoicesInput>;

export const importInput = z.object({
  text: z.string().max(500_000, "That is too much to import at once — split it up"),
  choices: importChoicesInput.optional(),
});

async function requireImportableBudget(actor: Member, budgetCycleId: string) {
  const budget = await getBudgetCycle(actor, budgetCycleId);
  if (budget.cycleId === null) {
    throw new AppError("Import goes into an event's budget; the community's own budget has no lines to import against");
  }
  await requireEventTakingPart(actor, budget);
  return budget;
}

/**
 * Reads the text and says, row by row, what each would become and what is
 * wrong with it. Writes nothing. With `choices`, the rows are read as the
 * preview's person left them (a line chosen, a row left out or put back).
 */
export async function previewImport(
  actor: Member,
  budgetCycleId: string,
  text: string,
  choices: ImportChoices = {},
): Promise<ImportPreview> {
  const budget = await requireImportableBudget(actor, budgetCycleId);
  const table = parseTable(text).filter((r) => r.some((c) => c !== ""));
  if (table.length < 2) {
    throw new AppError("Paste a header row and at least one row under it");
  }
  const { at, ignored } = readHeader(table[0]);
  const columns = (Object.keys(at) as Column[]).map((c) => table[0][at[c]!]);
  const asHolder = await holdsBudgetGrant(actor, { cycleId: budget.cycleId });

  // Keep the sheet's own row numbers, blank rows included, so "row 29" means the
  // same row in the sheet and on the preview.
  const all = parseTable(text);
  const headerIndex = all.findIndex((r) => r.some((c) => c !== ""));
  const body = all
    .map((cells, i) => ({ cells, row: i + 1 }))
    .slice(headerIndex + 1)
    .filter(({ cells }) => cells.some((c) => c !== ""));

  const isLines = at.estimate !== undefined && at.date === undefined;
  if (isLines) {
    if (at.line === undefined && at.description === undefined) {
      throw new AppError("A plan needs a column naming each line (Line, Item or Category) and one for its Estimate");
    }
    return { kind: "lines", columns, ignoredColumns: ignored, asHolder, rows: await previewLines(actor, budget, at, body, choices, asHolder) };
  }
  if (at.date === undefined || (at.amount === undefined && at.amountIn === undefined && at.amountOut === undefined)) {
    throw new AppError(
      "Couldn't find the columns: expenses need at least a Date and an Amount (or Amount in / Amount out); a plan needs a Line and an Estimate",
    );
  }
  const lines = (await listBudgetLineChoices(actor, budget.id)).map((l) => ({
    id: l.id,
    label: l.label,
    sectionName: l.sectionName,
    direction: l.direction,
  }));
  return {
    kind: "entries",
    columns,
    ignoredColumns: ignored,
    asHolder,
    lines,
    rows: await previewEntries(actor, budget, at, body, choices, asHolder, lines),
  };
}

type Body = { cells: string[]; row: number }[];
type BudgetRow = Awaited<ReturnType<typeof getBudgetCycle>>;

async function previewEntries(
  actor: Member,
  budget: BudgetRow,
  at: Partial<Record<Column, number>>,
  body: Body,
  choices: ImportChoices,
  asHolder: boolean,
  lines: LineChoice[],
): Promise<EntryImportRow[]> {
  const members = await db
    .select({ id: member.id, name: member.name })
    .from(member)
    .where(membersOf(actor.communityId));
  const [names] = await db
    .select({ community: community.name, event: cycle.name })
    .from(cycle)
    .innerJoin(community, eq(community.id, cycle.communityId))
    .where(eq(cycle.id, budget.cycleId!));
  const potNames = new Set([...POT_WORDS, normalise(names?.community ?? ""), normalise(names?.event ?? ""), normalise(budget.title)]);
  potNames.delete("");

  const byName = new Map<string, typeof members>();
  const byFirst = new Map<string, typeof members>();
  for (const m of members) {
    const full = normalise(m.name);
    byName.set(full, [...(byName.get(full) ?? []), m]);
    const first = full.split(" ")[0];
    byFirst.set(first, [...(byFirst.get(first) ?? []), m]);
  }

  // Lines this person manages through a task, for the trust rule's pot check.
  const managed = asHolder ? new Set<string>() : await managedLineIds(actor, budget.cycleId!);

  // Entries already in the ledger, for "this is already here".
  const existing = await db
    .select({ kind: budgetEntry.kind, amount: budgetEntry.amount, occurredOn: budgetEntry.occurredOn, description: budgetEntry.description })
    .from(budgetEntry)
    .where(and(eq(budgetEntry.communityId, actor.communityId), eq(budgetEntry.cycleId, budget.cycleId!), ne(budgetEntry.status, "rejected")));
  const existingKey = new Map<string, string>();
  for (const e of existing) {
    if (e.kind !== "expense" && e.kind !== "income" && e.kind !== "contribution") continue;
    existingKey.set(`${e.kind}|${Math.abs(e.amount)}|${e.occurredOn}`, e.description);
  }
  const seen = new Map<string, number>();

  const guesses = guessSheetLines(
    body.map(({ cells, row }) => {
      const out = pick(cells, at.amountOut) || pick(cells, at.amount);
      const into = pick(cells, at.amountIn);
      const category = pick(cells, at.line);
      return {
        row,
        category,
        section: pick(cells, at.section),
        description: pick(cells, at.description) || category,
        // Money in from a member is a contribution, which has no line; the
        // guess is only used for income and expenses.
        direction: out && !into ? ("cost" as const) : into && !out ? ("income" as const) : null,
      };
    }),
    lines,
  );

  const out: EntryImportRow[] = [];
  for (const { cells, row } of body) {
    const problems: string[] = [];
    const warnings: string[] = [];
    const category = pick(cells, at.line);
    const description = pick(cells, at.description) || category;
    const payerText = pick(cells, at.paidBy);

    // Which way the money went, and how much.
    let kind: EntryImportRow["kind"] = null;
    let amount: number | null = null;
    const inText = pick(cells, at.amountIn);
    const outText = pick(cells, at.amountOut) || pick(cells, at.amount);
    if (inText && outText) {
      problems.push("Both money in and money out — split it into two rows");
    } else if (outText) {
      amount = parseMoney(outText);
      if (amount === null) problems.push(`"${outText}" isn't an amount`);
      else if (amount < 0) {
        problems.push("A negative amount: put money in under an Amount in column");
        amount = null;
      } else kind = "expense";
    } else if (inText) {
      amount = parseMoney(inText);
      if (amount === null) problems.push(`"${inText}" isn't an amount`);
      else if (amount < 0) {
        problems.push("A negative amount in");
        amount = null;
      } else kind = "income";
    } else {
      problems.push("No amount");
    }
    if (amount === 0) {
      problems.push("The amount is zero");
      amount = null;
    }

    const dateText = pick(cells, at.date);
    const occurredOn = dateText ? parseSheetDate(dateText) : null;
    if (!dateText) problems.push("No date");
    else if (!occurredOn) problems.push(`"${dateText}" isn't a date (write it day first, like 24-04-2026, or as 2026-04-24)`);
    if (!description) problems.push("Say what it was");

    // Who paid, or who it came from.
    let payer: ImportPayer = { kind: "none" };
    const payerKey = normalise(payerText);
    if (payerKey) {
      const exact = byName.get(payerKey) ?? [];
      const first = exact.length === 0 ? (byFirst.get(payerKey) ?? []) : [];
      const found = exact.length > 0 ? exact : first;
      if (found.length === 1) payer = { kind: "member", id: found[0].id, name: found[0].name };
      else if (found.length > 1) problems.push(`More than one member is called "${payerText}" — write their full name`);
      else if (potNames.has(payerKey)) payer = { kind: "pot" };
      else problems.push(`No member called "${payerText}" — add them, or change the name in the sheet`);
    }

    // Money in from a member is their contribution; from nobody named, income.
    if (kind === "income" && payer.kind === "member") kind = "contribution";
    if (kind === "income" && payer.kind === "pot") {
      problems.push("Money in from the event's own account — say who it came from");
    }
    const looksLikeLoan = /\bloans?\b|\blening\b/i.test(`${category} ${description}`);
    if ((kind === "income" || kind === "contribution") && looksLikeLoan) {
      problems.push("This looks like a loan, which the budget can't record yet (it comes with projects and loans) — leave it out for now");
    }

    // The receipt, and what became of the money owed.
    const receiptKey = normalise(pick(cells, at.receipt));
    const receipt = YES.has(receiptKey) ? "have" : NO.has(receiptKey) ? "missing" : null;
    if (receiptKey && receipt === null) warnings.push(`Didn't understand the receipt "${pick(cells, at.receipt)}" — left blank`);
    const settled = normalise(pick(cells, at.paidBack));
    const asContribution = /contribution|bijdrage/.test(settled);
    const paidBack = !asContribution && (YES.has(settled) || /^(paid|paid back|reimbursed|done|terugbetaald)$/.test(settled));
    if ((asContribution || paidBack) && !(kind === "expense" && payer.kind === "member")) {
      problems.push(asContribution ? "Only an expense someone paid themselves can count as their contribution" : "Only an expense someone paid themselves is paid back");
    }
    if (paidBack && !asHolder) problems.push("Only the budget's holder records paying someone back");

    // Which line it goes against.
    const choice = choices[String(row)];
    let lineId: string | null = null;
    let lineMatch: EntryImportRow["lineMatch"] = "none";
    const direction = kind === "income" ? "income" : kind === "expense" ? "cost" : null;
    if (direction) {
      if (choice && choice.lineId !== undefined) {
        lineId = choice.lineId || null;
        lineMatch = "chosen";
        if (lineId && !lines.some((l) => l.id === lineId && l.direction === direction)) {
          problems.push(kind === "expense" ? "That line isn't a cost line of this budget" : "That line isn't an income line of this budget");
        }
      } else {
        const guess = guesses.get(row);
        lineId = guess?.lineId ?? null;
        lineMatch = guess?.match ?? "none";
      }
    }
    const line = lines.find((l) => l.id === lineId);

    // The trust rule, as recordEntry will apply it.
    if (!asHolder && kind) {
      if (kind === "income") problems.push("Income is recorded by the budget's holder");
      if (payer.kind === "member" && payer.id !== actor.id) problems.push("You can add only what you paid yourself");
      if (payer.kind === "pot" && !(kind === "expense" && line && managed.has(line.id))) {
        problems.push("Only the holder, or a section's manager in their own section, enters what the event's account paid");
      }
    }
    if (asHolder && kind === "expense" && payer.kind === "none") {
      problems.push("Say who paid: a member's name, or the event's account");
    }
    if (asHolder && kind === "contribution" && payer.kind === "none") problems.push("Say who paid it in");

    // Looks like another row, or like something already entered.
    if (kind && amount !== null && occurredOn) {
      const key = `${kind}|${amount}|${occurredOn}`;
      const earlier = seen.get(key);
      if (earlier !== undefined) warnings.push(`Same amount and date as row ${earlier} — is it the same?`);
      else seen.set(key, row);
      const there = existingKey.get(key);
      if (there !== undefined) warnings.push(`Already in the ledger as "${there}", same amount and date`);
    }

    const include = choice?.include ?? (problems.length === 0 && warnings.length === 0);
    out.push({
      row,
      kind,
      amount,
      occurredOn,
      description,
      category,
      payer,
      payerText,
      receipt: kind === "expense" ? receipt : null,
      asContribution,
      paidBack,
      lineId,
      lineMatch,
      problems,
      warnings,
      include,
    });
  }
  return out;
}

/**
 * Guesses for every row of a sheet. A row matched only by its category (its
 * description shares no word with any line) takes instead the line most of
 * that category's other rows matched by their own words, when most of them
 * agree: a sheet's "Build materials" rows that mostly went to the dome send
 * its "PVC glue" there too, rather than to whichever line says "build".
 */
function guessSheetLines(
  rows: { row: number; category: string; section: string; description: string; direction: "cost" | "income" | null }[],
  lines: LineChoice[],
) {
  const guesses = new Map<number, ReturnType<typeof guessLine>>();
  const votes = new Map<string, Map<string, number>>();
  for (const r of rows) {
    if (!r.direction) continue;
    const g = guessLine(
      lines.filter((l) => l.direction === r.direction),
      r.category,
      r.section,
      r.description,
    );
    guesses.set(r.row, g);
    const key = `${r.direction}|${normalise(r.category)}`;
    if (g.lineId && (g.match === "named" || g.byWords) && normalise(r.category)) {
      const tally = votes.get(key) ?? new Map<string, number>();
      tally.set(g.lineId, (tally.get(g.lineId) ?? 0) + 1);
      votes.set(key, tally);
    }
  }
  for (const r of rows) {
    const g = guesses.get(r.row);
    if (!g || g.match === "named" || g.byWords) continue;
    const tally = votes.get(`${r.direction}|${normalise(r.category)}`);
    if (!tally) continue;
    const total = [...tally.values()].reduce((a, b) => a + b, 0);
    const [top, count] = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
    if (count >= 2 && count * 2 > total) guesses.set(r.row, { lineId: top, match: "guessed" });
  }
  return guesses;
}

/**
 * The line a row most likely goes against. A row whose category is a line's
 * name goes there; one whose category is a section with a single line goes
 * there; otherwise the line sharing the most words with the row's description
 * and category, if one clearly does. A sheet's categories are often coarser
 * than the plan's lines, so the preview shows the guess and lets it be changed.
 */
export function guessLine(
  lines: LineChoice[],
  category: string,
  section: string,
  description: string,
): { lineId: string | null; match: "named" | "guessed" | "none"; byWords?: boolean } {
  const cat = normalise(category);
  const sec = normalise(section);
  if (cat) {
    const named = lines.filter((l) => normalise(l.label) === cat);
    const inSection = named.filter((l) => !sec || normalise(l.sectionName) === sec);
    if (inSection.length === 1) return { lineId: inSection[0].id, match: "named" };
    if (named.length === 1) return { lineId: named[0].id, match: "named" };
  }
  const desc = tokens(description);
  const catTokens = tokens(`${category} ${section}`);
  let best: { id: string; score: number; byWords: boolean } | null = null;
  let tie = false;
  for (const l of lines) {
    const label = tokens(l.label);
    const sectionName = tokens(l.sectionName);
    const words = 3 * overlap(desc, label) + overlap(desc, sectionName);
    const score = words + 2 * overlap(catTokens, label) + overlap(catTokens, sectionName);
    if (score === 0) continue;
    if (!best || score > best.score) {
      best = { id: l.id, score, byWords: words > 0 };
      tie = false;
    } else if (score === best.score) {
      tie = true;
    }
  }
  if (best && !tie && best.score >= 2) return { lineId: best.id, match: "guessed", byWords: best.byWords };
  // A section named by the category, with only one line in it.
  const sectionLines = lines.filter((l) => normalise(l.sectionName) === (sec || cat));
  if (sectionLines.length === 1) return { lineId: sectionLines[0].id, match: "guessed" };
  return { lineId: null, match: "none" };
}

async function previewLines(
  actor: Member,
  budget: BudgetRow,
  at: Partial<Record<Column, number>>,
  body: Body,
  choices: ImportChoices,
  asHolder: boolean,
): Promise<LineImportRow[]> {
  const sections = await db.select().from(budgetSection).where(eq(budgetSection.budgetCycleId, budget.id));
  const existing = await listBudgetLineChoices(actor, budget.id);
  const canManage = new Map<string, boolean>();
  for (const s of sections) canManage.set(s.id, await canManageSection(actor, budget, s));

  const out: LineImportRow[] = [];
  const seen = new Set<string>();
  let lastSection = "";
  for (const { cells, row } of body) {
    const problems: string[] = [];
    const warnings: string[] = [];
    const section = pick(cells, at.section) || lastSection;
    lastSection = section;
    const label = pick(cells, at.line) || pick(cells, at.description);
    const estimateText = pick(cells, at.estimate);
    const note = pick(cells, at.note);
    const amount = estimateText ? parseMoney(estimateText) : 0;

    if (!label) problems.push("No line name");
    if (!section) problems.push("No section — add a Section column, or put the section on the row above");
    if (amount === null) problems.push(`"${estimateText}" isn't an amount`);
    else if (amount < 0) problems.push("An estimate can't be negative");

    const sectionRow = sections.find((s) => normalise(s.name) === normalise(section));
    if (section && !sectionRow && !asHolder) problems.push(`There's no section "${section}", and only the budget's holder adds sections`);
    if (sectionRow && !canManage.get(sectionRow.id)) problems.push(`You don't manage the ${sectionRow.name} section`);

    const key = `${normalise(section)}|${normalise(label)}`;
    if (label && section) {
      if (existing.some((l) => normalise(l.sectionName) === normalise(section) && normalise(l.label) === normalise(label))) {
        warnings.push("This section already has a line by that name");
      }
      if (seen.has(key)) warnings.push("The same line appears earlier in the paste");
      seen.add(key);
    }

    const choice = choices[String(row)];
    out.push({
      row,
      section,
      sectionId: sectionRow?.id ?? null,
      label,
      amount: amount !== null && amount >= 0 ? amount : null,
      note,
      problems,
      warnings,
      include: choice?.include ?? (problems.length === 0 && warnings.length === 0),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Importing
// ---------------------------------------------------------------------------

export interface ImportResult {
  kind: "entries" | "lines";
  imported: number;
  /** Of the imported entries, how many wait for the holder. */
  waiting: number;
  sectionsAdded: number;
  left: number;
}

/**
 * Imports the rows the preview left ticked. Reads the text again rather than
 * trusting anything the page sent back beyond the choices, and refuses the
 * whole import if a ticked row has a problem, so nothing is half-imported for
 * a reason the preview showed.
 */
export async function importRows(actor: Member, budgetCycleId: string, input: z.input<typeof importInput>): Promise<ImportResult> {
  const { text, choices } = importInput.parse(input);
  const preview = await previewImport(actor, budgetCycleId, text, choices ?? {});
  const chosen = (preview.rows as (EntryImportRow | LineImportRow)[]).filter((r) => r.include);
  const blocked = chosen.filter((r) => r.problems.length > 0);
  if (blocked.length > 0) {
    throw new AppError(
      `Fix or leave out ${blocked.length === 1 ? "row" : "rows"} ${blocked.map((r) => r.row).join(", ")} first: ${blocked[0].problems[0]}`,
    );
  }
  if (chosen.length === 0) throw new AppError("Nothing is ticked to import");
  const left = preview.rows.length - chosen.length;

  if (preview.kind === "lines") {
    let sectionsAdded = 0;
    const sectionIds = new Map<string, string>();
    for (const r of chosen as LineImportRow[]) {
      const key = normalise(r.section);
      let sectionId = r.sectionId ?? sectionIds.get(key);
      if (!sectionId) {
        sectionId = (await createBudgetSection(actor, budgetCycleId, { name: r.section })).id;
        sectionIds.set(key, sectionId);
        sectionsAdded++;
      }
      await createBudgetLine(actor, sectionId, { label: r.label, amount: r.amount ?? 0, note: r.note || null });
    }
    return { kind: "lines", imported: chosen.length, waiting: 0, sectionsAdded, left };
  }

  let waiting = 0;
  const paidBack = new Map<string, number>();
  for (const r of chosen as EntryImportRow[]) {
    const created = await recordEntry(actor, budgetCycleId, {
      kind: r.kind!,
      amount: r.amount!,
      description: r.description,
      occurredOn: r.occurredOn!,
      lineId: r.kind === "contribution" ? null : r.lineId,
      ...(r.payer.kind === "pot" ? { paidFromPot: true } : r.payer.kind === "member" ? { memberId: r.payer.id } : {}),
      receipt: r.receipt,
      asContribution: r.asContribution,
    });
    if (created.status === "pending") waiting++;
    if (r.paidBack && r.payer.kind === "member") {
      paidBack.set(r.payer.id, (paidBack.get(r.payer.id) ?? 0) + r.amount!);
    }
  }
  for (const [memberId, amount] of paidBack) {
    await payBack(actor, budgetCycleId, { memberId, amount });
  }
  return { kind: "entries", imported: chosen.length, waiting, sectionsAdded: 0, left };
}
