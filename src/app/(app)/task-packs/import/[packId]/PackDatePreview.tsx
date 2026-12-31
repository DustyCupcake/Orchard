"use client";

import { useCallback, useState } from "react";
import DatePreview from "@/components/DatePreview";
import { INPUT, LABEL } from "@/components/ui/kit";
import { previewPackAction } from "./actions";

// An import doesn't take dates, so these are the preview's own: they are
// outside the form and are never saved.
export default function PackDatePreview({
  packId,
  initialStart,
  initialEnd,
}: {
  packId: string;
  initialStart: string;
  initialEnd: string;
}) {
  const [startDate, setStartDate] = useState(initialStart);
  const [endDate, setEndDate] = useState(initialEnd);
  const load = useCallback((start: string, end: string) => previewPackAction(packId, start, end), [packId]);

  return (
    <DatePreview
      load={load}
      startDate={startDate}
      endDate={endDate}
      blocked={
        !startDate && !endDate
          ? "Add a date to see where the phases and task dates land."
          : startDate && endDate && endDate < startDate
            ? "The end date is before the start date."
            : null
      }
    >
      <p className="mb-3 text-[length:var(--text-meta)] text-[var(--text-muted)]">
        Try dates here. They aren&rsquo;t saved: set the event&rsquo;s dates in its settings once it is created.
      </p>
      {/* Drawn twice (phone and desktop), so the labels wrap their inputs rather than using ids. */}
      <div className="mb-4 flex flex-wrap gap-4">
        <label className="flex flex-col gap-1">
          <span className={LABEL}>Start date</span>
          <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={INPUT} />
        </label>
        <label className="flex flex-col gap-1">
          <span className={LABEL}>End date</span>
          <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className={INPUT} />
        </label>
      </div>
    </DatePreview>
  );
}
