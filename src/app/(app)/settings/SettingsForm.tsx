"use client";

import { startTransition, useActionState, type ReactNode } from "react";
import { FormActions } from "@/components/ui/Form";
import { Banner, BUTTON_PRIMARY } from "@/components/ui/kit";

export type SettingsFormState = { error?: string };

/** The form on a settings edit screen: a refusal shows above the buttons and leaves what was typed in place. */
export default function SettingsForm({
  action,
  submitLabel,
  cancelHref,
  readOnly,
  children,
}: {
  action: (prev: SettingsFormState, formData: FormData) => Promise<SettingsFormState>;
  submitLabel: string;
  cancelHref: string;
  /** Someone who can read this but not change it gets no buttons. */
  readOnly?: boolean;
  children: ReactNode;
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
      {children}
      {state.error && (
        <div role="alert">
          <Banner tone="danger">{state.error}</Banner>
        </div>
      )}
      {!readOnly && (
        <FormActions cancelHref={cancelHref}>
          <button type="submit" disabled={pending} className={BUTTON_PRIMARY}>
            {pending ? "Saving…" : submitLabel}
          </button>
        </FormActions>
      )}
    </form>
  );
}
