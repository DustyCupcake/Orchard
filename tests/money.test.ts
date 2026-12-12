import { describe, expect, it } from "vitest";
import { formatMoney, moneyInputValue, parseMoney, parseMoneyOrThrow, parseOptionalMoney, roundUpToWholeUnit } from "@/lib/money";
import { AppError } from "@/lib/errors";

// Amounts are integer cents everywhere in the Budget module; these pin the two
// edges where they are not: what a person types, and what a page shows.
describe("parseMoney", () => {
  it("reads whole amounts and amounts with cents, with either decimal mark", () => {
    expect(parseMoney("12")).toBe(1200);
    expect(parseMoney("74.95")).toBe(7495);
    expect(parseMoney("74,95")).toBe(7495);
    expect(parseMoney("0.5")).toBe(50);
    expect(parseMoney("12,5")).toBe(1250);
    expect(parseMoney(".75")).toBe(75);
    expect(parseMoney("0")).toBe(0);
  });

  // So a lone separator with exactly three digits after it is never a third
  // decimal: "12.505" is twelve thousand five hundred and five.
  it("reads thousands separators the way they are written", () => {
    expect(parseMoney("12.505")).toBe(1250500);
    expect(parseMoney("1.500")).toBe(150000);
    expect(parseMoney("1,500")).toBe(150000);
    expect(parseMoney("1,234.56")).toBe(123456);
    expect(parseMoney("1.234,56")).toBe(123456);
    expect(parseMoney("1 234,56")).toBe(123456);
    expect(parseMoney("1 234,56")).toBe(123456);
    expect(parseMoney("12.345.678")).toBe(1234567800);
  });

  it("ignores a euro sign and surrounding space, and keeps a minus", () => {
    expect(parseMoney(" €12.50 ")).toBe(1250);
    expect(parseMoney("12 €")).toBe(1200);
    expect(parseMoney("-30")).toBe(-3000);
  });

  it("reads numbers as units, refusing a third decimal rather than rounding it", () => {
    expect(parseMoney(74.95)).toBe(7495);
    expect(parseMoney(0.1 + 0.2)).toBe(30);
    expect(parseMoney(400)).toBe(40000);
    expect(parseMoney(1.005)).toBeNull();
    expect(parseMoney(Number.NaN)).toBeNull();
    expect(parseMoney(Infinity)).toBeNull();
  });

  it("refuses what isn't an amount", () => {
    for (const bad of ["", " ", "abc", "12.345,6.7", "1.2.3", "12.", "1,23,4", "12.5055", "1.234,567", "1e3", "--3", "€"]) {
      expect(parseMoney(bad), bad).toBeNull();
    }
    expect(parseMoney(null)).toBeNull();
    expect(parseMoney(undefined)).toBeNull();
  });
});

describe("parseMoneyOrThrow and parseOptionalMoney", () => {
  it("throws a message a person can act on", () => {
    expect(() => parseMoneyOrThrow("abc")).toThrow(AppError);
    expect(() => parseMoneyOrThrow("abc", "your pledge")).toThrow("Enter your pledge as a number, like 12 or 12.50");
    expect(parseMoneyOrThrow("3,10")).toBe(310);
  });

  it("treats a blank optional field as nothing", () => {
    expect(parseOptionalMoney(null)).toBeNull();
    expect(parseOptionalMoney("  ")).toBeNull();
    expect(parseOptionalMoney("30")).toBe(3000);
    expect(() => parseOptionalMoney("thirty")).toThrow(AppError);
  });
});

describe("formatMoney", () => {
  it("shows cents only when there are some", () => {
    expect(formatMoney(40000)).toBe((400).toLocaleString());
    expect(formatMoney(7495)).toBe((74.95).toLocaleString(undefined, { minimumFractionDigits: 2 }));
    expect(formatMoney(7490)).toBe((74.9).toLocaleString(undefined, { minimumFractionDigits: 2 }));
    expect(formatMoney(-5000)).toBe((-50).toLocaleString());
    expect(formatMoney(0)).toBe("0");
  });
});

describe("moneyInputValue", () => {
  it("fills an input with something parseMoney reads back unchanged", () => {
    for (const cents of [0, 5, 50, 1200, 7495, 123456, -3000, -7495]) {
      expect(parseMoney(moneyInputValue(cents))).toBe(cents);
    }
    expect(moneyInputValue(7490)).toBe("74.90");
    expect(moneyInputValue(40000)).toBe("400");
    expect(moneyInputValue(null)).toBe("");
  });
});

describe("roundUpToWholeUnit", () => {
  it("rounds a per-person figure up to a whole unit", () => {
    expect(roundUpToWholeUnit(33333.33)).toBe(33400);
    expect(roundUpToWholeUnit(33400)).toBe(33400);
    expect(roundUpToWholeUnit(1)).toBe(100);
    expect(roundUpToWholeUnit(0)).toBe(0);
  });
});
