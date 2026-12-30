"use client";

import { startTransition, useActionState, useState } from "react";
import { Field, FormActions } from "@/components/ui/Form";
import SelectField from "@/components/ui/SelectField";
import { Banner, BUTTON_PRIMARY, INPUT } from "@/components/ui/kit";
import { createShiftSeriesAction } from "../actions";
import ShiftDatesFields from "../ShiftDatesFields";

export default function SeriesForm({
  placements,
  branches,
  organisingTask,
}: {
  /** Where the shifts can go; an empty id is the year-round list. Just the one when a task organises them. */
  placements: { id: string; label: string; zone: string; hint: string }[];
  branches: { id: string; name: string }[];
  organisingTask: { id: string; title: string; branchId: string } | null;
}) {
  const [state, submit, pending] = useActionState(createShiftSeriesAction, {});
  const [placementId, setPlacementId] = useState(placements[0].id);
  const placement = placements.find((p) => p.id === placementId) ?? placements[0];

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
      {organisingTask ? (
        <div className="text-[length:var(--text-body)] text-[var(--text)]">
          <input type="hidden" name="sourceTaskId" value={organisingTask.id} />
          <p>
            Organised by the task <span className="font-medium">{organisingTask.title}</span>. Whoever holds it looks
            after these shifts.
          </p>
          <p className="mt-1 text-[var(--text-muted)]">
            {placement.id ? `They\u2019ll be part of ${placement.label}.` : "They\u2019ll be year-round, not part of an event."}{" "}
            {placement.hint}
          </p>
        </div>
      ) : (
        <Field id="cycleId" label="Where do they belong?" hint={placement.hint}>
          <select name="cycleId" value={placementId} onChange={(e) => setPlacementId(e.target.value)} className={INPUT}>
            {placements.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field id="title" label="What is the job?">
        <input type="text" name="title" required placeholder="Cook dinner" className={INPUT} />
      </Field>
      <Field id="defaultCapacity" label="How many people does each shift need?">
        <input type="number" name="defaultCapacity" min={1} required defaultValue={1} className={`${INPUT} w-24`} />
      </Field>
      <ShiftDatesFields zone={placement.zone} allowLater defaultMode={placements[0].id ? "explicit" : "weekly"} />
      <Field id="description" label="Description" optional>
        <textarea name="description" rows={3} className={INPUT} />
      </Field>
      <Field id="branchId" label="Branch" optional>
        <SelectField name="branchId" defaultValue={organisingTask?.branchId ?? ""} className={INPUT}>
          <option value="">No branch</option>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </SelectField>
      </Field>
      <Field id="tags" label="Tags" optional hint="Separated by commas. People can filter the shifts by them.">
        <input type="text" name="tags" placeholder="cooking, tidying, groceries" className={INPUT} />
      </Field>

      {state.error && (
        <div role="alert">
          <Banner tone="danger">{state.error}</Banner>
        </div>
      )}

      <FormActions cancelHref={organisingTask ? `/tasks/${organisingTask.id}` : "/shifts"}>
        <button type="submit" disabled={pending} className={BUTTON_PRIMARY}>
          {pending ? "Adding\u2026" : "Add shifts"}
        </button>
      </FormActions>
    </form>
  );
}
