"use client";

import { startTransition, useActionState } from "react";
import { Field, FormActions } from "@/components/ui/Form";
import { Banner, BUTTON_PRIMARY, CheckField, INPUT } from "@/components/ui/kit";
import { fileConflictReportAction } from "../actions";

export default function ReportForm({ teamMembers }: { teamMembers: { id: string; name: string }[] }) {
  const [state, submit, pending] = useActionState(fileConflictReportAction, {});

  return (
    // Submitted by hand: React resets a form once its action returns, which
    // would lose what was written on a refusal.
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => submit(data));
      }}
    >
      <Field id="description" label="What happened" optional hint="Detail can come later, in the actual conversation.">
        <textarea name="description" rows={5} className={INPUT} />
      </Field>

      {teamMembers.length > 0 && (
        <fieldset className="mt-8 flex flex-col gap-2">
          <legend className="mb-1 text-[length:var(--text-body)] font-medium text-[var(--text)]">
            Keep this from <span className="font-normal text-[var(--text-muted)]">(optional)</span>
          </legend>
          <p className="-mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
            Anyone you tick never sees the report, or that there is one.
          </p>
          {teamMembers.map((m) => (
            <CheckField key={m.id} name="excludeMemberIds" value={m.id} label={m.name} />
          ))}
        </fieldset>
      )}

      {state.error && (
        <div role="alert" className="mt-8">
          <Banner tone="danger">{state.error}</Banner>
        </div>
      )}

      <FormActions cancelHref="/conflict-reports">
        <button type="submit" disabled={pending} className={BUTTON_PRIMARY}>
          {pending ? "Filing…" : "File report"}
        </button>
      </FormActions>
    </form>
  );
}
