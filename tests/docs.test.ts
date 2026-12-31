import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The parts of the documentation that can go wrong without anyone noticing:
// links, paths cited from code, and the state of each plan. No database.

const ROOT = path.resolve(__dirname, "..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

// Only what git tracks, so a draft on one machine doesn't fail its suite and a
// link to that draft does fail everyone's. Null inside scripts/test.sh's
// container, which has no git: CI runs on the host and always checks.
function tracked(): string[] | null {
  try {
    return execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
      .split("\0")
      .filter(Boolean);
  } catch {
    return null;
  }
}

const files = tracked();
const known = new Set(files ?? []);
const exists = (p: string) => known.has(p) || [...known].some((f) => f.startsWith(`${p.replace(/\/$/, "")}/`));

/** Markdown without its code, where a link is an example. */
const prose = (text: string) => text.replace(/^(```|~~~)[\s\S]*?^\1/gm, "").replace(/`[^`\n]*`/g, "");

/** GitHub's anchor for a heading. */
const anchor = (heading: string) =>
  heading
    .replace(/<[^>]+>/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");

function anchors(file: string): Set<string> {
  const text = read(file);
  return new Set([
    ...[...text.matchAll(/^#+ (.*)$/gm)].map((m) => anchor(m[1])),
    ...[...text.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]),
  ]);
}

const STATES = ["Planned", "In progress", "Paused", "Built", "Superseded"];
const planState = (text: string) => text.match(/^# .+\n\n\*\*State:\*\* (.+)\n/)?.[1];

describe.skipIf(!files && !process.env.CI)("project documents", () => {
  it("has a git checkout to read", () => {
    expect(files).not.toBeNull();
  });

  it("links only to files and headings that are in the repository", () => {
    const broken: string[] = [];
    for (const file of files!.filter((f) => f.endsWith(".md") && existsSync(path.join(ROOT, f)))) {
      for (const [, link] of prose(read(file)).matchAll(/\]\(<?([^)\s>]+)>?\)/g)) {
        if (/^[a-z]+:/i.test(link)) continue;
        const [to, hash] = link.split("#");
        const target = to ? path.posix.normalize(path.posix.join(path.posix.dirname(file), to)) : file;
        if (!exists(target)) broken.push(`${file}: ${link}`);
        else if (hash && target.endsWith(".md") && !anchors(target).has(hash)) broken.push(`${file}: ${link} (no such heading)`);
      }
    }
    expect(broken).toEqual([]);
  });

  it("cites only documents that exist from the code", () => {
    const missing = files!
      .filter((f) => /^(src|tests|scripts|\.github)\//.test(f) && existsSync(path.join(ROOT, f)))
      .flatMap((f) => [...read(f).matchAll(/docs\/[\w./-]+\.md/g)].filter(([doc]) => !exists(doc)).map(([doc]) => `${f}: ${doc}`));
    expect(missing).toEqual([]);
  });

  it("gives every plan a state, and lists it the same way in the plans' README", () => {
    const listed = Object.fromEntries(
      [...read("docs/plans/README.md").matchAll(/^\| \[`([^`]+)`\]\(\1\) \| ([^|]+) \|/gm)].map((m) => [m[1], m[2].trim()]),
    );
    const plans = files!.filter((f) => /^docs\/plans\/[^/]+\.md$/.test(f) && !f.endsWith("README.md") && existsSync(path.join(ROOT, f)));
    const actual = Object.fromEntries(plans.map((f) => [path.basename(f), planState(read(f))]));
    for (const [plan, state] of Object.entries(actual)) {
      expect(STATES, `${plan} needs "**State:** …" under its title`).toContain(state);
    }
    expect(listed).toEqual(actual);
  });
});
