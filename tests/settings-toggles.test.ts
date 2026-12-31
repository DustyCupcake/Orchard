import { expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// A settings ToggleField sends a hidden "off" ahead of its checkbox, so
// `formData.get(name) === "on"` is false whether or not the box is ticked.
// The actions have to read one with checkboxOf (./form-values).
const DIR = path.join(__dirname, "..", "src", "app", "(app)", "settings");
const read = (f: string) => readFileSync(path.join(DIR, f), "utf8");

it("reads every settings toggle with checkboxOf, never with formData.get", () => {
  const source = (readdirSync(DIR, { recursive: true }) as string[])
    .filter((f) => f.endsWith(".tsx"))
    .map(read)
    .join("\n");
  const names = new Set([...source.matchAll(/<ToggleField[^>]*?\bname="(\w+)"/g)].map((m) => m[1]));
  expect(names.size).toBeGreaterThan(5);
  const actions = read("actions.ts");
  expect([...names].filter((n) => actions.includes(`formData.get("${n}") === "on"`))).toEqual([]);
});
