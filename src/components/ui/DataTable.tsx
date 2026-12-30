import type { ReactNode, TdHTMLAttributes, ThHTMLAttributes } from "react";

/**
 * The one table for data compared across columns (docs/ui-guidelines.md §6):
 * it scrolls inside its own box on a narrow screen, with a muted uppercase
 * header, a rule under each row, and numbers right-aligned in tabular figures.
 * Rows are ordinary `<tr>`s of `Th` and `Td`, so a page keeps its own totals
 * and grouped rows. Not for calendar grids or a form laid out as a matrix.
 */
export default function DataTable({
  label,
  boxed = false,
  minWidth = "",
  children,
}: {
  /** What the table lists, for screen readers. */
  label: string;
  /** Draw a border round it, for a table that is the whole of its section. */
  boxed?: boolean;
  /** A `min-w-[…]` class for a table that would be squashed rather than scroll. */
  minWidth?: string;
  children: ReactNode;
}) {
  return (
    <div className={`overflow-x-auto ${boxed ? "rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)]" : ""}`}>
      <table aria-label={label} className={`w-full border-collapse text-left text-[length:var(--text-body)] text-[var(--text)] ${minWidth}`}>
        {children}
      </table>
    </div>
  );
}

export function Th({
  numeric,
  className = "",
  ...rest
}: { numeric?: boolean } & ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      scope="col"
      {...rest}
      className={`border-b border-[var(--border)] px-2 py-2 text-[length:var(--text-micro)] font-semibold uppercase tracking-wide text-[var(--text-muted)] ${numeric ? "text-right" : "text-left"} ${className}`}
    />
  );
}

export function Td({
  numeric,
  className = "",
  ...rest
}: { numeric?: boolean } & TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td
      {...rest}
      className={`border-b border-[var(--border)] px-2 py-2 align-top ${numeric ? "text-right tabular-nums" : ""} ${className}`}
    />
  );
}
