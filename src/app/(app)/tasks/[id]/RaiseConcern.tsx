"use client";

import { useActionState, useState } from "react";
import { INPUT, BUTTON_SECONDARY } from "@/components/ui/kit";
import { raiseObjectionAction } from "./actions";

// The holder-side disclosure to raise a concern (permissions overhaul plan §2.8).
// A client component so that a successful submit closes the form and shows the
// confirmation at once, from the action's returned state, without waiting for the
// page to refresh.

const initialState = { raised: false };

export function RaiseConcern({ taskId, holderMemberId, holderName }: { taskId: string; holderMemberId: string; holderName: string }) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(async (prev: { raised: boolean }, formData: FormData) => {
    const result = await raiseObjectionAction(prev, formData);
    if (result?.raised) setOpen(false);
    return result;
  }, initialState);

  return (
    <div className="flex w-full flex-col gap-1 text-[length:var(--text-meta)]">
      {state.raised && <p className="text-[var(--text-muted)]">You raised one about {holderName}.</p>}
      <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="w-full text-[length:var(--text-meta)]">
        <summary className="cursor-pointer text-[var(--text-muted)] hover:text-[var(--text)]">Raise a concern about this holder</summary>
        <form action={formAction} className="mt-2 flex max-w-[480px] flex-col gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-3">
          <input type="hidden" name="taskId" value={taskId} />
          <input type="hidden" name="holderMemberId" value={holderMemberId} />
          <fieldset className="flex flex-col gap-1">
            <legend className="text-[var(--text-muted)]">What is it about?</legend>
            <label className="flex items-start gap-2">
              <input type="radio" name="kind" value="work" defaultChecked className="mt-1" />
              <span>
                The work: {holderName} isn&rsquo;t doing it, or isn&rsquo;t a good fit. Enough of these and the community is asked
                whether it still backs them; they keep the task meanwhile.
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input type="radio" name="kind" value="conduct" className="mt-1" />
              <span>
                Conduct or safety. It goes to the people who handle those (the conflict team, or whoever is next if nobody holds it),
                who can pause what this task grants {holderName} while it is looked into.
              </span>
            </label>
          </fieldset>
          <textarea name="reason" required rows={3} maxLength={2000} placeholder="Why, briefly (required)" className={INPUT} />
          <p className="text-[var(--text-muted)]">
            Who raised it is seen by whoever settles it, and by you. {holderName} is not told, and nor is anyone else.
          </p>
          <button type="submit" disabled={pending} className={`${BUTTON_SECONDARY} w-fit`}>
            Raise it
          </button>
        </form>
      </details>
    </div>
  );
}
