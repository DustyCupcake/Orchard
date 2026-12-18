import Link from "next/link";
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";

// Form-screen building blocks (docs/ui-guidelines.md §5): a Field is a label
// above its control, an optional hint under the label, and an error under the
// control; a Fieldset groups fields under a legend; FormActions is the footer,
// with the primary submit first and a Cancel link back to where the form was
// opened from.

/**
 * One labelled control. Pass `id` and a single control as the child: Field
 * gives the control that id and points its `aria-describedby` at the hint and
 * the error, so a screen reader reads them with the field. Works in Server
 * Components (no hooks), which is why the id is the caller's.
 */
export function Field({
  id,
  label,
  hint,
  error,
  optional,
  children,
}: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  /** Shows "(optional)". Required is the default and carries no marker. */
  optional?: boolean;
  children: ReactNode;
}) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  const control = isValidElement(children)
    ? cloneElement(children as ReactElement<Record<string, unknown>>, {
        id,
        "aria-describedby": describedBy,
        ...(error ? { "aria-invalid": true } : {}),
      })
    : children;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[length:var(--text-body)] font-medium text-[var(--text)]">
        {label}
        {optional && <span className="ml-1 font-normal text-[var(--text-muted)]">(optional)</span>}
      </label>
      {hint && (
        <p id={hintId} className="-mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
          {hint}
        </p>
      )}
      {control}
      {error && (
        <p id={errorId} className="text-[length:var(--text-meta)] text-[var(--danger)]">
          {error}
        </p>
      )}
    </div>
  );
}

/** A group of fields under a heading, in the order a person thinks about the thing. */
export function Fieldset({
  legend,
  description,
  children,
}: {
  legend: ReactNode;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <fieldset className="mt-8 flex min-w-0 flex-col gap-4 first:mt-0">
      <legend className="mb-1 font-[family-name:var(--font-display)] text-[length:var(--text-heading)] font-semibold text-[var(--text)]">
        {legend}
      </legend>
      {description && <p className="-mt-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">{description}</p>}
      {children}
    </fieldset>
  );
}

/** The footer of a form screen: the submit (usually a SubmitButton) and a Cancel link. */
export function FormActions({ children, cancelHref }: { children: ReactNode; cancelHref?: string }) {
  return (
    <div className="mt-8 flex flex-wrap items-center gap-4">
      {children}
      {cancelHref && (
        <Link
          href={cancelHref}
          className="text-[length:var(--text-body)] font-medium text-[var(--text-muted)] hover:text-[var(--text)] hover:underline"
        >
          Cancel
        </Link>
      )}
    </div>
  );
}
