"use client";

import { useState } from "react";
import { INPUT } from "@/components/ui/kit";
import type { InfoPageChoice } from "@/lib/public-site/info-page";

const OTHER = "other";

/**
 * The page for before an interview (community-voice plan, step I1): one of the
 * site's extra pages, or an address of the community's own. `id` and
 * `aria-describedby` come from the Field around it, and belong to the list.
 */
export function InfoPagePicker({
  choices,
  current,
  maxLength,
  ...field
}: {
  choices: InfoPageChoice[];
  current: string;
  maxLength: number;
  id?: string;
  "aria-describedby"?: string;
}) {
  const isPage = choices.some((c) => c.value === current);
  const [picked, setPicked] = useState(current === "" ? "" : isPage ? current : OTHER);
  const choice = choices.find((c) => c.value === picked);

  return (
    <div className="flex flex-col gap-2">
      <select {...field} name="interviewInfoPage" value={picked} onChange={(e) => setPicked(e.target.value)} className={INPUT}>
        <option value="">No page</option>
        {choices.length > 0 && (
          <optgroup label="The site's extra pages">
            {choices.map((c) => (
              <option key={c.value} value={c.value}>
                {c.title}
              </option>
            ))}
          </optgroup>
        )}
        <option value={OTHER}>Another web address…</option>
      </select>
      {picked === OTHER && (
        <input
          name="interviewInfoLink"
          aria-label="The web address"
          placeholder="https://"
          defaultValue={isPage ? "" : current}
          maxLength={maxLength}
          className={INPUT}
        />
      )}
      <p aria-live="polite" className="text-[length:var(--text-meta)] text-[var(--text-muted)] empty:hidden">
        {choice?.deleted
          ? "This page has been deleted, so nothing is linked to. Choose another."
          : choice?.problem
            ? `Left out for now: ${choice.problem}. The link appears by itself once the page can be opened.`
            : ""}
      </p>
    </div>
  );
}
