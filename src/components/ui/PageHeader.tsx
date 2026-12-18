import Link from "next/link";
import type { ReactNode } from "react";

// The shared top-of-page frame, in the order docs/ui-guidelines.md §3 sets:
// a way back (top left, above the title), the title and one line of context,
// the actions on the right (at most one primary, one secondary, then a ⋯
// menu), and an optional tab strip underneath.
//
// The way back has its own slot so that it never ends up in `actions`. With
// no slot for it, the budget pages put "Back to budget" there as a ghost
// button, top right, which no other page did.

export type Crumb = { href: string; label: string };

export function BackLink({ href, label }: Crumb) {
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-1 text-[length:var(--text-meta)] font-medium text-[var(--accent-1)] hover:underline"
    >
      <span aria-hidden="true">←</span> {label}
    </Link>
  );
}

function Breadcrumbs({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
        {items.map((c, i) => (
          <li key={c.href} className="flex items-center gap-1">
            {i > 0 && <span aria-hidden="true">›</span>}
            <Link href={c.href} className="font-medium text-[var(--accent-1)] hover:underline">
              {c.label}
            </Link>
          </li>
        ))}
      </ol>
    </nav>
  );
}

export default function PageHeader({
  title,
  description,
  actions,
  tabs,
  back,
  breadcrumbs,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  tabs?: ReactNode;
  /** The parent page. Every page that is not a top-level nav destination has one. */
  back?: Crumb;
  /** Instead of `back`, for a page three levels deep whose middle level is a real place. Parents only, not this page. */
  breadcrumbs?: Crumb[];
}) {
  return (
    <div className="mb-6">
      {breadcrumbs && breadcrumbs.length > 0 ? (
        <div className="mb-3">
          <Breadcrumbs items={breadcrumbs} />
        </div>
      ) : back ? (
        <div className="mb-3">
          <BackLink {...back} />
        </div>
      ) : null}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-[length:var(--text-display)] font-semibold leading-tight text-[var(--text)]">{title}</h1>
          {description && <div className="mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">{description}</div>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {tabs && <div className="mt-5">{tabs}</div>}
    </div>
  );
}
