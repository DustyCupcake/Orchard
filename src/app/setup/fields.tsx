import type { ReactNode } from "react";
import { INPUT, LABEL } from "@/components/ui/kit";

// A labelled form field for the setup pages: the label is a real <label>, the
// hint is tied to the control with aria-describedby.
export function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  children: (props: { id: string; "aria-describedby"?: string }) => ReactNode;
}) {
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      {children({ id, "aria-describedby": hintId })}
      {hint && (
        <p id={hintId} className="text-[length:var(--text-micro)] text-[var(--text-muted)]">
          {hint}
        </p>
      )}
    </div>
  );
}

export function TextInput({
  id,
  name,
  label,
  hint,
  defaultValue,
  required,
  type = "text",
  placeholder,
}: {
  id: string;
  name: string;
  label: string;
  hint?: ReactNode;
  defaultValue?: string;
  required?: boolean;
  type?: string;
  placeholder?: string;
}) {
  return (
    <Field id={id} label={label} hint={hint}>
      {(p) => (
        <input
          {...p}
          type={type}
          name={name}
          defaultValue={defaultValue}
          required={required}
          placeholder={placeholder}
          className={INPUT}
        />
      )}
    </Field>
  );
}
