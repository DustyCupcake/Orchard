"use client";

import { useId, useState } from "react";

// One of the community's two colours: a colour picker, or the design system's
// own colour when "standard" is ticked. The server reads `<name>` and
// `<name>Default`.
export function ColourField({
  name,
  label,
  initial,
  standard,
}: {
  name: string;
  label: string;
  initial: string | null;
  standard: string;
}) {
  const id = useId();
  const [useStandard, setUseStandard] = useState(initial === null);
  const [value, setValue] = useState(initial ?? standard);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[length:var(--text-body)] font-medium text-[var(--text)]">
        {label}
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <input
          id={id}
          type="color"
          name={name}
          value={useStandard ? standard : value}
          disabled={useStandard}
          onChange={(e) => setValue(e.target.value)}
          className="h-9 w-14 cursor-pointer rounded-[var(--radius-sm)] border border-[var(--border)] bg-transparent disabled:cursor-not-allowed disabled:opacity-50"
        />
        <code className="text-[length:var(--text-meta)] text-[var(--text-muted)]">{useStandard ? standard : value}</code>
        <label className="flex items-center gap-2 text-[length:var(--text-meta)] text-[var(--text)]">
          <input type="checkbox" name={`${name}Default`} checked={useStandard} onChange={(e) => setUseStandard(e.target.checked)} />
          Use the standard colour
        </label>
      </div>
    </div>
  );
}
