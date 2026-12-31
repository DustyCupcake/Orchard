"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { ClonePreview } from "@/lib/cycles";
import { ClonePreviewGrid, ClonePreviewList } from "./ClonePreview";
import SegmentedControl from "./ui/SegmentedControl";
import { CARD } from "./ui/kit";

export type DatePreviewResult = { preview: ClonePreview | null } | { error: string };

const PREVIEW_DELAY_MS = 300;

/**
 * The right-hand pane of a create form that has dates to show
 * (docs/ui-guidelines.md §5): where a copy's or a pack's phases and task dates
 * land, following the inputs. Under the form behind a disclosure on a phone.
 */
export default function DatePreview({
  load,
  startDate,
  endDate,
  blocked,
  children,
}: {
  /** A server action. Pass the same function on every render. */
  load: (startDate: string, endDate: string) => Promise<DatePreviewResult>;
  startDate: string;
  endDate: string;
  /** Why there is nothing to show for these inputs, instead of loading. */
  blocked: string | null;
  /** The preview's own inputs, for a form that has no date fields to follow. */
  children?: ReactNode;
}) {
  const [view, setView] = useState<"grid" | "list">("grid");
  const [loaded, setLoaded] = useState<{ key: string; result: DatePreviewResult } | null>(null);
  const wanted = blocked === null ? `${startDate}/${endDate}` : null;

  useEffect(() => {
    if (!wanted) return;
    let current = true;
    const timer = setTimeout(async () => {
      let result: DatePreviewResult;
      try {
        result = await load(startDate, endDate);
      } catch {
        result = { error: "The preview didn't load. You can still create the event." };
      }
      if (current) setLoaded({ key: wanted, result });
    }, PREVIEW_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [load, wanted, startDate, endDate]);

  let body: ReactNode;
  if (blocked !== null) body = <Note>{blocked}</Note>;
  else if (!loaded) body = <Note>Loading the preview…</Note>;
  else if ("error" in loaded.result) body = <Note>{loaded.result.error}</Note>;
  else if (loaded.result.preview) {
    const preview = loaded.result.preview;
    body = (
      <div aria-busy={loaded.key !== wanted} className={loaded.key !== wanted ? "opacity-60" : undefined}>
        {view === "list" ? <ClonePreviewList preview={preview} /> : <ClonePreviewGrid preview={preview} />}
      </div>
    );
  }

  const content = (
    <>
      {children}
      {blocked === null && (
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

function Note({ children }: { children: ReactNode }) {
  return <p className="mt-3 text-[length:var(--text-body)] text-[var(--text-muted)]">{children}</p>;
}
