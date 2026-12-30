"use client";

import Link from "next/link";
import { startTransition, useActionState, useEffect, useState } from "react";
import { ClonePreviewGrid, ClonePreviewList } from "@/components/ClonePreview";
import { Field, Fieldset, FormActions } from "@/components/ui/Form";
import SegmentedControl from "@/components/ui/SegmentedControl";
import { Banner, BUTTON_PRIMARY, CARD, CheckField, INPUT, RadioField } from "@/components/ui/kit";
import { createEventAction, previewCopyAction, type NewEventState, type PreviewResult } from "./actions";

type Source = "clone_previous" | "blank";
type EventTypeOption = { id: string; name: string; pack: { id: string; name: string } | null };

const PREVIEW_DELAY_MS = 300;

export default function NewEventForm({
  previousEventName,
  openEventName,
  eventTypes,
}: {
  /** The most recent event, the only one a copy can be made of. */
  previousEventName: string | null;
  openEventName: string | null;
  eventTypes: EventTypeOption[];
}) {
  const [state, submit, pending] = useActionState<NewEventState, FormData>(createEventAction, {});
  const [name, setName] = useState("");
  const [typeId, setTypeId] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [source, setSource] = useState<Source>(previousEventName ? "clone_previous" : "blank");

  const pack = eventTypes.find((t) => t.id === typeId)?.pack ?? null;
  const endBeforeStart = Boolean(startDate && endDate && endDate < startDate);

  const packParams = new URLSearchParams({ cycleTypeId: typeId });
  if (name.trim()) packParams.set("cycleName", name.trim());
  if (startDate) packParams.set("previewStart", startDate);
  if (endDate) packParams.set("previewEnd", endDate);

  return (
    <div className={previousEventName ? "grid gap-8 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)] lg:gap-12" : "max-w-[420px]"}>
      {/* Submitted by hand: React resets a form once its action returns, which
          would undo the choices after a refused submit. */}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          startTransition(() => submit(data));
        }}
      >
        <Fieldset legend="Basics">
          <Field id="name" label="Name">
            <input type="text" name="name" required value={name} onChange={(e) => setName(e.target.value)} className={INPUT} />
          </Field>
          {eventTypes.length > 0 && (
            <Field id="cycleTypeId" label="Event type" optional>
              <select name="cycleTypeId" value={typeId} onChange={(e) => setTypeId(e.target.value)} className={INPUT}>
                <option value="">No event type</option>
                {eventTypes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </Fieldset>

        <Fieldset legend="When">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="startDate" label="Start date" optional>
              <input type="date" name="startDate" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={INPUT} />
            </Field>
            <Field
              id="endDate"
              label="End date"
              optional
              error={endBeforeStart ? "The end date is before the start date." : undefined}
            >
              <input type="date" name="endDate" value={endDate} onChange={(e) => setEndDate(e.target.value)} className={INPUT} />
            </Field>
          </div>
        </Fieldset>

        {previousEventName ? (
          <div className="mt-8">
            <RadioField
              legend="Start from"
              name="source"
              value={source}
              onChange={(v) => setSource(v as Source)}
              options={[
                {
                  value: "clone_previous",
                  label: <>A copy of &ldquo;{previousEventName}&rdquo;</>,
                  hint: startDate
                    ? "Your most recent event: its phases, tasks and shifts."
                    : "Your most recent event: its phases, tasks and shifts. Shifts get their times once the event has a start date.",
                },
                { value: "blank", label: "Blank", hint: "No phases or shifts yet." },
              ]}
            />
          </div>
        ) : (
          <input type="hidden" name="source" value="blank" />
        )}

        {pack && (
          <p className="mt-4 text-[length:var(--text-body)] text-[var(--text-muted)]">
            This type has a saved pack.{" "}
            <Link
              href={`/task-packs/import/${pack.id}?${packParams}`}
              className="font-medium text-[var(--accent-1)] hover:underline"
            >
              Start from &ldquo;{pack.name}&rdquo; instead
            </Link>
            . You set the dates after creating it.
          </p>
        )}

        {(openEventName || state.needsConfirm) && (
          <div className="mt-8">
            <Banner tone="warning">
              {openEventName ? <>&ldquo;{openEventName}&rdquo; is already open.</> : "Another event is already open."} Starting
              this one won&rsquo;t close it.
            </Banner>
            <CheckField label="Start this event as well" name="confirmed" />
            {state.needsConfirm && (
              <p role="alert" className="mt-1.5 text-[length:var(--text-meta)] text-[var(--danger)]">
                {state.needsConfirm}
              </p>
            )}
          </div>
        )}

        {state.error && (
          <div role="alert" className="mt-8">
            <Banner tone="danger">{state.error}</Banner>
          </div>
        )}

        <FormActions cancelHref="/manage-events">
          <button type="submit" disabled={pending || endBeforeStart} className={BUTTON_PRIMARY}>
            {pending ? "Creating…" : "Create event"}
          </button>
        </FormActions>
      </form>

      {previousEventName && (
        <CopyPreview copying={source === "clone_previous"} startDate={startDate} endDate={endDate} endBeforeStart={endBeforeStart} />
      )}
    </div>
  );
}

function CopyPreview({
  copying,
  startDate,
  endDate,
  endBeforeStart,
}: {
  copying: boolean;
  startDate: string;
  endDate: string;
  endBeforeStart: boolean;
}) {
  const [view, setView] = useState<"grid" | "list">("grid");
  const [loaded, setLoaded] = useState<{ key: string; result: PreviewResult } | null>(null);

  // A copy only places its phases once it has a start date, so there is
  // nothing true to show before then.
  const wanted = copying && startDate && !endBeforeStart ? `${startDate}/${endDate}` : null;

  useEffect(() => {
    if (!wanted) return;
    let current = true;
    const timer = setTimeout(async () => {
      let result: PreviewResult;
      try {
        result = await previewCopyAction(startDate, endDate);
      } catch {
        result = { error: "The preview didn't load. You can still create the event." };
      }
      if (current) setLoaded({ key: wanted, result });
    }, PREVIEW_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [wanted, startDate, endDate]);

  let body: React.ReactNode;
  if (!copying) {
    body = <PreviewNote>A blank event has no dates to show yet.</PreviewNote>;
  } else if (!wanted) {
    body = (
      <PreviewNote>
        {endBeforeStart ? "Fix the dates to see the preview." : "Add a start date to see where the phases and task dates land."}
      </PreviewNote>
    );
  } else if (!loaded) {
    body = <PreviewNote>Loading the preview…</PreviewNote>;
  } else if ("error" in loaded.result) {
    body = <PreviewNote>{loaded.result.error}</PreviewNote>;
  } else if (loaded.result.preview) {
    const preview = loaded.result.preview;
    body = (
      <div aria-busy={loaded.key !== wanted} className={loaded.key !== wanted ? "opacity-60" : undefined}>
        {view === "list" ? <ClonePreviewList preview={preview} /> : <ClonePreviewGrid preview={preview} />}
      </div>
    );
  }

  const content = (
    <>
      {copying && (
        <SegmentedControl
          size="sm"
          value={view}
          onChange={setView}
          options={[
            { value: "grid", label: "Calendar" },
            { value: "list", label: "List" },
          ]}
        />
      )}
      {body}
    </>
  );

  return (
    <>
      <details className={`${CARD} lg:hidden`}>
        <summary className="cursor-pointer text-[length:var(--text-body)] font-medium text-[var(--accent-1)]">Preview</summary>
        <div className="mt-3">{content}</div>
      </details>
      <section aria-label="Preview" className="hidden lg:block">
        <div className={`${CARD} sticky top-6 max-h-[calc(100vh-3rem)] overflow-y-auto`}>
          <h2 className="mb-3 text-[length:var(--text-heading)] font-semibold text-[var(--text)]">Preview</h2>
          {content}
        </div>
      </section>
    </>
  );
}

function PreviewNote({ children }: { children: React.ReactNode }) {
  return <p className="mt-3 text-[length:var(--text-body)] text-[var(--text-muted)]">{children}</p>;
}
