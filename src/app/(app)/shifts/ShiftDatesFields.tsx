"use client";

import { useEffect, useRef, useState } from "react";
import { BUTTON_GHOST, BUTTON_SECONDARY, INPUT, LABEL } from "@/components/ui/kit";

// "When?" for a set of shifts: certain days, every week, or not decided yet.
// Posts `mode` plus that mode's fields, read by datesFrom in ./actions.ts.
// Times are the venue's clock, and one that ends at or before it starts runs
// past midnight.

type Mode = "explicit" | "weekly" | "later";
type Row = { key: number; day: string; start: string; end: string };

const NO_ROWS: Row[] = [{ key: 0, day: "", start: "", end: "" }];

const DAYS = [
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
  { value: 0, label: "Sun" },
];

function dayAfter(day: string): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return "";
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export default function ShiftDatesFields({
  zone,
  allowLater = false,
  defaultMode = "explicit",
}: {
  /** The clock the times are typed on. */
  zone: string;
  /** Offers "Not decided yet", for shifts being added before their dates are known. */
  allowLater?: boolean;
  defaultMode?: "explicit" | "weekly";
}) {
  const ref = useRef<HTMLFieldSetElement>(null);
  const [mode, setMode] = useState<Mode>(defaultMode);
  const [rows, setRows] = useState<Row[]>(NO_ROWS);
  // React resets a form once its action is done. These rows live in state, so
  // they have to follow, or a dialog opened again would offer to add the same
  // dates twice.
  useEffect(() => {
    const form = ref.current?.form;
    const reset = () => {
      setRows(NO_ROWS);
      setMode(defaultMode);
    };
    form?.addEventListener("reset", reset);
    return () => form?.removeEventListener("reset", reset);
  }, [defaultMode]);
  const setRow = (key: number, patch: Partial<Row>) =>
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const modes: { value: Mode; label: string }[] = [
    { value: "explicit", label: "On certain days" },
    { value: "weekly", label: "Every week" },
    ...(allowLater ? [{ value: "later" as const, label: "Not decided yet" }] : []),
  ];

  return (
    <fieldset ref={ref} className="flex min-w-0 flex-col gap-3">
      <legend className="mb-1.5 text-[length:var(--text-body)] font-medium text-[var(--text)]">When?</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[length:var(--text-body)] text-[var(--text)]">
        {modes.map((m) => (
          <label key={m.value} className="flex items-center gap-1.5">
            <input type="radio" name="mode" value={m.value} checked={mode === m.value} onChange={() => setMode(m.value)} />
            {m.label}
          </label>
        ))}
      </div>

      {mode === "explicit" && (
        <div className="flex flex-col gap-3">
          {rows.map((r, i) => (
            <div key={r.key} role="group" aria-label={`Shift ${i + 1}`} className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1">
                <span className={LABEL}>Day</span>
                <input type="date" name="slotDay" required value={r.day} onChange={(e) => setRow(r.key, { day: e.target.value })} className={`${INPUT} w-fit`} />
              </label>
              <label className="flex flex-col gap-1">
                <span className={LABEL}>Starts</span>
                <input type="time" name="slotStart" required value={r.start} onChange={(e) => setRow(r.key, { start: e.target.value })} className={`${INPUT} w-fit`} />
              </label>
              <label className="flex flex-col gap-1">
                <span className={LABEL}>Ends</span>
                <input type="time" name="slotEnd" required value={r.end} onChange={(e) => setRow(r.key, { end: e.target.value })} className={`${INPUT} w-fit`} />
              </label>
              {rows.length > 1 && (
                <button type="button" className={BUTTON_GHOST} onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}>
                  Remove<span className="sr-only"> shift {i + 1}</span>
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            className={`${BUTTON_SECONDARY} w-fit`}
            onClick={() =>
              setRows((all) => {
                const last = all[all.length - 1];
                return [...all, { ...last, key: last.key + 1, day: dayAfter(last.day) }];
              })
            }
          >
            Add another
          </button>
        </div>
      )}

      {mode === "weekly" && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-x-3 gap-y-1.5 text-[length:var(--text-body)] text-[var(--text)]" role="group" aria-label="Days of the week">
            {DAYS.map((d) => (
              <label key={d.value} className="flex items-center gap-1">
                <input type="checkbox" name="daysOfWeek" value={d.value} /> {d.label}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Starts</span>
              <input type="time" name="startTime" required className={`${INPUT} w-fit`} />
            </label>
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Ends</span>
              <input type="time" name="endTime" required className={`${INPUT} w-fit`} />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <label className="flex flex-col gap-1">
              <span className={LABEL}>First day</span>
              <input type="date" name="startDate" required className={`${INPUT} w-fit`} />
            </label>
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Last day</span>
              <input type="date" name="endDate" required className={`${INPUT} w-fit`} />
            </label>
          </div>
        </div>
      )}

      <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
        {mode === "later"
          ? "Nobody can see or sign up for these until dates are added."
          : `Times are in ${zone}. A shift that ends earlier than it starts runs past midnight.`}
      </p>
    </fieldset>
  );
}
