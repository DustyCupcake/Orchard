"use client";

import { startTransition, useActionState, useState } from "react";
import DateModeField, { type DateFieldBase } from "@/components/DateModeField";
import { Field, Fieldset, FormActions } from "@/components/ui/Form";
import { Banner, BUTTON_PRIMARY, INPUT, RadioField } from "@/components/ui/kit";
import SelectField from "@/components/ui/SelectField";
import { createCalendarEventAction, updateCalendarEventAction } from "./actions";

type ShareTarget = "personal" | "branch" | "community";

export type EditableEntry = {
  id: string;
  title: string;
  description: string | null;
  cycleId: string | null;
  dateType: "absolute" | "relative";
  date: string | null;
  shareTarget: ShareTarget;
  sharedBranchId: string | null;
};

// A calendar entry has no phase to be relative to, so DateModeField gets no
// `phases` and only offers Absolute and event-relative.
const DATE_FIELD_NAMES: Record<DateFieldBase, string> = {
  mode: "dateMode",
  date: "date",
  parentType: "parentType",
  phaseId: "phaseId",
};

/** Both /calendar/new and /calendar/[id]/edit; `entry` is the one being edited. */
export default function CalendarEntryForm({
  entry,
  events,
  branches,
  from,
  cancelHref,
}: {
  entry?: EditableEntry;
  events: { id: string; name: string; hasDates: boolean }[];
  branches: { id: string; name: string }[];
  from: string;
  cancelHref: string;
}) {
  const [state, submit, pending] = useActionState(entry ? updateCalendarEventAction : createCalendarEventAction, {});
  const [shareTarget, setShareTarget] = useState<ShareTarget>(entry?.shareTarget ?? "personal");

  return (
    // Submitted by hand: React resets an uncontrolled form once its action
    // returns, which would lose what was typed on a refusal.
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => submit(data));
      }}
    >
      <input type="hidden" name="from" value={from} />
      {entry && <input type="hidden" name="eventId" value={entry.id} />}

      <Fieldset legend="What">
        <Field id="title" label="Title">
          <input type="text" name="title" required defaultValue={entry?.title} className={INPUT} />
        </Field>
        <Field id="description" label="Description" optional>
          <textarea name="description" rows={3} defaultValue={entry?.description ?? ""} className={INPUT} />
        </Field>
      </Fieldset>

      <Fieldset legend="When">
        {events.length > 0 && (
          <Field id="cycleId" label="Event" optional>
            <SelectField name="cycleId" defaultValue={entry?.cycleId ?? ""} className={INPUT}>
              <option value="">Not linked to an event</option>
              {events.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </SelectField>
          </Field>
        )}
        <DateModeField
          legend="Date"
          fieldNames={DATE_FIELD_NAMES}
          mode={entry?.dateType}
          date={entry?.date}
          relativeAllowed={Boolean(entry?.cycleId) || events.some((e) => e.hasDates)}
          defaultMode="absolute"
          relativeHint="A calendar entry linked to an event moves proportionally with that event; outside dates move by whole days from the nearest edge."
        />
      </Fieldset>

      <div className="mt-8 flex flex-col gap-4">
        <RadioField
          legend="Share with"
          name="shareTarget"
          value={shareTarget}
          onChange={(v) => setShareTarget(v as ShareTarget)}
          options={[
            { value: "personal", label: "Just you" },
            {
              value: "branch",
              label: "A branch",
              hint: entry ? undefined : "Invites everyone holding a task in it now.",
            },
            { value: "community", label: "The whole community", hint: entry ? undefined : "Invites every member." },
          ]}
        />
        {shareTarget === "branch" && (
          <Field id="sharedBranchId" label="Branch">
            <SelectField name="sharedBranchId" required defaultValue={entry?.sharedBranchId ?? ""} className={INPUT}>
              <option value="">Pick a branch</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </SelectField>
          </Field>
        )}
      </div>

      {state.error && (
        <div role="alert" className="mt-8">
          <Banner tone="danger">{state.error}</Banner>
        </div>
      )}

      <FormActions cancelHref={cancelHref}>
        <button type="submit" disabled={pending} className={BUTTON_PRIMARY}>
          {pending ? "Saving…" : entry ? "Save changes" : "Create entry"}
        </button>
      </FormActions>
    </form>
  );
}
