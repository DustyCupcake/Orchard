"use client";

import { startTransition, useActionState } from "react";
import { Field, FormActions } from "@/components/ui/Form";
import { Banner, BUTTON_PRIMARY, INPUT } from "@/components/ui/kit";
import { createShiftSeriesAction } from "../actions";

export default function SeriesForm({
  placements,
  branches,
  sourceTask,
  defaultPlacement,
}: {
  /** Where the series can go; an empty id is the standing list. */
  placements: { id: string; label: string }[];
  branches: { id: string; name: string }[];
  sourceTask: { id: string; title: string; description: string | null; branchId: string | null; capacity: number | null } | null;
  defaultPlacement: string;
}) {
  const [state, submit, pending] = useActionState(createShiftSeriesAction, {});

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
      {sourceTask && (
        <>
          <input type="hidden" name="sourceTaskId" value={sourceTask.id} />
          <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
            Starting from the task <span className="font-medium text-[var(--text)]">{sourceTask.title}</span>. Its details
            are filled in below, and the task itself isn&rsquo;t changed.
          </p>
        </>
      )}
      <Field
        id="cycleId"
        label="Where does it belong?"
        hint="Anyone can add a series to an event whose sign-ups haven't opened yet. After that, additions are proposals its shift manager confirms. Standing series are added by the standing shift manager."
      >
        <select name="cycleId" defaultValue={defaultPlacement} className={INPUT}>
          {placements.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </Field>
      <Field id="title" label="Title">
        <input type="text" name="title" required defaultValue={sourceTask?.title} className={INPUT} />
      </Field>
      <Field id="description" label="Description" optional>
        <textarea name="description" rows={3} defaultValue={sourceTask?.description ?? ""} className={INPUT} />
      </Field>
      <Field id="branchId" label="Branch" optional>
        <select name="branchId" defaultValue={sourceTask?.branchId ?? ""} className={INPUT}>
          <option value="">No branch</option>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </Field>
      <Field
        id="defaultCapacity"
        label="How many people does each shift need?"
        hint="The default for each shift. A single shift can differ."
      >
        <input
          type="number"
          name="defaultCapacity"
          min={1}
          required
          defaultValue={sourceTask?.capacity ?? 1}
          className={`${INPUT} w-24`}
        />
      </Field>
      <Field id="tags" label="Tags" optional hint="Separated by commas. People can filter the shifts by them.">
        <input type="text" name="tags" placeholder="cooking, tidying, groceries" className={INPUT} />
      </Field>
      <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
        Once it&rsquo;s added, the shift manager sets the dates and times people can sign up for.
      </p>

      {state.error && (
        <div role="alert">
          <Banner tone="danger">{state.error}</Banner>
        </div>
      )}

      <FormActions cancelHref={sourceTask ? `/tasks/${sourceTask.id}` : "/shifts"}>
        <button type="submit" disabled={pending} className={BUTTON_PRIMARY}>
          {pending ? "Adding…" : "Add series"}
        </button>
      </FormActions>
    </form>
  );
}
