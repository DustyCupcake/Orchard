import type { ReactNode } from "react";
import { BUTTON_PRIMARY } from "@/components/ui/kit";
import { PLACEHOLDERS } from "@/lib/content/placeholders";
import { hrefOf, type RenderValues } from "@/lib/content/render-text";
import type { Block, Inline } from "@/lib/content/types";

// The web face of written content (docs/plans/community-voice-plan.md §3.2).
// React elements only: every string reaches the page as a text child, which
// React escapes, and there is no dangerouslySetInnerHTML anywhere in this path.
// No hooks, so it renders in Server and Client Components alike.

const LINK = "text-[var(--accent-1)] underline underline-offset-2";

function linkProps(href: string) {
  // A site path stays in the tab; anything else opens in a new one and is told
  // nothing about where it came from.
  return href.startsWith("/") ? { href } : { href, target: "_blank", rel: "noopener noreferrer" };
}

function renderInline(nodes: Inline[], opts: RenderValues, keyBase: string): ReactNode[] {
  return nodes.map((n, i) => {
    const key = `${keyBase}.${i}`;
    switch (n.kind) {
      case "text":
        return n.text;
      case "strong":
        return <strong key={key}>{renderInline(n.children, opts, key)}</strong>;
      case "em":
        return <em key={key}>{renderInline(n.children, opts, key)}</em>;
      case "term":
        return opts.terms[n.key] ?? n.key;
      case "placeholder": {
        const value = opts.values[n.key];
        if (value === undefined) throw new Error(`No value given for {${n.key}}`);
        // A link placeholder on its own in the text is shown as that link. Only a
        // link placeholder: a name that happens to look like an address stays words.
        const href = PLACEHOLDERS.get(n.key)?.type === "link" ? hrefOf({ kind: "placeholder", key: n.key }, opts) : null;
        return href && href === value ? (
          <a key={key} className={LINK} {...linkProps(href)}>
            {value}
          </a>
        ) : (
          value
        );
      }
      case "link": {
        const href = hrefOf(n.target, opts);
        const label = renderInline(n.children, opts, key);
        return href ? (
          <a key={key} className={LINK} {...linkProps(href)}>
            {label}
          </a>
        ) : (
          <span key={key}>{label}</span>
        );
      }
    }
  });
}

function renderLines(lines: Inline[][], opts: RenderValues, key: string): ReactNode[] {
  return lines.flatMap((l, i) => [
    ...(i > 0 ? [<br key={`${key}.br${i}`} />] : []),
    ...renderInline(l, opts, `${key}.${i}`),
  ]);
}

function renderBlock(b: Block, opts: RenderValues, key: string): ReactNode {
  switch (b.kind) {
    case "paragraph":
      return <p key={key}>{renderLines(b.lines, opts, key)}</p>;
    case "note":
      return (
        <p key={key} className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
          {renderLines(b.lines, opts, key)}
        </p>
      );
    case "heading":
      return b.level === 2 ? (
        <h2 key={key} className="text-[length:var(--text-title)] font-semibold">
          {renderInline(b.children, opts, key)}
        </h2>
      ) : (
        <h3 key={key} className="text-[length:var(--text-heading)] font-semibold">
          {renderInline(b.children, opts, key)}
        </h3>
      );
    case "list": {
      const items = b.items.map((item, i) => <li key={`${key}.${i}`}>{renderInline(item, opts, `${key}.${i}`)}</li>);
      return b.ordered ? (
        <ol key={key} className="list-decimal pl-6">
          {items}
        </ol>
      ) : (
        <ul key={key} className="list-disc pl-6">
          {items}
        </ul>
      );
    }
    case "button": {
      const href = hrefOf(b.target, opts);
      const label = renderInline(b.label, opts, key);
      return (
        <p key={key}>
          {href ? (
            <a className={`${BUTTON_PRIMARY} inline-flex no-underline`} {...linkProps(href)}>
              {label}
            </a>
          ) : (
            label
          )}
        </p>
      );
    }
    case "section":
      return opts.sections?.has(b.name) ? (
        <div key={key} className="flex flex-col gap-3">
          {b.blocks.map((inner, i) => renderBlock(inner, opts, `${key}.${i}`))}
        </div>
      ) : null;
  }
}

/** Written content as the web shows it. */
export function ContentView({ blocks, ...opts }: { blocks: Block[] } & RenderValues) {
  if (opts.singleLine) {
    const first = blocks[0];
    return <span>{first?.kind === "paragraph" ? renderLines(first.lines, opts, "l") : null}</span>;
  }
  return (
    <div className="flex flex-col gap-3 text-[length:var(--text-body)] text-[var(--text)]">
      {blocks.map((b, i) => renderBlock(b, opts, `b${i}`))}
    </div>
  );
}
