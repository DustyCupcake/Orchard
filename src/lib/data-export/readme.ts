import { escapeHtml } from "../content/render-html";
import type { ExportedArea, ExportedRow } from "./collect";
import { LEFT_OUT_NOTES } from "./sources";

// README.html: the same data as the JSON files, for a person rather than a
// program. One file with nothing to load, so it opens anywhere, offline.

const inWords = (key: string) => {
  const words = key.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

function valueHtml(value: unknown): string {
  if (value instanceof Date) return escapeHtml(`${value.toISOString().slice(0, 16).replace("T", " ")} UTC`);
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (Array.isArray(value)) {
    return value.length === 0 ? "none" : `<ul>${value.map((v) => `<li>${valueHtml(v)}</li>`).join("")}</ul>`;
  }
  if (value !== null && typeof value === "object") return rowHtml(value as ExportedRow);
  if (typeof value === "string") return escapeHtml(/^[a-z]+(_[a-z]+)+$/.test(value) ? value.replaceAll("_", " ") : value);
  return escapeHtml(String(value ?? "none"));
}

function rowHtml(row: ExportedRow): string {
  const said = Object.entries(row).filter(([, v]) => v !== null && v !== undefined && v !== "");
  return `<dl>${said.map(([k, v]) => `<div><dt>${escapeHtml(inWords(k))}</dt><dd>${valueHtml(v)}</dd></div>`).join("")}</dl>`;
}

const STYLE = `
body{font:16px/1.5 system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#1d1d1b;background:#fff}
h1{line-height:1.2}h2{margin-top:3rem;border-bottom:1px solid #ccc}h3{margin-top:2rem}
article{border:1px solid #ddd;border-radius:6px;padding:.25rem .75rem;margin:.5rem 0}
dl{margin:.25rem 0}dl>div{display:flex;flex-wrap:wrap;gap:0 .75rem}dt{color:#666;min-width:10rem}dd{margin:0;flex:1 1 16rem;white-space:pre-wrap;overflow-wrap:anywhere}
ul{margin:0;padding-left:1.25rem}`;

export function renderReadme(input: {
  memberName: string;
  communityName: string;
  at: Date;
  areas: readonly ExportedArea[];
  /** What an administrator's copy doesn't have, when this is one. */
  missingFromAdminCopy: readonly string[] | null;
}): string {
  const { areas, missingFromAdminCopy } = input;
  const title = `${input.memberName}'s data in ${input.communityName}`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body>
<h1>${escapeHtml(title)}</h1>
<p>Made on ${valueHtml(input.at)}. Keep this file somewhere private: whoever has it can read everything in it.</p>
${
  missingFromAdminCopy
    ? `<p><strong>An administrator made this copy, and it isn't complete.</strong> It only has what the app shows every member. For the rest, the person signs in and downloads it from their profile, under Privacy and consent. If they can't sign in, the community has to help them back in first.</p>
<details><summary>What this copy leaves out, whether or not there was anything there</summary><ul>${missingFromAdminCopy.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul></details>`
    : ""
}
<p>Everything on this page is also in the .json files beside it, which a program can read. Other members' names are there where they were part of what you did.</p>
<h2>What isn't here</h2>
<ul>${LEFT_OUT_NOTES.map((n) => `<li>${escapeHtml(n)}</li>`).join("")}</ul>
<h2>What is here</h2>
<ul>${areas.map((a) => `<li><a href="#${a.key}">${escapeHtml(a.title)}</a> (${a.key}.json)</li>`).join("")}</ul>
${areas
  .map(
    (a) =>
      `<h2 id="${a.key}">${escapeHtml(a.title)}</h2>${a.parts
        .map((p) => `<h3>${escapeHtml(p.title)} (${p.rows.length})</h3>${p.rows.map((r) => `<article>${rowHtml(r)}</article>`).join("")}`)
        .join("")}`,
  )
  .join("\n")}
</body></html>
`;
}
