"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";
import { INPUT, LABEL } from "@/components/ui/kit";

export type ChipOption = {
  value: string;
  label: string;
  /** One-line explanation, shown under the label in the list and searched too. */
  hint?: string;
  /** Listed but not pickable (for example: not yours to attach). */
  disabled?: boolean;
  disabledReason?: string;
};

/**
 * The suggestions for a query: options not already selected, matching the
 * query (case-insensitive) in label or hint. Disabled options are kept so the
 * list can say why they can't be picked. Pure so it can be tested without a DOM.
 */
export function filterChipOptions(options: ChipOption[], selected: string[], query: string, limit = 8): ChipOption[] {
  const q = query.trim().toLowerCase();
  const taken = new Set(selected);
  return options
    .filter((o) => !taken.has(o.value))
    .filter((o) => q === "" || o.label.toLowerCase().includes(q) || (o.hint ?? "").toLowerCase().includes(q))
    .slice(0, limit);
}

/**
 * A multi-select with chips and a typeahead. Client-side: the options arrive as
 * props, nothing is fetched. Renders one hidden input per selected value under
 * `name`, so it posts from a plain <form> Server Action like a checkbox group.
 * Locked values show as chips with no remove button.
 */
export default function ChipTypeahead({
  options,
  selected: initialSelected,
  lockedValues = [],
  lockedReason = "This can't be removed here.",
  name,
  onChange,
  label,
  placeholder = "Type to add…",
  emptyText = "Nothing matches.",
}: {
  options: ChipOption[];
  selected: string[];
  lockedValues?: string[];
  lockedReason?: string;
  name: string;
  onChange?: (selected: string[]) => void;
  label: string;
  placeholder?: string;
  emptyText?: string;
}) {
  const [selected, setSelected] = useState<string[]>(initialSelected);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const baseId = useId();
  const listId = `${baseId}-list`;
  const optionId = (i: number) => `${baseId}-opt-${i}`;

  const locked = new Set(lockedValues);
  const labelOf = (value: string) => options.find((o) => o.value === value)?.label ?? value;
  const matches = filterChipOptions(options, selected, query);
  const showList = open && (query.trim() !== "" || matches.length > 0);
  const activeIndex = Math.min(active, Math.max(matches.length - 1, 0));

  function commit(next: string[]) {
    setSelected(next);
    onChange?.(next);
  }
  function add(option: ChipOption) {
    if (option.disabled) return;
    commit([...selected, option.value]);
    setQuery("");
    setActive(0);
  }
  function remove(value: string) {
    if (locked.has(value)) return;
    commit(selected.filter((v) => v !== value));
    inputRef.current?.focus();
  }
  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive(matches.length === 0 ? 0 : (activeIndex + 1) % matches.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      setActive(matches.length === 0 ? 0 : (activeIndex - 1 + matches.length) % matches.length);
    } else if (e.key === "Enter") {
      // Never submit the surrounding form from inside the combobox.
      e.preventDefault();
      const option = matches[activeIndex];
      if (showList && option) add(option);
    } else if (e.key === "Escape") {
      if (open) e.stopPropagation();
      setOpen(false);
    } else if (e.key === "Backspace" && query === "") {
      const last = [...selected].reverse().find((v) => !locked.has(v));
      if (last !== undefined) remove(last);
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={`${baseId}-input`} className={LABEL}>
        {label}
      </label>
      {selected.map((value) => (
        <input key={value} type="hidden" name={name} value={value} />
      ))}
      <div className="relative">
        <div
          className={`${INPUT} flex flex-wrap items-center gap-1.5 focus-within:border-[var(--accent-1)] focus-within:ring-2 focus-within:ring-[var(--accent-1-softer)]`}
          onClick={() => inputRef.current?.focus()}
        >
          {selected.map((value) => {
            const isLocked = locked.has(value);
            return (
              <span
                key={value}
                title={isLocked ? lockedReason : undefined}
                className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] bg-[var(--accent-1-softer)] px-2 py-0.5 text-[length:var(--text-meta)] text-[var(--text)]"
              >
                {labelOf(value)}
                {isLocked ? null : (
                  <button
                    type="button"
                    onClick={() => remove(value)}
                    aria-label={`Remove ${labelOf(value)}`}
                    className="rounded-[var(--radius-sm)] px-1 text-[var(--text-muted)] hover:text-[var(--text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent-1)]"
                  >
                    <span aria-hidden="true">×</span>
                  </button>
                )}
              </span>
            );
          })}
          <input
            ref={inputRef}
            id={`${baseId}-input`}
            type="text"
            role="combobox"
            aria-expanded={showList}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={showList && matches.length > 0 ? optionId(activeIndex) : undefined}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onKeyDown={onKeyDown}
            placeholder={placeholder}
            autoComplete="off"
            className="min-w-[8rem] flex-1 bg-transparent text-[length:var(--text-body)] text-[var(--text)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
        </div>
        <ul
          id={listId}
          role="listbox"
          aria-label={label}
          hidden={!showList}
          className="absolute z-10 mt-1 flex w-full flex-col gap-0.5 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-1 shadow-sm"
        >
          {matches.length === 0 ? (
            <li role="presentation" className="px-2 py-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
              {emptyText}
            </li>
          ) : (
            matches.map((option, i) => (
              <li
                key={option.value}
                id={optionId(i)}
                role="option"
                aria-selected={i === activeIndex}
                aria-disabled={option.disabled || undefined}
                title={option.disabled ? option.disabledReason : undefined}
                // mousedown, not click: the input's blur would close the list first.
                onMouseDown={(e) => {
                  e.preventDefault();
                  add(option);
                }}
                className={`rounded-[var(--radius-sm)] px-2 py-1 ${
                  option.disabled ? "cursor-not-allowed opacity-45" : "cursor-pointer"
                } ${i === activeIndex ? "bg-[var(--surface-sunken)]" : ""}`}
              >
                <span className="block text-[length:var(--text-body)] text-[var(--text)]">{option.label}</span>
                {option.hint || (option.disabled && option.disabledReason) ? (
                  <span className="block text-[length:var(--text-meta)] text-[var(--text-muted)]">
                    {option.disabled && option.disabledReason ? option.disabledReason : option.hint}
                  </span>
                ) : null}
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
