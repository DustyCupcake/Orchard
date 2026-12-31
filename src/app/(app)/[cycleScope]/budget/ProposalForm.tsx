"use client";

import { startTransition, useActionState } from "react";
import type { BudgetLineItem } from "@/lib/budget";
import { Field, FormActions } from "@/components/ui/Form";
import { Banner, BUTTON_PRIMARY, INPUT, LABEL } from "@/components/ui/kit";
import SelectField from "@/components/ui/SelectField";
import type { ProposalFormState } from "./actions";
import LineItemsEditor from "./LineItemsEditor";

/** Proposing a project or spending, and changing a proposal that is still open. */
export default function ProposalForm({
  action,
  hidden,
  initial,
  items,
  itemsNote,
  branches,
  allowPerAttendee,
  attendeeCount,
  cancelHref,
  submitLabel,
}: {
  action: (prev: ProposalFormState, formData: FormData) => Promise<ProposalFormState>;
  hidden: Record<string, string>;
  initial?: { title: string; description: string | null; branchId: string | null };
  items: BudgetLineItem[];
  itemsNote?: string;
  branches: { id: string; name: string }[];
  allowPerAttendee: boolean;
  attendeeCount: number | null;
  cancelHref: string;
  submitLabel: string;
}) {
  const [state, submit, pending] = useActionState(action, {});

  return (
    // Submitted by hand: React resets a form once its action returns, which
    // would lose what was typed on a refusal.
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => submit(data));
      }}
    >
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <Field id="proposal-title" label="Title">
        <input type="text" name="title" required defaultValue={initial?.title} className={INPUT} />
      </Field>
      <Field id="proposal-description" label="Description" optional>
        <textarea name="description" rows={3} defaultValue={initial?.description ?? ""} className={INPUT} />
      </Field>
      <Field id="proposal-branch" label="Branch" optional hint="For the whole proposal. A line below can pick a different one.">
        <SelectField name="branchId" defaultValue={initial?.branchId ?? ""} className={INPUT}>
          <option value="">No branch</option>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </SelectField>
      </Field>
      <div className="flex flex-col gap-1">
        <span className={LABEL}>What would the money go on?</span>
        {itemsNote && <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">{itemsNote}</p>}
        <LineItemsEditor
          name="lineItemsJson"
          initialItems={items}
          branches={branches}
          minItems={1}
          allowPerAttendee={allowPerAttendee}
          attendeeCount={attendeeCount}
        />
      </div>

      {state.error && (
        <div role="alert">
          <Banner tone="danger">{state.error}</Banner>
        </div>
      )}

      <FormActions cancelHref={cancelHref}>
        <button type="submit" disabled={pending} className={BUTTON_PRIMARY}>
          {pending ? "Saving…" : submitLabel}
        </button>
      </FormActions>
    </form>
  );
}
