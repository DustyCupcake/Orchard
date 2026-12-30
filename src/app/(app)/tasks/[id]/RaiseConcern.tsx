"use client";

import { useActionState } from "react";
import CloseDialogWhenDone from "@/components/ui/CloseDialogWhenDone";
import { BUTTON_GHOST, BUTTON_PRIMARY, INPUT, RadioField } from "@/components/ui/kit";
import Modal from "@/components/ui/Modal";
import { raiseObjectionAction } from "./actions";

// The dialog, beside a holder's name, to raise a concern (permissions overhaul plan §2.8).
// A client component so that a successful submit closes the dialog and shows the
// confirmation at once, from the action's returned state, without waiting for the
// page to refresh.

const initialState = { raised: false };

export function RaiseConcern({ taskId, holderMemberId, holderName }: { taskId: string; holderMemberId: string; holderName: string }) {
  const [state, formAction, pending] = useActionState(raiseObjectionAction, initialState);

  return (
    <div className="flex w-full flex-col items-start gap-1 text-[length:var(--text-meta)]">
      {state.raised && <p className="text-[var(--text-muted)]">You raised one about {holderName}.</p>}
      <Modal trigger="Raise a concern…" triggerClassName={BUTTON_GHOST} title={`Raise a concern about ${holderName}`}>
        <form action={formAction} className="flex flex-col gap-4">
          <CloseDialogWhenDone />
          <input type="hidden" name="taskId" value={taskId} />
          <input type="hidden" name="holderMemberId" value={holderMemberId} />
          <RadioField
            legend="What is it about?"
            name="kind"
            defaultValue="work"
            options={[
              {
                value: "work",
                label: "The work",
                hint: `${holderName} isn’t doing it, or isn’t a good fit. Enough of these and the community is asked whether it still backs them; they keep the task meanwhile.`,
              },
              {
                value: "conduct",
                label: "Conduct or safety",
                hint: `It goes to the people who handle those (the conflict team, or whoever is next if nobody holds it), who can pause what this task grants ${holderName} while it is looked into.`,
              },
            ]}
          />
          <label className="flex flex-col gap-1.5">
            <span className="text-[length:var(--text-body)] font-medium text-[var(--text)]">Why, briefly</span>
            <textarea name="reason" required rows={3} maxLength={2000} className={INPUT} />
          </label>
          <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
            Who raised it is seen by whoever settles it, and by you. {holderName} is not told, and nor is anyone else.
          </p>
          <button type="submit" disabled={pending} className={`${BUTTON_PRIMARY} w-fit`}>
            Raise it
          </button>
        </form>
      </Modal>
    </div>
  );
}
