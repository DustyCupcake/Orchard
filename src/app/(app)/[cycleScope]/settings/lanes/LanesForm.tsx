"use client";

import { startTransition, useActionState, useState } from "react";
import { FormActions } from "@/components/ui/Form";
import { Banner, BUTTON_PRIMARY, CheckField, RadioField } from "@/components/ui/kit";
import { updateEventLanesAction } from "../../participation/actions";

export default function LanesForm({
  cycleId,
  cycleScope,
  ownLanes,
  lanes,
  cancelHref,
}: {
  cycleId: string;
  cycleScope: string;
  ownLanes: boolean;
  lanes: { id: string; name: string; consequence: string; open: boolean }[];
  cancelHref: string;
}) {
  const [state, submit, pending] = useActionState(updateEventLanesAction, {});
  const [mode, setMode] = useState(ownLanes ? "own" : "community");

  return (
    // Submitted by hand: React resets a form once its action returns, which
    // would lose what was ticked on a refusal.
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => submit(data));
      }}
    >
      <input type="hidden" name="cycleId" value={cycleId} />
      <input type="hidden" name="cycleScope" value={cycleScope} />
      <RadioField
        legend="Which lanes are open?"
        name="laneMode"
        value={mode}
        onChange={setMode}
        options={[
          { value: "community", label: "The same as the community", hint: "It follows the community if its lanes change." },
          { value: "own", label: "Choose for this event" },
        ]}
      />
      {mode === "own" && (
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-[length:var(--text-body)] font-medium text-[var(--text)]">Open lanes</legend>
          <p className="-mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
            Each kind of invitation has to belong to exactly one open lane. For a process only this event uses, add a lane
            in Settings under Recruitment and open it only here.
          </p>
          {lanes.map((lane) => (
            <CheckField
              key={lane.id}
              name="laneId"
              value={lane.id}
              label={
                <span>
                  {lane.name}
                  <span className="block text-[length:var(--text-meta)] text-[var(--text-muted)]">{lane.consequence}</span>
                </span>
              }
              defaultChecked={lane.open}
            />
          ))}
        </fieldset>
      )}

      {state.error && (
        <div role="alert">
          <Banner tone="danger">{state.error}</Banner>
        </div>
      )}

      <FormActions cancelHref={cancelHref}>
        <button type="submit" disabled={pending} className={BUTTON_PRIMARY}>
          {pending ? "Saving…" : "Save lanes"}
        </button>
      </FormActions>
    </form>
  );
}
