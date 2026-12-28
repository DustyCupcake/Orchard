import type { FieldSpec } from "./fields";
import { PLACEHOLDERS, RENAMED_PLACEHOLDERS, TERMS, type PlaceholderDef } from "./placeholders";
import { PROFILES, type Profile } from "./profiles";
import type { Block, ContentProblem, Inline, LinkTarget, ParseResult } from "./types";

// The parser for everything written in Orchard (docs/plans/community-voice-plan.md
// §3.1). Its whole job is one guarantee: what a person types becomes text or one
// of the shapes in ./types, and nothing else. There is no raw HTML to escape
// later because there is no path by which typed text becomes anything but a
// `text` node.
//
// It never throws on input. Whatever it can't accept becomes a problem, with the
// line it is on, and the editor shows those as the person types; a save is
// refused while there are any. The blocks are still returned alongside the
// problems, so a preview can show the rest while one line is wrong.

type Ctx = {
  spec: FieldSpec;
  profile: Profile;
  offered: ReadonlyMap<string, PlaceholderDef>;
  problems: ContentProblem[];
};

const ESCAPABLE = "\\{}*_[]()#->";

function capitalise(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function listWords(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function offeredList(ctx: Ctx): string {
  return listWords([...ctx.offered.keys()].map((k) => `{${k}}`));
}

function problem(ctx: Ctx, line: number, message: string) {
  ctx.problems.push({ line, message });
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

const PLACEHOLDER_TARGET = /^\{([a-z][a-z0-9_]*)\}$/;

/**
 * Whether a URL may be a link's target: an http(s) address with a host, a
 * mailto, or a path on this site. Used for what is typed and again, at render
 * time, for every value a link placeholder is given.
 */
export function isSafeHref(href: string): boolean {
  if (/[\s<>"'`\\]/.test(href) || href.length === 0) return false;
  if (href.startsWith("/")) return !href.startsWith("//");
  if (/^mailto:[^@]+@[^@]+$/i.test(href)) return true;
  if (!/^https?:\/\//i.test(href)) return false;
  try {
    const url = new URL(href);
    return (url.protocol === "https:" || url.protocol === "http:") && url.hostname.length > 0;
  } catch {
    return false;
  }
}

function parseTarget(ctx: Ctx, line: number, raw: string): LinkTarget | null {
  const src = raw.trim();
  const ph = PLACEHOLDER_TARGET.exec(src);
  if (ph) {
    const key = ph[1];
    const def = ctx.offered.get(key);
    if (!def) {
      placeholderProblem(ctx, line, key);
      return null;
    }
    if (def.type !== "link") {
      problem(ctx, line, `{${key}} isn't a link, so a link can't go to it`);
      return null;
    }
    return { kind: "placeholder", key };
  }
  if (isSafeHref(src)) return { kind: "url", href: src };
  if (/^\s*(javascript|data|vbscript|file):/i.test(src)) {
    problem(ctx, line, `A link can't go to "${src.split(":")[0]}:" addresses`);
    return null;
  }
  problem(
    ctx,
    line,
    `"${src}" isn't a link that can be used: write an address starting https://, a mailto: address, a page on this site starting with /, or a link placeholder`,
  );
  return null;
}

// `[label](target)`, starting at s[i] === "[". The label ends at the first
// unescaped "]", which must be followed straight away by "(".
function matchLink(s: string, i: number): { label: string; target: string; end: number } | null {
  let j = i + 1;
  while (j < s.length) {
    if (s[j] === "\\") {
      j += 2;
      continue;
    }
    if (s[j] === "]") break;
    if (s[j] === "[") return null;
    j++;
  }
  if (j >= s.length || s[j + 1] !== "(") return null;
  const close = s.indexOf(")", j + 2);
  if (close < 0) return null;
  return { label: s.slice(i + 1, j), target: s.slice(j + 2, close), end: close + 1 };
}

// ---------------------------------------------------------------------------
// Placeholders
// ---------------------------------------------------------------------------

function placeholderProblem(ctx: Ctx, line: number, key: string) {
  const renamed = RENAMED_PLACEHOLDERS.get(key);
  if (renamed && ctx.offered.has(renamed)) {
    problem(ctx, line, `{${key}} is called {${renamed}} now`);
  } else if (PLACEHOLDERS.has(key)) {
    problem(ctx, line, `{${key}} can't be used in ${ctx.spec.label}`);
  } else if (ctx.offered.size > 0) {
    problem(ctx, line, `There is no {${key}}. ${capitalise(ctx.spec.label)} can use ${offeredList(ctx)}`);
  } else {
    problem(ctx, line, `There is no {${key}}. Write \\{ for a brace`);
  }
}

const BRACE = /^\{([^{}\s]{1,40})\}/;

// ---------------------------------------------------------------------------
// Inline text: emphasis, links, placeholders
// ---------------------------------------------------------------------------

const isWordChar = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);

// An opening `**` or `_` must not follow a letter or digit (so snake_case and
// a_b@example.org stay text) and must be followed by something that isn't space.
function canOpen(s: string, i: number, width: number) {
  return !isWordChar(s[i - 1]) && !isSpace(s[i + width]);
}

function findClose(s: string, from: number, delim: string): number {
  let j = from;
  while (j < s.length) {
    if (s[j] === "\\") {
      j += 2;
      continue;
    }
    if (s.startsWith(delim, j) && j > from && !isSpace(s[j - 1]) && !isWordChar(s[j + delim.length])) return j;
    // A link's label is its own: emphasis doesn't close inside one.
    if (s[j] === "[") {
      const link = matchLink(s, j);
      if (link) {
        j = link.end;
        continue;
      }
    }
    j++;
  }
  return -1;
}

function parseInline(ctx: Ctx, line: number, s: string, inLink = false): Inline[] {
  const out: Inline[] = [];
  let buf = "";
  const flush = () => {
    if (buf) out.push({ kind: "text", text: buf });
    buf = "";
  };

  let i = 0;
  while (i < s.length) {
    const c = s[i];

    if (c === "\\" && i + 1 < s.length && ESCAPABLE.includes(s[i + 1])) {
      buf += s[i + 1];
      i += 2;
      continue;
    }

    if (c === "{") {
      const m = BRACE.exec(s.slice(i));
      if (!m) {
        problem(ctx, line, `A { starts a placeholder such as {name}. Write \\{ for a brace`);
        buf += c;
        i++;
        continue;
      }
      const key = m[1];
      if (key.startsWith("term.")) {
        const term = key.slice(5);
        if (TERMS.has(term)) {
          flush();
          out.push({ kind: "term", key: term });
        } else {
          problem(ctx, line, `There is no {${key}}. The community's words are ${listWords([...TERMS.keys()].map((t) => `{term.${t}}`))}`);
          buf += m[0];
        }
      } else if (ctx.offered.has(key)) {
        flush();
        out.push({ kind: "placeholder", key });
      } else {
        placeholderProblem(ctx, line, key);
        buf += m[0];
      }
      i += m[0].length;
      continue;
    }

    if (c === "[") {
      const link = matchLink(s, i);
      if (link) {
        const label = link.label.trim();
        if (/^button:/i.test(label)) {
          problem(ctx, line, "A button goes on a line of its own");
        } else if (!ctx.profile.links) {
          problem(ctx, line, `Links can't be used in ${ctx.spec.label}`);
        } else if (inLink) {
          problem(ctx, line, "A link can't have another link inside it");
        } else if (!label) {
          problem(ctx, line, "A link needs some words to click on, between the [ and the ]");
        }
        const target = parseTarget(ctx, line, link.target);
        if (target && label && !inLink && ctx.profile.links && !/^button:/i.test(label)) {
          flush();
          out.push({ kind: "link", target, children: parseInline(ctx, line, label, true) });
        } else {
          buf += s.slice(i, link.end);
        }
        i = link.end;
        continue;
      }
    }

    if (s.startsWith("**", i) && canOpen(s, i, 2)) {
      const close = findClose(s, i + 2, "**");
      if (close > 0) {
        flush();
        out.push({ kind: "strong", children: parseInline(ctx, line, s.slice(i + 2, close), inLink) });
        i = close + 2;
        continue;
      }
    }

    if (c === "_" && canOpen(s, i, 1)) {
      const close = findClose(s, i + 1, "_");
      if (close > 0) {
        flush();
        out.push({ kind: "em", children: parseInline(ctx, line, s.slice(i + 1, close), inLink) });
        i = close + 1;
        continue;
      }
    }

    buf += c;
    i++;
  }
  flush();
  return out;
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

const SECTION_OPEN = /^\{#section\s+([a-z][a-z0-9_]*)\}$/;
const SECTION_CLOSE = "{/section}";
const HEADING = /^(#{1,6})\s+(.*)$/;
const BUTTON = /^\[\s*button:\s*([^\]]*)\]\(([^)]*)\)$/i;
const BULLET = /^[-*]\s+(.*)$/;
const NUMBERED = /^\d{1,3}[.)]\s+(.*)$/;
const NOTE = /^>\s?(.*)$/;

type Open =
  | { kind: "paragraph"; lines: Inline[][] }
  | { kind: "note"; lines: Inline[][] }
  | { kind: "list"; ordered: boolean; items: Inline[][] }
  | null;

type Frame = { name: string | null; line: number; blocks: Block[] };

function usedPlaceholders(blocks: Block[], into = new Set<string>()): Set<string> {
  const walk = (nodes: Inline[]) => {
    for (const n of nodes) {
      if (n.kind === "placeholder") into.add(n.key);
      else if (n.kind === "link") {
        if (n.target.kind === "placeholder") into.add(n.target.key);
        walk(n.children);
      } else if (n.kind === "strong" || n.kind === "em") walk(n.children);
    }
  };
  for (const b of blocks) {
    if (b.kind === "paragraph" || b.kind === "note") b.lines.forEach(walk);
    else if (b.kind === "heading") walk(b.children);
    else if (b.kind === "list") b.items.forEach(walk);
    else if (b.kind === "button") {
      walk(b.label);
      if (b.target.kind === "placeholder") into.add(b.target.key);
    } else if (b.kind === "section") usedPlaceholders(b.blocks, into);
  }
  return into;
}

function offeredFor(spec: FieldSpec): Map<string, PlaceholderDef> {
  const map = new Map<string, PlaceholderDef>();
  for (const p of spec.placeholders) {
    const def = PLACEHOLDERS.get(p.key);
    if (def) map.set(p.key, def);
  }
  return map;
}

/** Parse what was typed into a field. Never throws; see the problems. */
export function parseContent(source: string, spec: FieldSpec): ParseResult {
  const ctx: Ctx = { spec, profile: PROFILES[spec.profile], offered: offeredFor(spec), problems: [] };
  // Every kind of line break is one, so a Unicode line separator typed into a
  // subject is "one line too many", not a break that slips through.
  const lines = source.replace(/\r\n?|[\u2028\u2029\u0085]/g, "\n").split("\n");

  if (ctx.profile.singleLine) {
    const nonEmpty = lines.map((l, i) => ({ text: l.trim(), line: i + 1 })).filter((l) => l.text);
    if (nonEmpty.length > 1) problem(ctx, nonEmpty[1].line, `${capitalise(spec.label)} is one line`);
    const first = nonEmpty[0];
    const blocks: Block[] = first ? [{ kind: "paragraph", lines: [parseInline(ctx, first.line, first.text)] }] : [];
    checkRequired(ctx, blocks);
    return { blocks, problems: ctx.problems };
  }

  const stack: Frame[] = [{ name: null, line: 0, blocks: [] }];
  const top = () => stack[stack.length - 1];
  let open: Open = null;
  const flush = () => {
    if (open) top().blocks.push(open);
    open = null;
  };
  const addParagraphLine = (line: number, text: string) => {
    if (open?.kind !== "paragraph") {
      flush();
      open = { kind: "paragraph", lines: [] };
    }
    open.lines.push(parseInline(ctx, line, text));
  };

  lines.forEach((raw, index) => {
    const line = index + 1;
    const t = raw.trim();
    if (!t) {
      flush();
      return;
    }

    const sectionOpen = SECTION_OPEN.exec(t);
    if (sectionOpen) {
      flush();
      const name = sectionOpen[1];
      if (!ctx.profile.sections || !(spec.sections ?? []).some((s) => s.name === name)) {
        problem(
          ctx,
          line,
          (spec.sections ?? []).length > 0
            ? `There is no section called "${name}" here. ${capitalise(spec.label)} has ${listWords((spec.sections ?? []).map((s) => `"${s.name}"`))}`
            : `${capitalise(spec.label)} has no optional sections`,
        );
      } else if (stack.length > 1) {
        problem(ctx, line, "A section can't start inside another section");
      }
      stack.push({ name, line, blocks: [] });
      return;
    }
    if (t === SECTION_CLOSE) {
      flush();
      if (stack.length > 1) {
        const frame = stack.pop()!;
        top().blocks.push({ kind: "section", name: frame.name!, blocks: frame.blocks });
      } else {
        problem(ctx, line, "{/section} ends a section, and none was started");
      }
      return;
    }

    const heading = HEADING.exec(t);
    if (heading) {
      const level = heading[1].length;
      if ((ctx.profile.headings as readonly number[]).includes(level)) {
        flush();
        top().blocks.push({ kind: "heading", level: level as 2 | 3, children: parseInline(ctx, line, heading[2]) });
        return;
      }
      if (ctx.profile.headings.length === 0) problem(ctx, line, `Headings can't be used in ${spec.label}`);
      else if (level === 1) problem(ctx, line, "The title is the only top-level heading: write ## for a heading");
      else problem(ctx, line, `Use ${ctx.profile.headings.map((h) => "#".repeat(h)).join(" or ")} for a heading here`);
      addParagraphLine(line, t);
      return;
    }

    const button = BUTTON.exec(t);
    if (button) {
      flush();
      const label = button[1].trim();
      if (!ctx.profile.buttons) problem(ctx, line, `Buttons can't be used in ${spec.label}`);
      if (!label) problem(ctx, line, "A button needs a label: [button: See your page](…)");
      const target = parseTarget(ctx, line, button[2]);
      if (target && label && ctx.profile.buttons) {
        top().blocks.push({ kind: "button", label: parseInline(ctx, line, label, true), target });
      }
      return;
    }

    const bullet = BULLET.exec(t);
    const numbered = bullet ? null : NUMBERED.exec(t);
    if ((bullet || numbered) && ctx.profile.lists) {
      const ordered = Boolean(numbered);
      if (open?.kind !== "list" || open.ordered !== ordered) {
        flush();
        open = { kind: "list", ordered, items: [] };
      }
      open.items.push(parseInline(ctx, line, (bullet ?? numbered)![1]));
      return;
    }

    const note = NOTE.exec(t);
    if (note) {
      if (!ctx.profile.note) {
        problem(ctx, line, `Quiet notes (a line starting "> ") can't be used in ${spec.label}`);
        addParagraphLine(line, t);
        return;
      }
      if (open?.kind !== "note") {
        flush();
        open = { kind: "note", lines: [] };
      }
      open.lines.push(parseInline(ctx, line, note[1]));
      return;
    }

    addParagraphLine(line, t);
  });
  flush();

  while (stack.length > 1) {
    const frame = stack.pop()!;
    problem(ctx, frame.line, `The section "${frame.name}" is never ended: finish it with {/section}`);
    top().blocks.push({ kind: "section", name: frame.name!, blocks: frame.blocks });
  }

  const blocks = stack[0].blocks;
  checkRequired(ctx, blocks);
  return { blocks, problems: ctx.problems };
}

// A required placeholder must be where it is always sent: inside an optional
// section it would vanish whenever that section is off.
function checkRequired(ctx: Ctx, blocks: Block[]) {
  const used = usedPlaceholders(blocks.filter((b) => b.kind !== "section"));
  for (const r of ctx.spec.required ?? []) {
    if (!used.has(r.key)) problem(ctx, 0, `${capitalise(ctx.spec.label)} needs {${r.key}} in it, ${r.why}`);
  }
  // An optional section carries something only some people need, so it can be
  // reworded but not lost, emptied, or left without what it is there to say.
  for (const s of ctx.spec.sections ?? []) {
    const mine = blocks.flatMap((b) => (b.kind === "section" && b.name === s.name ? b.blocks : []));
    if (mine.length === 0) {
      problem(ctx, 0, `${capitalise(ctx.spec.label)} needs the section "${s.name}", sent ${s.when}: put its text between {#section ${s.name}} and {/section}`);
    } else if (s.needs && !usedPlaceholders(mine).has(s.needs)) {
      problem(ctx, 0, `The section "${s.name}" needs {${s.needs}} in it`);
    }
    const elsewhere = usedPlaceholders(blocks.filter((b) => b.kind !== "section" || b.name !== s.name));
    for (const key of s.only ?? []) {
      if (elsewhere.has(key)) problem(ctx, 0, `{${key}} can only be used inside the section "${s.name}": it is empty when that isn't sent`);
    }
  }
}

export { usedPlaceholders };
