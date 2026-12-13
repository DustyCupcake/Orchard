"use client";

import { useId, useMemo, useRef, useState } from "react";

export type LinkOption = {
  value: string;
  label: string;
  group: string;
  /** Already linked elsewhere in this form. Listed, not hidden, so the
   *  author can see why it isn't pickable. */
  disabledReason?: string;
};

// "Is this question one the profile already asks?" — one searchable box
// instead of a dropdown to scroll and three role checkboxes beside it
// (docs/plans/forms-builder-redesign-plan.md D2). Once linked it collapses
// to a chip with an Unlink button, since a linked question needs no search.
//
// A plain ARIA 1.2 combobox: the input owns focus, arrow keys move an
// active option, Enter picks it, Escape closes. No library — it is one box
// on one settings screen.
export default function LinkCombobox({
  options,
  value,
  onChange,
  missingLabel,
}: {
  options: LinkOption[];
  value: string | null;
  onChange: (value: string | null) => void;
  /** Shown when `value` names something no longer offered (an archived
   *  profile question), so the author is told and can unlink it. */
  missingLabel?: string;
}) {
  const listId = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return options.filter((o) => !q || o.label.toLowerCase().includes(q));
  }, [options, query]);

  // The highlighted row never rests on a greyed-out entry, so Enter always
  // picks something pickable.
  function step(from: number, dir: 1 | -1): number {
    for (let i = from + dir; i >= 0 && i < matches.length; i += dir) {
      if (!matches[i].disabledReason) return i;
    }
    return from;
  }
  const firstPickable = Math.max(
    0,
    matches.findIndex((m) => !m.disabledReason),
  );
  // -1 = nothing chosen by keyboard or pointer yet: the first pickable row.
  const current = active < 0 ? firstPickable : active;

  if (value) {
    const linked = options.find((o) => o.value === value);
    return (
      <div className="flex flex-wrap items-center gap-2 text-[length:var(--text-meta)]">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 ${
            linked
              ? "bg-[var(--accent-1-softer)] text-[var(--text)]"
              : "border border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--text)]"
          }`}
        >
          {linked ? (
            <>
              <span className="text-[var(--text-muted)]">{linked.group}:</span> {linked.label}
            </>
          ) : (
            (missingLabel ?? "Linked to a profile question that was archived")
          )}
        </span>
        <button
          type="button"
          onClick={() => onChange(null)}
          className="font-medium text-[var(--accent-1)] hover:underline"
        >
          Unlink
        </button>
      </div>
    );
  }

  function pick(o: LinkOption | undefined) {
    if (!o || o.disabledReason) return;
    onChange(o.value);
    setQuery("");
    setOpen(false);
  }

  const groups = [...new Set(matches.map((m) => m.group))];

  return (
    <div className="relative">
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && matches[current] ? `${listId}-${current}` : undefined}
        aria-label="Link to the profile"
        value={query}
        placeholder="Link to the profile (optional) — search name, email, profile questions…"
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(-1);
          setOpen(true);
        }}
        onFocus={() => {
          setActive(-1);
          setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setActive(step(current, 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive(step(current, -1));
          } else if (e.key === "Enter") {
            if (open) {
              e.preventDefault();
              pick(matches[current]);
            }
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
        className="w-full rounded-[var(--radius-md)] border border-dashed border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[length:var(--text-meta)] text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-solid focus:border-[var(--accent-1)] focus:outline-none"
      />
      {open && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] py-1 shadow-lg"
        >
          {matches.length === 0 && (
            <li className="px-3 py-1.5 text-[length:var(--text-meta)] text-[var(--text-muted)]">
              {options.length === 0 ? "No profile questions can be asked on a form yet" : "Nothing matches"}
            </li>
          )}
          {groups.map((g) => (
            <li key={g} role="presentation">
              <p className="px-3 pt-1.5 pb-0.5 text-[length:var(--text-micro)] uppercase tracking-wide text-[var(--text-muted)]">
                {g}
              </p>
              <ul role="presentation">
                {matches.map((o, i) =>
                  o.group !== g ? null : (
                    <li
                      key={o.value}
                      id={`${listId}-${i}`}
                      role="option"
                      aria-selected={i === current}
                      aria-disabled={Boolean(o.disabledReason)}
                      // mousedown, not click: the input's blur closes the
                      // list before a click would land.
                      onMouseDown={(e) => {
                        e.preventDefault();
                        pick(o);
                      }}
                      onMouseEnter={() => setActive(i)}
                      className={`flex cursor-pointer items-baseline justify-between gap-2 px-3 py-1.5 text-[length:var(--text-body)] ${
                        o.disabledReason
                          ? "cursor-not-allowed text-[var(--text-muted)]"
                          : i === current
                            ? "bg-[var(--accent-1-softer)] text-[var(--text)]"
                            : "text-[var(--text)]"
                      }`}
                    >
                      <span>{o.label}</span>
                      {o.disabledReason && (
                        <span className="text-[length:var(--text-micro)]">{o.disabledReason}</span>
                      )}
                    </li>
                  ),
                )}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
