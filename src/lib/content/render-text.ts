import { isSafeHref } from "./parse";
import { PLACEHOLDERS } from "./placeholders";
import type { Block, Inline, LinkTarget } from "./types";

// The plain-text face (docs/plans/community-voice-plan.md §3.2): what an email's
// text part says, and what every email says until HTML mail (E2). A button is
// "Label: url"; a link is "label (url)", or just the url when that is its label.

export type RenderValues = {
  // A value for every placeholder the text uses. A missing one is a bug in the
  // caller, not something to paper over, so it throws.
  values: Readonly<Record<string, string>>;
  // The community's own words (§3.5).
  terms: Readonly<Record<string, string>>;
  // Optional sections switched on for this send.
  sections?: ReadonlySet<string>;
  // A subject or other one-line field: no value can add a line break to it.
  singleLine?: boolean;
  // Where a path on this site lives, for a face read outside the site (an
  // email): "/apply" becomes "https://…/apply". Left out, paths stay paths.
  baseUrl?: string;
  // Words only, for a page title or a description in a search result: no
  // emphasis marks, and a link is its label without its address.
  bare?: boolean;
};

function valueOf(key: string, opts: RenderValues): string {
  const value = opts.values[key];
  if (value === undefined) throw new Error(`No value given for {${key}}`);
  return opts.singleLine ? value.replace(/[\r\n\u2028\u2029\u0085]+/g, " ") : value;
}

/** The address a link goes to, or null when a placeholder's value isn't one that may be linked. */
export function hrefOf(target: LinkTarget, opts: RenderValues): string | null {
  const href = target.kind === "url" ? target.href : valueOf(target.key, opts);
  if (!isSafeHref(href)) return null;
  return href.startsWith("/") && opts.baseUrl ? `${opts.baseUrl.replace(/\/+$/, "")}${href}` : href;
}

function inline(nodes: Inline[], opts: RenderValues): string {
  return nodes
    .map((n) => {
      switch (n.kind) {
        case "text":
          return n.text;
        case "strong":
          return opts.bare ? inline(n.children, opts) : `*${inline(n.children, opts)}*`;
        case "em":
          return opts.bare ? inline(n.children, opts) : `_${inline(n.children, opts)}_`;
        case "placeholder": {
          // A link placeholder on its own is the link: a path on this site
          // becomes its full address, as a link's target does.
          const value = valueOf(n.key, opts);
          return opts.baseUrl && value.startsWith("/") && PLACEHOLDERS.get(n.key)?.type === "link"
            ? `${opts.baseUrl.replace(/\/+$/, "")}${value}`
            : value;
        }
        case "term":
          return opts.terms[n.key] ?? n.key;
        case "link": {
          const label = inline(n.children, opts);
          const href = opts.bare ? null : hrefOf(n.target, opts);
          if (!href) return label;
          return label === href ? href : `${label} (${href})`;
        }
      }
    })
    .join("");
}

function blockText(b: Block, opts: RenderValues): string {
  switch (b.kind) {
    case "paragraph":
    case "note":
      return b.lines.map((l) => inline(l, opts)).join("\n");
    case "heading":
      return inline(b.children, opts);
    case "list":
      return b.items.map((item, i) => `${b.ordered ? `${i + 1}.` : "-"} ${inline(item, opts)}`).join("\n");
    case "button": {
      const label = inline(b.label, opts);
      const href = hrefOf(b.target, opts);
      return href ? `${label}: ${href}` : label;
    }
    case "section":
      return opts.sections?.has(b.name) ? renderBlocksText(b.blocks, opts) : "";
  }
}

export function renderBlocksText(blocks: Block[], opts: RenderValues): string {
  return blocks
    .map((b) => blockText(b, opts))
    .filter((t) => t !== "")
    .join("\n\n");
}
