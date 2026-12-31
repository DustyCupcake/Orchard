"use client";

import { startTransition, useActionState } from "react";
import DateModeField from "@/components/DateModeField";
import { Field, FormActions } from "@/components/ui/Form";
import { Banner, BUTTON_PRIMARY, INPUT } from "@/components/ui/kit";
import SelectField from "@/components/ui/SelectField";
import type { ScreenFormState } from "../../participation/actions";

type Boundary = { type: string | null; date: string | null };

/** Adding a phase, and changing one's dates and pinned module. A phase keeps the name it was given. */
export default function PhaseForm({
  action,
  hidden,
  phase,
  modules,
  relativeAllowed,
  cancelHref,
  submitLabel,
}: {
  action: (prev: ScreenFormState, formData: FormData) => Promise<ScreenFormState>;
  hidden: Record<string, string>;
  phase?: { start: Boundary; end: Boundary; highlightModuleKey: string | null };
  modules: { key: string; label: string }[];
  /** Whether the event has a date for a phase to be placed against. */
  relativeAllowed: boolean;
  cancelHref: string;
  submitLabel: string;
}) {
  const [state, submit, pending] = useActionState(action, {});
  const boundary = (prefix: "start" | "end") => {
    const saved = phase?.[prefix];
    return (
      <DateModeField
        legend={prefix === "start" ? "Start" : "End"}
        fieldNames={{
          mode: `${prefix}Mode`,
          date: `${prefix}Date`,
          parentType: `${prefix}ParentType`,
          phaseId: `${prefix}PhaseId`,
        }}
        mode={saved ? (saved.type === "relative" ? "relative" : "absolute") : undefined}
        date={saved?.date}
        relativeAllowed={relativeAllowed}
        defaultMode={relativeAllowed ? "relative" : "absolute"}
        relativeHint="Dates inside the event move proportionally; dates outside move by whole days from the nearest edge."
      />
    );
  };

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
      {!phase && (
        <Field id="name" label="Name">
          <input type="text" name="name" required className={INPUT} />
        </Field>
      )}
      {boundary("start")}
      {boundary("end")}
      {phase && (
        <Field
          id="highlightModuleKey"
          label="Pinned module"
          optional
          hint="Pinned in the menu for everyone coming, while this phase is current."
        >
          <SelectField name="highlightModuleKey" defaultValue={phase.highlightModuleKey ?? ""} className={INPUT}>
            <option value="">None</option>
            {modules.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </SelectField>
        </Field>
      )}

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
