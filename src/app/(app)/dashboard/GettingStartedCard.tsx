import Link from "next/link";
import { CheckCircle, Circle } from "@phosphor-icons/react/dist/ssr";
import type { GettingStarted } from "@/lib/getting-started";
import { BUTTON_PRIMARY, BUTTON_SECONDARY } from "@/components/ui/kit";

// The full getting-started checklist, at the top of the Dashboard
// (docs/plans/getting-started-plan.md §4). The sidebar's progress box links
// here. Rendered only while something is left; there is no dismiss button,
// on purpose (D2) — it goes when the last step is done.
//
// Accessibility: each group is an <ol> under its own heading; a step's state
// is text ("Done" / "To do"), never the icon alone; progress is a native
// <progress> with a visible label. Only the *first* unfinished step gets the
// primary button, so there is one obvious next thing and the rest are
// secondary (the design conventions' one-primary-per-surface rule).

function formatRange(start: string | null, end: string | null) {
  if (!start) return null;
  const fmt = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
  return end && end !== start ? `${fmt(start)} – ${fmt(end)}` : fmt(start);
}

export default function GettingStartedCard({ gettingStarted }: { gettingStarted: GettingStarted }) {
  const { groups, doneCount, totalCount, next } = gettingStarted;
  if (!next) return null;
  const left = totalCount - doneCount;

  return (
    <section
      id="getting-started"
      aria-labelledby="getting-started-heading"
      className="mt-6 scroll-mt-20 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-5 md:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="getting-started-heading" className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">
            Getting started
          </h2>
          <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
            {left === 1 ? "One thing left." : `${left} things left.`} This stays here until they&rsquo;re done.
          </p>
        </div>
        <div className="flex w-44 shrink-0 flex-col gap-1.5">
          <label htmlFor="getting-started-progress" className="text-[length:var(--text-meta)] font-medium text-[var(--text)]">
            {doneCount} of {totalCount} done
          </label>
          <progress
            id="getting-started-progress"
            value={doneCount}
            max={totalCount}
            className="h-2 w-full progress-accent"
          >
            {doneCount} of {totalCount}
          </progress>
        </div>
      </div>

      {groups.map((group) => {
        const dates = formatRange(group.startDate, group.endDate);
        const headingId = `getting-started-${group.key}`;
        // A finished group folds to one line, so a returning member's list
        // for a new event isn't buried under last time's ticks.
        if (group.steps.every((s) => s.done)) {
          return (
            <div key={group.key} className="mt-5 flex items-center gap-3">
              <CheckCircle size={20} weight="fill" className="shrink-0 text-[var(--success)]" aria-hidden="true" />
              <h3 className="text-[length:var(--text-heading)] font-semibold text-[var(--text)]">
                {group.title}
                <span className="ml-2 font-[family-name:var(--font-body)] text-[length:var(--text-meta)] font-medium text-[var(--success)]">
                  All done
                </span>
              </h3>
            </div>
          );
        }
        return (
          <div key={group.key} className="mt-5">
            <h3 id={headingId} className="text-[length:var(--text-heading)] font-semibold text-[var(--text)]">
              {group.title}
              {dates && <span className="ml-2 font-normal text-[var(--text-muted)] font-[family-name:var(--font-body)] text-[length:var(--text-meta)]">{dates}</span>}
            </h3>
            <ol aria-labelledby={headingId} className="mt-1">
              {group.steps.map((step) => {
                const isNext = next.key === step.key && next.groupTitle === group.title;
                return (
                  <li
                    key={step.key}
                    className="flex flex-wrap items-center gap-3 border-t border-[var(--border)] py-3 first:border-t-0 sm:flex-nowrap"
                  >
                    {step.done ? (
                      <CheckCircle size={24} weight="fill" className="shrink-0 text-[var(--success)]" aria-hidden="true" />
                    ) : (
                      <Circle size={24} className="shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-[length:var(--text-body)] font-semibold text-[var(--text)]">
                        {step.title}
                        <span className="sr-only">{step.done ? " — done" : " — to do"}</span>
                      </div>
                      {step.detail && (
                        <div className="text-[length:var(--text-meta)] text-[var(--text-muted)]">{step.detail}</div>
                      )}
                    </div>
                    {step.done ? (
                      <span className="text-[length:var(--text-meta)] font-medium text-[var(--success)]" aria-hidden="true">
                        Done
                      </span>
                    ) : (
                      <Link
                        href={step.href}
                        className={`${isNext ? BUTTON_PRIMARY : BUTTON_SECONDARY} min-h-11 inline-flex items-center`}
                        aria-label={`${step.actionLabel}: ${step.title}${group.cycleId ? `, ${group.title}` : ""}`}
                      >
                        {step.actionLabel}
                      </Link>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>
        );
      })}
    </section>
  );
}
