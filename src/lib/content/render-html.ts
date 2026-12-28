import { PLACEHOLDERS } from "./placeholders";
import { hrefOf, type RenderValues } from "./render-text";
import type { Block, Inline } from "./types";

// The email face of written content (docs/plans/community-voice-plan.md §3.2):
// HTML with every style inline and buttons built so that Outlook draws them too.
// The only strings that reach the output unescaped are the tags in this file;
// everything a person wrote and every value goes through escapeHtml. Links are
// resolved by the same hrefOf the text face uses, so both parts of an email
// carry the same ones.
//
// Pure, so a preview in the browser is rendered by the code that sends.

export type HtmlStyle = {
  // A button's fill, and the text colour that reads on it.
  primary: string;
  primaryText: string;
  // Links, already dark enough to read on white.
  link: string;
  fontStack: string;
  buttonRadius: string;
};

export const EMAIL_TEXT = "#1f1f1d";
export const EMAIL_MUTED = "#62625c";

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/** Text as HTML, keeping the line breaks a value was written with. */
export function textToHtml(s: string): string {
  return escapeHtml(s).replace(/\r\n|[\r\n\u2028\u2029\u0085]/g, "<br>");
}

type Opts = RenderValues & { style: HtmlStyle };

function anchor(href: string, label: string, opts: Opts): string {
  return `<a href="${escapeHtml(href)}" style="color:${escapeHtml(opts.style.link)};text-decoration:underline;word-break:break-word;">${label}</a>`;
}

function inline(nodes: Inline[], opts: Opts): string {
  return nodes
    .map((n) => {
      switch (n.kind) {
        case "text":
          return textToHtml(n.text);
        case "strong":
          return `<strong>${inline(n.children, opts)}</strong>`;
        case "em":
          return `<em>${inline(n.children, opts)}</em>`;
        case "term":
          return textToHtml(opts.terms[n.key] ?? n.key);
        case "placeholder": {
          const value = opts.values[n.key];
          if (value === undefined) throw new Error(`No value given for {${n.key}}`);
          // Only a link placeholder becomes a link: a name that looks like an address stays words.
          const href = PLACEHOLDERS.get(n.key)?.type === "link" ? hrefOf({ kind: "placeholder", key: n.key }, opts) : null;
          return href ? anchor(href, escapeHtml(href), opts) : textToHtml(value);
        }
        case "link": {
          const href = hrefOf(n.target, opts);
          const label = inline(n.children, opts);
          return href ? anchor(href, label, opts) : label;
        }
      }
    })
    .join("");
}

const P = "margin:0 0 16px;";

function blockHtml(b: Block, opts: Opts): string {
  const lines = (ls: Inline[][]) => ls.map((l) => inline(l, opts)).join("<br>");
  switch (b.kind) {
    case "paragraph":
      return `<p style="${P}">${lines(b.lines)}</p>`;
    case "note":
      return `<p style="${P}font-size:14px;line-height:21px;color:${EMAIL_MUTED};">${lines(b.lines)}</p>`;
    case "heading":
      return b.level === 2
        ? `<h2 style="margin:24px 0 12px;font-size:20px;line-height:26px;">${inline(b.children, opts)}</h2>`
        : `<h3 style="margin:20px 0 8px;font-size:17px;line-height:24px;">${inline(b.children, opts)}</h3>`;
    case "list": {
      const tag = b.ordered ? "ol" : "ul";
      const items = b.items.map((i) => `<li style="margin:0 0 6px;">${inline(i, opts)}</li>`).join("");
      return `<${tag} style="margin:0 0 16px;padding:0 0 0 24px;">${items}</${tag}>`;
    }
    case "button": {
      const href = hrefOf(b.target, opts);
      const label = inline(b.label, opts);
      if (!href) return `<p style="${P}">${label}</p>`;
      const fill = escapeHtml(opts.style.primary);
      // Its size is border, not padding: Outlook ignores padding on a link.
      return (
        `<p style="margin:4px 0 20px;"><a href="${escapeHtml(href)}" style="display:inline-block;background-color:${fill};` +
        `border-style:solid;border-color:${fill};border-width:10px 20px;border-radius:${escapeHtml(opts.style.buttonRadius)};` +
        `color:${escapeHtml(opts.style.primaryText)};font-weight:bold;text-decoration:none;">${label}</a></p>`
      );
    }
    case "section":
      return opts.sections?.has(b.name) ? renderBlocksHtml(b.blocks, opts) : "";
  }
}

export function renderBlocksHtml(blocks: Block[], opts: Opts): string {
  return blocks.map((b) => blockHtml(b, opts)).join("");
}
