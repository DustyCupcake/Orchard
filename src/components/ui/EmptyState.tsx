import type { ReactNode } from "react";

// What a list, section or page shows when there is nothing in it yet
// (docs/ui-guidelines.md §7): a dashed box, an optional icon, one line saying
// what will be here, and the action that fills it if the viewer can take it
// (a ghost button). Promoted from the Kitchen's own copy, which was the one
// shared empty state in the app.
export default function EmptyState({
  icon,
  children,
  action,
}: {
  /** A Phosphor icon at 24px, Regular weight. */
  icon?: ReactNode;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-[var(--radius-md)] border border-dashed border-[var(--border)] px-6 py-10 text-center">
      {icon && (
        <div aria-hidden="true" className="text-[var(--text-muted)]">
          {icon}
        </div>
      )}
      <p className="max-w-[460px] text-[length:var(--text-body)] text-[var(--text-muted)]">{children}</p>
      {action}
    </div>
  );
}
