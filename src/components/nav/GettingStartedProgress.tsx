import Link from "next/link";
import { ListChecks } from "@phosphor-icons/react";
import type { NavContext } from "@/lib/nav";

type Progress = NonNullable<NavContext["gettingStarted"]>;

// The getting-started checklist's footprint on every page
// (docs/plans/getting-started-plan.md §4). Deliberately has no close button:
// it leaves when the last step is done and not before (D2). It never covers
// anything, though — a link in the sidebar, not a banner or an overlay.
//
// Progress is always said in words ("2 of 5 done"), with the bar alongside
// it; the bar alone would be colour carrying meaning. It links to the
// walkthrough, which resumes at the first unfinished step.

const HREF = "/getting-started";

function label(p: Progress) {
  return `Getting started: ${p.doneCount} of ${p.totalCount} done. Next: ${p.nextTitle}`;
}

/** The sidebar box (desktop and the mobile drawer). */
export function GettingStartedBox({ progress, collapsed }: { progress: Progress; collapsed: boolean }) {
  if (collapsed) {
    return (
      <Link
        href={HREF}
        aria-label={label(progress)}
        title={label(progress)}
        className="mx-2 mb-2 flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-[var(--radius-md)] border border-[var(--accent-1-border)] bg-[var(--accent-1-soft)] text-[var(--accent-1)]"
      >
        <ListChecks size={18} aria-hidden="true" />
        <span className="font-[family-name:var(--font-mono)] text-[length:var(--text-nano)]" aria-hidden="true">
          {progress.doneCount}/{progress.totalCount}
        </span>
      </Link>
    );
  }
  return (
    <Link
      href={HREF}
      className="mx-3 mb-3 flex flex-col gap-2 rounded-[var(--radius-md)] border border-[var(--accent-1-border)] bg-[var(--accent-1-soft)] p-3 text-[var(--text)] no-underline hover:bg-[var(--accent-1-softer)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-1)]"
    >
      <span className="flex items-center justify-between gap-2 text-[length:var(--text-meta)] font-semibold">
        <span className="flex items-center gap-1.5">
          <ListChecks size={16} aria-hidden="true" />
          Getting started
        </span>
        <span className="text-[var(--accent-1)]">
          {progress.doneCount} of {progress.totalCount} done
        </span>
      </span>
      <progress
        value={progress.doneCount}
        max={progress.totalCount}
        aria-hidden="true"
        className="h-1.5 w-full progress-accent"
      />
      <span className="text-[length:var(--text-meta)] text-[var(--accent-1)]">
        Next: {progress.nextTitle}
        {progress.nextGroupTitle !== "About you" && (
          <span className="text-[var(--text-muted)]"> · {progress.nextGroupTitle}</span>
        )}
      </span>
    </Link>
  );
}

/** The compact version in the phone's top bar, where the drawer is closed most of the time. */
export function GettingStartedTopBarLink({ progress }: { progress: Progress }) {
  return (
    <Link
      href={HREF}
      aria-label={label(progress)}
      className="ml-auto flex min-h-11 items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--accent-1-border)] bg-[var(--accent-1-soft)] px-3 text-[length:var(--text-meta)] font-semibold text-[var(--accent-1)] no-underline"
    >
      <ListChecks size={16} aria-hidden="true" />
      <span aria-hidden="true">
        {progress.doneCount} of {progress.totalCount}
      </span>
    </Link>
  );
}
