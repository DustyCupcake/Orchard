"use client";

import { startTransition, useActionState } from "react";
import { Field, FormActions } from "@/components/ui/Form";
import { Banner, BUTTON_PRIMARY, INPUT } from "@/components/ui/kit";
import type { EventSlot } from "@/lib/event-scheduling/crud";
import AvailabilityGrid from "./AvailabilityGrid";
import type { ProposalFormState } from "./actions";
import type { PaintGrid } from "./paint-grid";

/** Proposing a session, and changing a proposal that is still open. */
export default function ProposalForm({
  action,
  hidden,
  grid,
  initial,
  submitLabel,
}: {
  action: (prev: ProposalFormState, formData: FormData) => Promise<ProposalFormState>;
  hidden: Record<string, string>;
  grid: PaintGrid | null;
  initial?: {
    host: string;
    title: string;
    description: string | null;
    spaceNeeds: string | null;
    windows: EventSlot[];
    durationMinutes: number;
  };
  submitLabel: string;
}) {
  const [state, submit, pending] = useActionState(action, {});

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
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <Field id="title" label="Title">
        <input type="text" name="title" required defaultValue={initial?.title} className={INPUT} />
      </Field>
      <Field id="host" label="Host" hint="Who runs it. It can be someone other than you.">
        <input type="text" name="host" required defaultValue={initial?.host} className={INPUT} />
      </Field>
      <Field id="description" label="Description" optional>
        <textarea name="description" rows={3} defaultValue={initial?.description ?? ""} className={INPUT} />
      </Field>
      <Field id="spaceNeeds" label="Space needed" optional>
        <input type="text" name="spaceNeeds" defaultValue={initial?.spaceNeeds ?? ""} className={INPUT} />
      </Field>
      {grid ? (
        <AvailabilityGrid
          rangeStart={grid.start}
          rangeEnd={grid.end}
          dayHeadings={grid.dayHeadings}
          timeZone={grid.timeZone}
          initialWindows={initial?.windows ?? []}
          initialDurationMinutes={initial?.durationMinutes ?? 0}
        />
      ) : (
        <Banner tone="warning">
          This event has no dates yet, so there&rsquo;s nothing to paint availability against. A session can be proposed
          once its dates are set.
        </Banner>
      )}

      {state.error && (
        <div role="alert">
          <Banner tone="danger">{state.error}</Banner>
        </div>
      )}

      <FormActions cancelHref="/schedule">
        <button type="submit" disabled={!grid || pending} className={BUTTON_PRIMARY}>
          {pending ? "Saving…" : submitLabel}
        </button>
      </FormActions>
    </form>
  );
}
