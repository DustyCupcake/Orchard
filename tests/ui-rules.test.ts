import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// The parts of docs/ui-guidelines.md that can be read off the source. Each
// rule lists the files it leaves out and why; adding a file to one of those
// lists is a decision, not a way past a failure.

const SRC = join(process.cwd(), "src");
const files = (readdirSync(SRC, { recursive: true }) as string[])
  .filter((f) => f.endsWith(".tsx"))
  .map((f) => ({
    path: relative(SRC, join(SRC, f)).replaceAll("\\", "/"),
    // Comments may name the old patterns.
    code: readFileSync(join(SRC, f), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "))
      .replace(/(^|\s)\/\/[^\n]*/g, "$1"),
  }));
// Behind the sign-in, where the guidelines apply.
const appFiles = files.filter((f) => f.path.startsWith("app/(app)/") || f.path.startsWith("components/"));

function offenders(list: typeof files, exempt: string[], find: (code: string) => number[]): string[] {
  return list
    .filter((f) => !exempt.some((e) => f.path === e || (e.endsWith("/") && f.path.startsWith(e))))
    .flatMap((f) => find(f.code).map((at) => `${f.path}:${f.code.slice(0, at).split("\n").length}`));
}
const matches = (re: RegExp) => (code: string) => [...code.matchAll(re)].map((m) => m.index);

// Drawn on a plan whose colours are stored with it, not themed.
const PLAN_DRAWING = "app/(app)/spatial-planning/PlotEditor.tsx";
// Shifts are being reworked separately.
const SHIFTS = ["app/(app)/shifts/", "components/shifts/"];

describe("UI rules (docs/ui-guidelines.md)", () => {
  it("§3: leaves <main> to the app shell and widths to Page", () => {
    expect(offenders(appFiles, ["components/nav/AppShell.tsx", "components/public-site/"], matches(/<main\b/g))).toEqual([]);
  });

  it("§2: has no ?compose= modes", () => {
    expect(offenders(appFiles, [], matches(/[?&]compose=/g))).toEqual([]);
  });

  it("§4: keeps forms out of <details>", () => {
    const inDetails = (code: string) => {
      const found: number[] = [];
      let depth = 0;
      for (const m of code.matchAll(/<details\b|<\/details>|<form\b/g)) {
        if (m[0] === "<details") depth++;
        else if (m[0] === "</details>") depth--;
        else if (depth > 0) found.push(m.index);
      }
      return found;
    };
    // A community setting's own card folds away, one Save each (§4, settings screens).
    expect(offenders(files, [...SHIFTS, "app/(app)/settings/ui.tsx"], inDetails)).toEqual([]);
  });

  it("§5: uses SelectField where a dropdown starts from a saved value", () => {
    const bare = (code: string) => matches(/<select\b(?:(?!<option|<\/select>)[\s\S])*?\bdefaultValue=/g)(code);
    expect(offenders(files, [...SHIFTS, "components/ui/SelectField.tsx"], bare)).toEqual([]);
  });

  it("§6: uses DataTable for tables of data", () => {
    const layouts = [
      "components/ui/DataTable.tsx",
      // Month grids.
      "app/(app)/calendar/page.tsx",
      "components/ClonePreview.tsx",
      // Forms laid out as a matrix.
      "app/(app)/profile/notifications/page.tsx",
      "components/content/ContentEditor.tsx",
    ];
    expect(offenders(appFiles, layouts, matches(/<table\b/g))).toEqual([]);
  });

  it("§9: asks with a dialog, not the browser's own", () => {
    expect(offenders(files, [], matches(/(?<![\w.])(?:window\.)?(?:confirm|prompt|alert)\(/g))).toEqual([]);
  });

  it("§10: picks a status's meaning, not its colour", () => {
    const coloured = matches(/_TONE\b[^=;]*=\s*\{[^}]*:\s*"(?:neutral|accent2?|warning|danger|success)"/g);
    expect(offenders(files, SHIFTS, coloured).filter((o) => !o.startsWith("components/ui/kit.tsx"))).toEqual([]);
  });

  it("colours come from the theme's variables", () => {
    expect(offenders(appFiles, [PLAN_DRAWING], matches(/#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b(?!;)/g))).toEqual([]);
  });

  it("inline styles are only for values worked out at run time", () => {
    // A property set to a plain string or number belongs in a class.
    const fixed = matches(/style=\{\{(?:(?!\}\})[\s\S])*?\w+:\s*(?:"[^"]*"|[\d.]+)\s*(?:,|\}\})/g);
    expect(offenders(appFiles, [PLAN_DRAWING, ...SHIFTS], fixed)).toEqual([]);
  });
});
