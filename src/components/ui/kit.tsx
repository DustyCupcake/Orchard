import type { ChangeEvent, ReactNode } from "react";

// Shared design-token primitives — see design_handoff_conventions/README.md.
// Extracted once real duplication showed up across dashboard/board/task
// pages (the same Tag markup, the same button class strings, repeated
// verbatim) rather than upfront — see each call site for how these get used.

export type Tone = "neutral" | "accent" | "accent2" | "warning" | "danger" | "success";

// Exported (not just used by Tag) so a page needing its own compact,
// non-Tag-shaped chips — e.g. the calendar's day-grid entries, too
// small for Tag's own padding — can still match its exact tone colors.
export const TONE_CLASSES: Record<Tone, string> = {
  neutral: "bg-[var(--neutral-100)] text-[var(--text-muted)]",
  accent: "bg-[var(--accent-1-soft)] text-[var(--accent-1)]",
  accent2: "bg-[var(--accent-2-soft)] text-[var(--accent-2)]",
  warning: "bg-[var(--warning-soft)] text-[var(--warning)] border border-[var(--warning-border)]",
  danger: "bg-[var(--danger-soft)] text-[var(--danger)] border border-[var(--danger-border)]",
  success: "bg-[var(--success-soft)] text-[var(--success)] border border-[var(--success-border)]",
};

/**
 * What a status means → its tone (docs/ui-guidelines.md §10). A page's own
 * status map picks one of these meanings and never a colour, so "waiting on
 * someone" looks the same on every page.
 */
export const STATUS_TONE = {
  waiting: "warning",
  settled: "success",
  rejected: "danger",
  active: "accent",
  personal: "accent2",
  closed: "neutral",
} as const satisfies Record<string, Tone>;

// Task.attention_level → Tag tone, shared by every page that shows a
// task's attention state (dashboard, board, task detail).
export const ATTENTION_TONE: Record<string, Tone> = {
  soft: STATUS_TONE.waiting,
  hard: STATUS_TONE.rejected,
  escalated: STATUS_TONE.rejected,
};

export function Tag({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-[var(--radius-sm)] px-2 py-0.5 text-[length:var(--text-micro)] font-medium tracking-wide ${TONE_CLASSES[tone]}`}
    >
      {children}
    </span>
  );
}

// A rounded, tone-colored notice box — the inline (not shell-banner)
// counterpart of AppShell's View-as/on-site banners, for a page's own
// error/success/notice messages.
export function Banner({ tone, children }: { tone: Exclude<Tone, "neutral" | "accent" | "accent2">; children: ReactNode }) {
  return (
    <div
      className={`mb-4 rounded-[var(--radius-md)] px-3.5 py-2.5 text-[length:var(--text-body)] ${TONE_CLASSES[tone]}`}
    >
      {children}
    </div>
  );
}

// On a touch screen (`pointer-coarse`) every button grows to ~42px tall, and
// the icon button to 44px, so it can be hit with a thumb
// (docs/ui-guidelines.md §12). Padding rather than a min-height, so it also
// works on a button-styled inline <a> without changing how it lays out.
export const BUTTON_PRIMARY =
  "rounded-[var(--radius-md)] bg-[var(--accent-1)] px-3.5 py-1.5 pointer-coarse:py-2.5 text-[length:var(--text-body)] font-medium text-[var(--accent-1-fg)] hover:bg-[var(--accent-1-hover)] active:bg-[var(--accent-1-active)] disabled:opacity-45 disabled:cursor-not-allowed";
export const BUTTON_SECONDARY =
  "rounded-[var(--radius-md)] border border-[var(--border)] bg-transparent px-3.5 py-1.5 pointer-coarse:py-2.5 text-[length:var(--text-body)] font-medium text-[var(--text)] hover:bg-[var(--neutral-100)] disabled:opacity-45 disabled:cursor-not-allowed";
export const BUTTON_GHOST =
  "rounded-[var(--radius-md)] bg-transparent px-2.5 py-1.5 pointer-coarse:py-2.5 text-[length:var(--text-body)] font-medium text-[var(--accent-1)] hover:bg-[var(--accent-1-softer)] disabled:opacity-45 disabled:cursor-not-allowed";
export const BUTTON_DESTRUCTIVE =
  "rounded-[var(--radius-md)] bg-[var(--danger)] px-3.5 py-1.5 pointer-coarse:py-2.5 text-[length:var(--text-body)] font-medium text-[var(--danger-fg)] hover:opacity-90 disabled:opacity-45 disabled:cursor-not-allowed";
// 36x36, icon only — see design_handoff_conventions/README.md's Buttons
// entry. Works on both <button> and <summary> (a zero-JS disclosure
// toggle); callers using <summary> should also add
// "list-none [&::-webkit-details-marker]:hidden" to drop the native marker.
export const BUTTON_ICON =
  "inline-flex h-9 w-9 pointer-coarse:h-11 pointer-coarse:w-11 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-md)] border border-[var(--border)] bg-transparent text-[var(--text-muted)] hover:bg-[var(--neutral-100)] hover:text-[var(--text)] disabled:opacity-45 disabled:cursor-not-allowed";

// Extracted once a third page (Phase 64's task/proposal Permissions
// checkboxes) needed the identical "checkbox + inline label" markup
// settings/page.tsx's own field already had.
export function CheckField({
  label,
  name,
  value,
  defaultChecked,
  checked,
  onChange,
  disabled,
  required,
}: {
  label: ReactNode;
  name: string;
  // Only needed when several checkboxes share one name (e.g. a
  // moduleKeys group) — formData.getAll(name) needs each box to carry
  // its own distinct value, not the browser's "on" default a lone
  // checkbox already gets correctly without this.
  value?: string;
  defaultChecked?: boolean;
  // Forms that need to restore a refused submission pass these instead of
  // `defaultChecked`, so React owns the tick after the round trip. `onChange`
  // is only ever attached when given: this module is also used directly by
  // Server Components, where even an inert inline handler is illegal.
  checked?: boolean;
  onChange?: (checked: boolean) => void;
  // A visible but unchangeable option (e.g. Budget on a task's grant editor,
  // which is configured only in Settings). Disabled inputs aren't submitted,
  // so the server action never has to filter them out.
  disabled?: boolean;
  required?: boolean;
}) {
  return (
    <label className={`flex items-start gap-2 text-[length:var(--text-body)] ${disabled ? "text-[var(--text-muted)]" : "text-[var(--text)]"}`}>
      <input
        type="checkbox"
        className="mt-1 shrink-0"
        name={name}
        value={value}
        defaultChecked={checked === undefined ? defaultChecked : undefined}
        checked={checked}
        disabled={disabled}
        required={required}
        {...(onChange ? { onChange: (e: ChangeEvent<HTMLInputElement>) => onChange(e.target.checked) } : {})}
      />{" "}
      {label}
    </label>
  );
}

// A set of exclusive options with room for a line of explanation each —
// where SegmentedControl's 2–4 short words aren't enough. A real fieldset
// and legend, so the group has a name; native radios, so it posts with the
// form and needs no client JS.
export function RadioField({
  legend,
  name,
  options,
  defaultValue,
  value,
  onChange,
  disabled,
}: {
  legend: ReactNode;
  name: string;
  options: { value: string; label: ReactNode; hint?: ReactNode }[];
  defaultValue?: string;
  // Controlled instead of `defaultValue`, when the choice changes the rest of
  // the form. Client Components only, like CheckField's pair.
  value?: string;
  onChange?: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" disabled={disabled}>
      <legend className="mb-1 text-[length:var(--text-body)] font-medium text-[var(--text)]">{legend}</legend>
      {options.map((o) => (
        <label key={o.value} className="flex items-start gap-2 text-[length:var(--text-body)] text-[var(--text)]">
          <input
            type="radio"
            name={name}
            value={o.value}
            defaultChecked={value === undefined ? defaultValue === o.value : undefined}
            checked={value === undefined ? undefined : value === o.value}
            {...(onChange ? { onChange: () => onChange(o.value) } : {})}
            className="mt-1 accent-[var(--accent-1)]"
          />
          <span>
            {o.label}
            {o.hint && (
              <span className="block text-[length:var(--text-meta)] text-[var(--text-muted)]">{o.hint}</span>
            )}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export const INPUT =
  "rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-[length:var(--text-body)] text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-1)] focus:outline-none";
export const SELECT = INPUT;
export const CARD = "rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-4";
export const LABEL = "text-[length:var(--text-meta)] font-medium text-[var(--text-muted)]";
