import Link from "next/link";
import type { ReactNode } from "react";
import { Banner, BUTTON_PRIMARY, BUTTON_SECONDARY, INPUT, LABEL, SELECT } from "@/components/ui/kit";
import { SubmitButton } from "@/components/ui/SubmitButton";
import TimeZoneInput from "@/components/TimeZoneInput";
// Aliased, because the settings screen has its own `SelectField` below and
// the two are genuinely different things. This one is a bare `<select>`
// that re-establishes its selection when the server's answer changes;
// that one is a label, a hint, and a list of `{value, label}` options
// wrapped around it.
import ValueKeyedSelect from "@/components/ui/SelectField";

// The settings screen's own vocabulary, extracted because the page grew
// to ten tabs of hand-rolled fieldset/label/div stacks and they had
// drifted apart: four different section-heading sizes, two different
// card paddings, a `w-32` div wrapped around some numbers and not
// others, and a JSON textarea with its example jammed into a hint.
//
// Three things are actually being fixed here, and each one is a
// decision rather than a tidy-up:
//
// 1. **One card, one subject, one Save.** The old tabs were single giant
//    forms, so a typo in the decision-rules JSON silently rolled back the
//    door toggles somebody had just changed, and every unrelated setting
//    on the tab had to be resubmitted to fix one number. Cards save
//    themselves, and a failure lands back on the card that failed.
// 2. **Every card says what the setting *does*.** A field called
//    `recruitmentWiderDiscussionHours` tells an admin nothing;
//    "how long a concern stays open before it becomes nobody's problem"
//    does. This is the same legibility rule the joining plan applies to
//    the admission rules themselves (§5.1: "make every rule legible…
//    rather than abstract cells"), and it is the same rule the permission
//    panel's per-module hints already follow.
// 3. **A non-admin can actually read it.** The old page wrapped every tab
//    body in one `<fieldset disabled>`, which greys out 60% of the
//    prose along with the controls — so a member reading the settings
//    they have a stake in saw a wall of faded text. The primitives here
//    disable their own control and leave the explanation alone.

// --- layout ---------------------------------------------------------------

// `id` on the three blocks below is the anchor the settings search links to
// (see ./search-index.ts, whose test checks every entry's id exists).
export function SettingsSection({
  id,
  title,
  description,
  action,
  children,
}: {
  id?: string;
  title: string;
  description?: ReactNode;
  /** The way to add one of what the section lists. */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} className="flex scroll-mt-6 flex-col gap-3">
      <div>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">{title}</h2>
          {action}
        </div>
        {description && <p className="mt-1 max-w-[620px] text-[length:var(--text-body)] text-[var(--text-muted)]">{description}</p>}
      </div>
      {children}
    </section>
  );
}

function CardShell({
  title,
  description,
  children,
  aside,
}: {
  title?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-4">
      {(title || description) && (
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            {title && <h3 className="text-[length:var(--text-heading)] font-medium text-[var(--text)]">{title}</h3>}
            {description && (
              <p className="mt-0.5 max-w-[560px] text-[length:var(--text-meta)] text-[var(--text-muted)]">{description}</p>
            )}
          </div>
          {aside}
        </div>
      )}
      {children}
    </div>
  );
}

// The collapsed state of a card is the *only* thing a non-admin sees —
// the group is closed and the controls are inside it — so if that text does
// not reach the accessibility tree, the read-only view of the settings
// screen reads as a list of unlabelled buttons.
//
// It is not certain it doesn't. I could not verify this without a real
// screen reader, and a snapshot tool's opinion is not one, so this is
// insurance rather than a demonstrated fix: an explicit `aria-label` on the
// `<summary>` naming the group and its state, which is reachable whether or
// not the summary's contents are.
//
// The cost is that `stateLabel` repeats what `state` says, and the two can
// drift. That is accepted rather than avoided for a specific reason: a
// string that a screen reader reads has to be written to be *read aloud* —
// no `<code>`, no " · " separators, no unexpanded abbreviations — and
// compressing fourteen of those states into one readable sentence is a
// different piece of writing from composing the line itself. Where `state`
// is already a single string, `stateLabel` is just that string and there is
// nothing to keep in step. Where it is JSX, `stateLabel` is the short
// spoken form and is expected to be shorter.
function summaryLabel(
  title: ReactNode,
  state: ReactNode,
  stateLabel: string | undefined,
  affordance: string,
): string | undefined {
  const name = typeof title === "string" ? title : undefined;
  // No title and no state: there is nothing to name it by, and an empty
  // aria-label would actively hide the summary's own contents.
  if (!name && !stateLabel) return undefined;
  const spoken = stateLabel ?? (typeof state === "string" ? state : undefined);
  // A spoken state that restates the title is redundant with it, and one
  // that began "One rule per lane" while the title was also "One rule per
  // lane" made a screen reader say the group's name twice. The restatement
  // is trimmed off the front rather than the whole clause dropped, so the
  // part that was *not* redundant survives.
  let trimmed = spoken ?? "";
  if (name && trimmed.toLowerCase().startsWith(name.toLowerCase())) {
    trimmed = trimmed.slice(name.length).replace(/^[\s:.,—-]+/, "");
    // The trimmed remainder is now a clause, not a sentence, so its first
    // letter is capitalised again — "One rule per lane. verification and
    // process" is read as two fragments rather than one.
    trimmed = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  }

  return [name, trimmed, affordance === "Edit" ? "Show settings" : affordance]
    .filter(Boolean)
    .join(". ");
}

// A card that saves itself. `action` is a server action, `submitLabel`
// the button's own wording — deliberately per-card rather than a global
// "Save", because "Save" on a screen with nine cards has never once told
// anybody what they are about to save.
//
// `state` is the reason this is a disclosure rather than a bare form. The
// default view of this screen is supposed to be *the community's current
// configuration*, and a card that is only a form says none of it until you
// open it — you cannot read how many branches exist, or whether single
// sign-on is on, or what a question's audience is, without opening every
// card on the tab to find out. So the collapsed side states the setting in
// a sentence, and the controls are what you get for changing it.
//
// The structure is not incidental: a `<summary>` and a `<form>` cannot share
// a parent, so the header lives in the summary and the form is its sibling
// inside the same `<details>`. `aside` is deliberately *not* in the summary
// either — it carries destructive actions (a branch's Delete) and a nested
// form, and putting either in a summary row is both invalid and wrong.
export function SettingsCard({
  id,
  title,
  state,
  stateLabel,
  description,
  aside,
  action,
  submitLabel = "Save",
  affordance = "Edit",
  encType,
  children,
}: {
  id?: string;
  title?: ReactNode;
  state?: ReactNode;
  /** The same information as `state`, as one plain string, for the
   *  summary's accessible name. See `summaryLabel` below for why. */
  stateLabel?: string;
  description?: ReactNode;
  aside?: ReactNode;
  action: (formData: FormData) => void | Promise<void>;
  submitLabel?: string;
  /** What the collapsed row invites you to do. "Create" for a card whose
   *  subject doesn't exist yet — a create card labelled "Edit" is asking
   *  you to open something there is nothing to edit. */
  affordance?: string;
  /** Needed for the one card with a file input: React's Server Action form
   *  handles multipart itself, but stating it keeps the HTML meaningful if
   *  the form is ever progressively enhanced as a plain POST. */
  encType?: "multipart/form-data";
  children: ReactNode;
}) {
  return (
    <details id={id} className="scroll-mt-6 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-4">
      <summary
        aria-label={summaryLabel(title, state, stateLabel, affordance)}
        className="flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-1"
      >
        {title && <h3 className="text-[length:var(--text-heading)] font-medium text-[var(--text)]">{title}</h3>}
        {state && (
          <div className="w-full text-[length:var(--text-meta)] leading-relaxed text-[var(--text-muted)]">{state}</div>
        )}
        <span className="ml-auto text-[length:var(--text-meta)] text-[var(--accent-1)]">{affordance}</span>
      </summary>
      {description && (
        <p className="mt-2 max-w-[560px] text-[length:var(--text-meta)] leading-relaxed text-[var(--text-muted)]">
          {description}
        </p>
      )}
      <form action={action} encType={encType} className="mt-3 flex flex-col gap-3">
        {children}
        <div>
          <SubmitButton className={BUTTON_PRIMARY}>{submitLabel}</SubmitButton>
        </div>
      </form>
      {aside && <div className="mt-3">{aside}</div>}
    </details>
  );
}

// The same card without a form, for a list row that is edited elsewhere
// or a read-only explainer.
export function SettingsPanel({
  title,
  description,
  aside,
  children,
}: {
  title?: ReactNode;
  description?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <CardShell title={title} description={description} aside={aside}>
      <div className="flex flex-col gap-3">{children}</div>
    </CardShell>
  );
}

/** One thing in a list that has its own edit screen: what it is set to, and the way there. Any member can open it;
 *  for someone who isn't an Admin the screen is read-only, so the link says "View". */
export function SettingsRow({
  title,
  tags,
  href,
  authorized,
  muted,
  aside,
  children,
}: {
  title: string;
  tags?: ReactNode;
  href?: string;
  authorized: boolean;
  /** Archived. */
  muted?: boolean;
  aside?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-3">
      <div className={`min-w-0 ${muted ? "opacity-60" : ""}`}>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-[length:var(--text-body)] font-medium text-[var(--text)]">{title}</h3>
          {tags}
        </div>
        {children && (
          <div className="mt-0.5 text-[length:var(--text-meta)] leading-relaxed text-[var(--text-muted)]">{children}</div>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
        {href && (
          <Link href={href} className={BUTTON_SECONDARY}>
            {authorized ? "Edit" : "View"}
            <span className="sr-only"> {title}</span>
          </Link>
        )}
        {aside}
      </div>
    </div>
  );
}

// --- fields ---------------------------------------------------------------

export function SettingsField({
  label,
  hint,
  children,
  wide,
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  // For a control that should not be squeezed into a column (a select of
  // long form titles, a textarea). The default is a comfortable reading
  // measure rather than the old ad-hoc `w-32` divs, which is what made
  // the numbers feel arbitrary.
  wide?: boolean;
}) {
  return (
    <label className={`flex flex-col gap-1 ${wide ? "w-full" : "max-w-[420px]"}`}>
      <span className={LABEL}>{label}</span>
      {children}
      {hint && <span className="text-[length:var(--text-meta)] leading-relaxed text-[var(--text-muted)]">{hint}</span>}
    </label>
  );
}

export function TextField({
  label,
  name,
  defaultValue,
  placeholder,
  hint,
  type = "text",
  required,
  wide,
  list,
}: {
  label: ReactNode;
  name: string;
  defaultValue?: string | number;
  placeholder?: string;
  hint?: ReactNode;
  type?: string;
  required?: boolean;
  wide?: boolean;
  /** Id of a `<datalist>` to offer suggestions for — see TimeZoneField. */
  list?: string;
}) {
  return (
    <SettingsField label={label} hint={hint} wide={wide}>
      <input
        type={type}
        name={name}
        defaultValue={defaultValue}
        placeholder={placeholder}
        required={required}
        list={list}
        className={`${INPUT} disabled:cursor-not-allowed disabled:opacity-60`}
      />
    </SettingsField>
  );
}

// The Community's wall-clock — see src/lib/dates/timezone.ts.
export function TimeZoneField({ defaultValue }: { defaultValue?: string | null }) {
  return (
    <SettingsField
      label="Time zone"
      hint="The clock every event's times are read in — what a member types as 14:00 and what the programme shows back. Each event can override this for itself."
    >
      <TimeZoneInput defaultValue={defaultValue} />
    </SettingsField>
  );
}

export function TextAreaField({
  label,
  name,
  defaultValue,
  rows = 4,
  hint,
  mono,
  wide = true,
  required,
}: {
  label: ReactNode;
  name: string;
  defaultValue?: string;
  rows?: number;
  hint?: ReactNode;
  mono?: boolean;
  wide?: boolean;
  required?: boolean;
}) {
  return (
    <SettingsField label={label} hint={hint} wide={wide}>
      <textarea
        name={name}
        rows={rows}
        defaultValue={defaultValue}
        required={required}
        className={`${INPUT} ${mono ? "font-mono" : ""} disabled:cursor-not-allowed disabled:opacity-60`}
      />
    </SettingsField>
  );
}

// The settings screen's dropdown shape — a label, a hint and a wide
// variant — wrapping the *shared* `SelectField` rather than a bare
// `<select defaultValue>` of its own.
//
// The bare version was in this file from the start of the settings
// rebuild, and it has a bug that `src/components/ui/SelectField.tsx` was
// written to fix repo-wide: React treats `defaultValue` on an
// uncontrolled `<select>` as a mount-time default, and an uncontrolled
// select is uncontrolled in both renders, so a Server Action's
// `revalidatePath` genuinely refetches and the component genuinely
// re-renders with the right answer while the browser keeps showing the
// pre-save selection. Read that file's comment for the react-dom
// `updateDOMProperties` walkthrough. Shipping a second, unfixed dropdown
// on the one screen that was rebuilt specifically because it was being
// misread would have been a quiet regression of a fix that already
// existed, so this delegates and adds only the chrome.
export function SelectField({
  label,
  name,
  defaultValue,
  options,
  hint,
  wide,
}: {
  label: ReactNode;
  name: string;
  defaultValue?: string;
  options: { value: string; label: string; disabled?: boolean }[];
  hint?: ReactNode;
  wide?: boolean;
}) {
  return (
    <SettingsField label={label} hint={hint} wide={wide}>
      <ValueKeyedSelect
        name={name}
        defaultValue={defaultValue ?? ""}
        className={`${SELECT} disabled:cursor-not-allowed disabled:opacity-60`}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </ValueKeyedSelect>
    </SettingsField>
  );
}

// A checkbox with an explanation, which the old CheckField had no room
// for — every checkbox on the old settings page was a bare label, so the
// page's own copy about what a toggle *does* lived in a paragraph
// somewhere below a group of unrelated toggles.
//
// The paired hidden field is the standard fix for the real problem this
// exposes: an unchecked checkbox submits *nothing*, so a per-card form
// could not tell "off" from "not in this form". The hidden `off` makes
// the key always present in the form that owns it, and
// checkboxOf() in ./form-values reads it. That is why a toggle can live
// in its own card now and still turn itself off.
export function ToggleField({
  label,
  name,
  value,
  defaultChecked,
  hint,
  disabledReason,
}: {
  label: ReactNode;
  name: string;
  // Only needed when several toggles share one name (a modulesEnabled
  // group) — each box has to carry its own value, because formData.get
  // returns the first match and formData.getAll is what collects them.
  value?: string;
  defaultChecked?: boolean;
  hint?: ReactNode;
  // Shown instead of the control when the setting can't currently be
  // changed, with the reason attached — rather than greying a box and
  // leaving the reader to guess why.
  disabledReason?: string;
}) {
  if (disabledReason) {
    return (
      <div className="flex flex-col gap-0.5">
        <span className="text-[length:var(--text-body)] text-[var(--text-muted)]">{label}</span>
        <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">{disabledReason}</span>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-0.5">
      <span className="flex items-center gap-2 text-[length:var(--text-body)] text-[var(--text)]">
        <input type="hidden" name={name} value="off" />
        <input
          type="checkbox"
          name={name}
          value={value ?? "on"}
          defaultChecked={defaultChecked}
        />
        {label}
      </span>
      {hint && <span className="max-w-[560px] text-[length:var(--text-meta)] leading-relaxed text-[var(--text-muted)]">{hint}</span>}
    </div>
  );
}

// The old FieldSet, kept for the handful of places that genuinely want a
// bordered group *inside* a card. Borders inside borders read as noise
// everywhere else, which is most of the old page.
export function FieldGroup({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-dashed border-[var(--border)] p-3">
      <legend className="px-1 text-[length:var(--text-meta)] font-medium text-[var(--text-muted)]">{legend}</legend>
      {children}
    </fieldset>
  );
}

/**
 * A group of related controls — not a thing in its own right.
 *
 * The border breaks at the title, because it is a real `<legend>`: this is
 * the older treatment this screen had before every section became a card,
 * and it is the right one for this shape. A card reads as an object you
 * could add another of, and a group of toggles is not one — "Doors" and
 * "What a call needs to be finished" are three controls each, forever, and
 * presenting them as cards made the screen look like a shelf of things
 * rather than a set of decisions.
 *
 * **It is closed, and that is the read-only mechanism.** This looks like
 * `SettingsCard` with a lighter border, and the only differences are the
 * border and the legend — but being *closed until you click Edit* is what
 * lets a non-Admin read the settings without being able to touch them, and
 * it is why the state line below is load-bearing rather than decorative:
 * the controls are hidden, so something has to say what they are set to.
 * (An earlier draft of this made the group open and dropped the state line
 * on the reasoning that visible inputs state themselves. That is true and
 * it is the wrong trade here: it throws away the read-only view, which is
 * the whole reason the group is a disclosure.)
 *
 * A `<summary>` and a `<form>` cannot share a parent, so the header is the
 * summary and the form is its sibling inside the same `<details>` — the
 * same constraint `SettingsCard` works under.
 *
 * The obvious next step for the toggle-only groups is a control title with
 * an on/off indicator beside it rather than a sentence; that is a matter
 * of the `state` this already takes, and is deliberately not attempted here.
 */
export function SettingsGroup({
  id,
  title,
  state,
  stateLabel,
  description,
  aside,
  action,
  submitLabel = "Save",
  children,
}: {
  id?: string;
  title: ReactNode;
  state?: ReactNode;
  /** The same information as `state` as one readable string, for the
   *  summary's accessible name — see `summaryLabel` above for why this is
   *  a separate prop rather than derived. */
  stateLabel?: string;
  description?: ReactNode;
  // Rendered inside the disclosure but *below* the form, never in the
  // summary: clicking a link inside a `<summary>` toggles the group open
  // as well as following the link, which is the wrong response to "which
  // events override this".
  aside?: ReactNode;
  action: (formData: FormData) => void | Promise<void>;
  submitLabel?: string;
  children: ReactNode;
}) {
  return (
    // The border, the padding and the legend breaking it are the old
    // `FieldSet` from before the card rebuild, reproduced exactly — in
    // particular with **no background fill**, which is the part that
    // stops it reading as an object on a shelf. A filled card says "here
    // is a thing"; a bare border on the page background says "here is a
    // set of controls", which is what this is.
    //
    // The `<fieldset>`/`<legend>` pair is load-bearing rather than
    // decorative: a legend interrupts its own fieldset's border, which is
    // the whole effect, and it cannot be reproduced with a div and a
    // heading. The disclosure lives *inside* it so the group can still be
    // closed until you ask for the controls.
    <fieldset id={id} className="scroll-mt-6 rounded-[var(--radius-md)] border border-[var(--border)] p-3.5">
      <legend className="px-1 text-[length:var(--text-meta)] font-medium text-[var(--text-muted)]">{title}</legend>
      <details>
        <summary
          aria-label={summaryLabel(title, state, stateLabel, "Edit")}
          className="flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-1"
        >
          {state && (
            <span className="text-[length:var(--text-meta)] leading-relaxed text-[var(--text-muted)]">{state}</span>
          )}
          <span className="ml-auto text-[length:var(--text-meta)] text-[var(--accent-1)]">Edit</span>
        </summary>
        {description && (
          <p className="mt-2 max-w-[620px] text-[length:var(--text-meta)] leading-relaxed text-[var(--text-muted)]">
            {description}
          </p>
        )}
        <form action={action} className="mt-3 flex flex-col gap-3">
          {children}
          <div>
            <SubmitButton className={BUTTON_PRIMARY}>{submitLabel}</SubmitButton>
          </div>
        </form>
        {aside && <div className="mt-2">{aside}</div>}
      </details>
    </fieldset>
  );
}

// A code sample. The decision-rules editor's example used to be inline
// `<code>` inside a hint sentence, which is unreadable at the length it
// needs; a block that can be scrolled and selected is the difference
// between a copyable example and a wall of escaped JSON.
export function CodeSample({ children }: { children: string }) {
  return (
    <pre className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--neutral-100)] p-3 text-[length:var(--text-meta)] leading-relaxed text-[var(--text-muted)]">
      {children}
    </pre>
  );
}

// The read-only banner. Every tab is readable by any member and editable
// only by Admins (docs/spec.md:430 — foundational settings are
// something a community deliberates about), so the one thing a non-admin
// needs told is that what they're looking at is the real configuration and
// not a preview.
export function ReadOnlyNote({ authorized }: { authorized: boolean }) {
  if (authorized) return null;
  return (
    <Banner tone="warning">
      You&rsquo;re seeing this read-only. Only Admins can change community settings, and every change is
      written to the community&rsquo;s change log.
    </Banner>
  );
}

export { BUTTON_PRIMARY, BUTTON_SECONDARY };
