import type { ReactNode } from "react";

// One block of a page under the h1: an h2, an optional line of context, an
// optional action on the right, then the content. Sections are 32px apart and
// the first one sits directly under the header, so a page never chooses
// between mt-6 and mt-8 again (docs/ui-guidelines.md §6).
export default function Section({
  title,
  description,
  action,
  id,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  /** A secondary or ghost button, or a link. Never a filled primary: that is the page header's. */
  action?: ReactNode;
  id?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="mt-8 first:mt-0">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">{title}</h2>
          {description && (
            <p className="mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">{description}</p>
          )}
        </div>
        {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
      </div>
      {children}
    </section>
  );
}
