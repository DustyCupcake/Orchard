// The arithmetic of sections and lines (docs/plans/budget-overhaul-plan.md
// B3-B5, B8), kept free of the database so it can be tested on its own and so
// every page and figure that needs it reads the same rules.
//
// Every amount is integer cents (src/lib/money.ts).

import { roundUpToWholeUnit } from "../money";

export type LineDirection = "cost" | "income";
export type EstimateKind = "amount" | "per_person" | "per_person_day" | "quantity";

export interface LineFigures {
  direction: LineDirection;
  estimateKind: EstimateKind;
  /** The estimate itself, the rate per person (per day), or the price of one. */
  amount: number;
  quantity: number | null;
  days: number | null;
  gifted: boolean;
  done: boolean;
}

/** What a line is expected to come to, before anything is spent on it. Gifted lines are zero. */
export function lineEstimate(line: LineFigures, people: number): number {
  if (line.gifted) return 0;
  switch (line.estimateKind) {
    case "amount":
      return line.amount;
    case "per_person":
      return line.amount * people;
    case "per_person_day":
      return line.amount * people * (line.days ?? 0);
    case "quantity":
      return line.amount * (line.quantity ?? 0);
  }
}

/**
 * What a line counts as in the plan (B4). Done means known: it counts at what
 * was actually spent (or received). Until then it counts at the larger of its
 * estimate and what has come in against it so far, so an overspend shows
 * before anyone closes the line. A gifted line counts at what was spent on it,
 * which is usually nothing.
 */
export function lineCountsAs(line: LineFigures, people: number, actual: number): number {
  if (line.done || line.gifted) return actual;
  return Math.max(lineEstimate(line, people), actual);
}

export interface SectionFigures {
  /** Sum of the cost lines, as they count. */
  costs: number;
  /** Sum of the income lines, as they count. */
  income: number;
  /** Contingency on the cost lines not done yet, rounded up to the cent. */
  contingency: number;
  /** costs + contingency − income: what the section adds to the base. */
  planned: number;
  /** What has been spent on the section's cost lines. */
  spent: number;
  lineCount: number;
  doneCount: number;
  /** Cost lines whose spending has passed their estimate. */
  overCount: number;
}

export function sectionFigures(
  lines: (LineFigures & { actual: number })[],
  contingencyBp: number,
  people: number,
): SectionFigures {
  let costs = 0;
  let income = 0;
  let openCosts = 0;
  let spent = 0;
  let doneCount = 0;
  let overCount = 0;
  for (const line of lines) {
    const counts = lineCountsAs(line, people, line.actual);
    if (line.direction === "cost") {
      costs += counts;
      spent += line.actual;
      if (!line.done && !line.gifted) openCosts += counts;
      if (!line.gifted && line.actual > lineEstimate(line, people)) overCount += 1;
    } else {
      income += counts;
    }
    if (line.done) doneCount += 1;
  }
  const contingency = Math.ceil((openCosts * contingencyBp) / 10000);
  return {
    costs,
    income,
    contingency,
    planned: costs + contingency - income,
    spent,
    lineCount: lines.length,
    doneCount,
    overCount,
  };
}

export interface Tiers {
  /** What the sections need, per person. */
  base: number;
  /** Base plus the proposals approved so far. */
  withApproved: number;
  /** Base plus every proposal approved or still waiting. */
  everything: number;
}

/**
 * The ask as tiers (B8): the average contribution each total needs from the
 * people counted, each rounded up to a whole unit, since nobody is asked for
 * 230.97. Each tier divides its own total once, so rounding never compounds.
 * Null with nobody to spread it over. A base below zero (more income than
 * costs) asks for nothing.
 */
export function tiersFor(
  totals: { base: number; approved: number; waiting: number },
  people: number,
): Tiers | null {
  if (people <= 0) return null;
  const per = (total: number) => Math.max(0, roundUpToWholeUnit(total / people));
  return {
    base: per(totals.base),
    withApproved: per(totals.base + totals.approved),
    everything: per(totals.base + totals.approved + totals.waiting),
  };
}

/** A line's estimate rule in words, for the line tables ("9 × 31 people × 6 days"). */
export function describeEstimate(
  line: Pick<LineFigures, "estimateKind" | "amount" | "quantity" | "days">,
  people: number,
  format: (cents: number) => string,
): string | null {
  switch (line.estimateKind) {
    case "amount":
      return null;
    case "per_person":
      return `${format(line.amount)} × ${people} ${people === 1 ? "person" : "people"}`;
    case "per_person_day":
      return `${format(line.amount)} × ${people} ${people === 1 ? "person" : "people"} × ${line.days ?? 0} ${line.days === 1 ? "day" : "days"}`;
    case "quantity":
      return `${line.quantity ?? 0} × ${format(line.amount)}`;
  }
}
