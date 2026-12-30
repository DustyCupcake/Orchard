"use client";

import { startTransition, useActionState } from "react";
import { Field, FormActions } from "@/components/ui/Form";
import { Banner, BUTTON_PRIMARY, INPUT } from "@/components/ui/kit";
import InviteMarkPicker, { type InviteContext } from "../InviteMarkPicker";
import { createCommunityInviteAction } from "../actions";

export default function InviteForm({ contexts, communityName }: { contexts: InviteContext[]; communityName: string }) {
  const [state, submit, pending] = useActionState(createCommunityInviteAction, {});

  return (
    // Submitted by hand: React resets a form once its action returns, which
    // would lose what was typed on a refusal.
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => submit(data));
      }}
    >
      <Field id="label" label="Label" optional hint="So you can tell several links apart. Only you see it.">
        <input type="text" name="label" className={INPUT} />
      </Field>
      <InviteMarkPicker contexts={contexts} communityName={communityName} />
      <Field
        id="expiresAt"
        label="Expires"
        optional
        hint="A direct invite to an event with limited places holds one until it's used, revoked or expired, so it needs a date."
      >
        <input type="datetime-local" name="expiresAt" className={`${INPUT} w-fit`} />
      </Field>

      {state.error && (
        <div role="alert">
          <Banner tone="danger">{state.error}</Banner>
        </div>
      )}

      <FormActions cancelHref="/invites">
        <button type="submit" disabled={pending} className={BUTTON_PRIMARY}>
          {pending ? "Creating…" : "Create invite link"}
        </button>
      </FormActions>
    </form>
  );
}
