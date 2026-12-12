import { AppError } from "@/lib/errors";

// Money, everywhere in the Budget module, is an integer number of cents
// (minor units). Stored that way, computed that way, passed between library
// functions and over the API that way. Only two places ever see anything else:
// what a person types into a form (parseMoney) and what a page shows
// (formatMoney). See docs/plans/budget-overhaul-plan.md, B14.
//
// There is no currency yet: amounts are shown as plain numbers, as they always
// have been. A community currency comes with the budget overhaul's later slices.

export const CENTS_PER_UNIT = 100;

// "74.95", "74,95", "1.500", "1,500.25", "1 500,25", "€ 12", "12" — and the
// numbers a JSON body might carry (74.95). Returns cents, or null when the text
// isn't an amount or has more than two decimals (a price never does, and
// silently rounding what someone typed is how a ledger stops adding up).
//
// One separator followed by one or two digits is the decimal mark; followed by
// exactly three digits it is a thousands separator ("1.500" is fifteen hundred,
// as it is written across most of Europe). With both "." and ",", whichever
// comes last is the decimal mark.
export function parseMoney(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    const cents = Math.round(raw * CENTS_PER_UNIT);
    // 74.95 * 100 is 7494.999…; anything further from a whole cent than float
    // noise had a third decimal.
    if (Math.abs(cents - raw * CENTS_PER_UNIT) > 1e-6) return null;
    return Object.is(cents, -0) ? 0 : cents;
  }
  let text = raw.trim().replace(/[\s  ']/g, "").replace(/^€|€$/g, "");
  if (text === "") return null;
  let sign = 1;
  if (text.startsWith("-") || text.startsWith("−")) {
    sign = -1;
    text = text.slice(1);
  }
  if (!/^[\d.,]+$/.test(text) || !/\d/.test(text)) return null;

  const lastDot = text.lastIndexOf(".");
  const lastComma = text.lastIndexOf(",");
  let intPart: string;
  let fracPart = "";
  if (lastDot >= 0 && lastComma >= 0) {
    const decimalAt = Math.max(lastDot, lastComma);
    const thousands = decimalAt === lastDot ? "," : ".";
    intPart = text.slice(0, decimalAt);
    fracPart = text.slice(decimalAt + 1);
    if (intPart.includes(text[decimalAt])) return null;
    if (!isGrouped(intPart, thousands)) return null;
    intPart = intPart.split(thousands).join("");
  } else if (lastDot >= 0 || lastComma >= 0) {
    const sep = lastDot >= 0 ? "." : ",";
    const parts = text.split(sep);
    if (parts.length === 2 && parts[1].length >= 1 && parts[1].length <= 2) {
      intPart = parts[0];
      fracPart = parts[1];
    } else if (isGrouped(text, sep)) {
      intPart = parts.join("");
    } else {
      return null;
    }
  } else {
    intPart = text;
  }
  if (intPart === "") intPart = "0";
  if (!/^\d+$/.test(intPart) || !/^\d{0,2}$/.test(fracPart)) return null;
  const cents = Number(intPart) * CENTS_PER_UNIT + Number(fracPart.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents)) return null;
  return sign * cents || 0;
}

// "1.500.000" grouped by "." — every group after the first exactly three digits.
function isGrouped(text: string, sep: string): boolean {
  const groups = text.split(sep);
  if (groups.length < 2) return /^\d+$/.test(text);
  return /^\d{1,3}$/.test(groups[0]) && groups.slice(1).every((g) => /^\d{3}$/.test(g));
}

// parseMoney for a form field that must hold an amount: throws the message a
// person can act on rather than a schema's "expected number, received NaN".
export function parseMoneyOrThrow(raw: string | number | null | undefined, what = "the amount"): number {
  const cents = parseMoney(raw);
  if (cents === null) throw new AppError(`Enter ${what} as a number, like 12 or 12.50`);
  return cents;
}

// For an optional form field: blank is null, anything else must parse.
export function parseOptionalMoney(raw: FormDataEntryValue | string | null | undefined, what = "the amount"): number | null {
  const text = raw === null || raw === undefined ? "" : String(raw).trim();
  return text === "" ? null : parseMoneyOrThrow(text, what);
}

// 7495 → "74.95", 40000 → "400", 123456 → "1,234.56" (in the server's or
// browser's locale, as amounts have always been shown). Cents appear only when
// there are some, so a plan of round numbers still reads as round numbers.
export function formatMoney(cents: number): string {
  const fraction = cents % CENTS_PER_UNIT !== 0;
  return (cents / CENTS_PER_UNIT).toLocaleString(undefined, {
    minimumFractionDigits: fraction ? 2 : 0,
    maximumFractionDigits: 2,
  });
}

// The value to put back into an input so it parses again unchanged: no
// grouping, "." as the decimal mark, cents only when there are some.
export function moneyInputValue(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "";
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const units = Math.floor(abs / CENTS_PER_UNIT);
  const rest = abs % CENTS_PER_UNIT;
  return rest === 0 ? `${sign}${units}` : `${sign}${units}.${String(rest).padStart(2, "0")}`;
}

// Per-person figures (what the plan works out to each, the suggested ask) are
// rounded up to a whole unit: nobody is asked for 230.97.
export function roundUpToWholeUnit(cents: number): number {
  return Math.ceil(cents / CENTS_PER_UNIT) * CENTS_PER_UNIT;
}
