import Link from "next/link";
import { CheckCircle, Circle, DotOutline } from "@phosphor-icons/react/dist/ssr";
import { flattenSteps, type GettingStarted, type GettingStartedStepKey } from "@/lib/getting-started";
import { Banner } from "@/components/ui/kit";
import FocusHeading from "./FocusHeading";

// The walkthrough's page frame (docs/plans/getting-started-plan.md §3, mock-ups
// 1, 2 and 4): a header with the way out, the step list with progress beside
// the step on a wide screen and folded above it on a phone, and the step
// itself. Each step is its own server-rendered page, so it works without
// JavaScript and the back button means something.

type Current = { key: GettingStartedStepKey; cycleId: string | null } | null;

function StepList({ gs, current }: { gs: GettingStarted; current: Current }) {
  return (
    <ol className="flex flex-col gap-1">
      {gs.groups.map((group) => (
        <li key={group.key} className="mt-2 first:mt-0">
          <span className="block px-3 pb-1 text-[length:var(--text-micro)] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            {group.title}
          </span>
          <ol className="flex flex-col gap-0.5">
            {group.steps.map((step) => {
              const isCurrent = current?.key === step.key && current.cycleId === group.cycleId;
              const state = step.done ? "Done" : isCurrent ? "You are here" : "Not done yet";
              return (
                <li key={step.key}>
                  <Link
                    href={step.href}
                    aria-current={isCurrent ? "step" : undefined}
                    className={`flex min-h-11 items-start gap-3 rounded-[var(--radius-md)] px-3 py-2 no-underline ${
                      isCurrent
                        ? "border border-[var(--accent-1-border)] bg-[var(--accent-1-soft)]"
                        : "border border-transparent hover:bg-[var(--surface-sunken)]"
                    }`}
                  >
                    {step.done ? (
                      <CheckCircle size={22} weight="fill" className="mt-0.5 shrink-0 text-[var(--success)]" aria-hidden="true" />
                    ) : isCurrent ? (
                      <DotOutline size={22} weight="fill" className="mt-0.5 shrink-0 text-[var(--accent-1)]" aria-hidden="true" />
                    ) : (
                      <Circle size={22} className="mt-0.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                    )}
                    <span className="flex min-w-0 flex-col">
                      <span className={`text-[length:var(--text-body)] text-[var(--text)] ${isCurrent ? "font-semibold" : "font-medium"}`}>
                        {step.title}
                      </span>
                      <span
                        className={`text-[length:var(--text-meta)] ${
                          step.done ? "text-[var(--success)]" : isCurrent ? "text-[var(--accent-1)]" : "text-[var(--text-muted)]"
                        }`}
                      >
                        {state}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ol>
        </li>
      ))}
    </ol>
  );
}

function Progress({ gs, id }: { gs: GettingStarted; id: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[length:var(--text-body)] font-medium text-[var(--text)]">
        {gs.doneCount} of {gs.totalCount} done
      </label>
      <progress id={id} value={gs.doneCount} max={gs.totalCount} className="progress-accent h-2 w-full">
        {gs.doneCount} of {gs.totalCount}
      </progress>
    </div>
  );
}

export default function WalkthroughFrame({
  gs,
  current,
  communityName,
  kicker,
  title,
  intro,
  saved,
  error,
  children,
}: {
  gs: GettingStarted;
  current: Current;
  communityName: string;
  /** Overrides the "Step N of M" line, for pages that aren't a step. */
  kicker?: string;
  title: string;
  intro?: React.ReactNode;
  /** Confirmation of the step just saved, announced politely. */
  saved?: string | null;
  error?: string | null;
  children: React.ReactNode;
}) {
  const steps = flattenSteps(gs);
  const index = current ? steps.findIndex((s) => s.key === current.key && s.cycleId === current.cycleId) : -1;
  const stepLine = kicker ?? (index >= 0 ? `Step ${index + 1} of ${steps.length}` : null);

  return (
    <div className="min-h-screen bg-[var(--bg)]">
      <a
        href="#step"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-[var(--radius-md)] focus:bg-[var(--surface)] focus:px-4 focus:py-3 focus:font-semibold focus:text-[var(--accent-1)] focus:shadow-[var(--shadow-md)]"
      >
        Skip to the step
      </a>
      <header className="flex min-h-16 flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-4 md:px-8">
        <span className="font-[family-name:var(--font-display)] text-[length:var(--text-heading)] font-semibold text-[var(--text)]">
          {communityName}
        </span>
        <Link href="/dashboard" className="flex min-h-11 items-center text-[length:var(--text-body)] text-[var(--accent-1)] hover:underline">
          Go to the dashboard — finish later
        </Link>
      </header>

      <div className="mx-auto flex max-w-[1120px] flex-col gap-6 px-4 py-6 md:flex-row md:gap-12 md:px-8 md:py-10">
        {/* Phone: progress and a folded step list above the step. */}
        <div className="md:hidden">
          <Progress gs={gs} id="gs-progress-narrow" />
          <details className="mt-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)]">
            <summary className="flex min-h-11 cursor-pointer items-center px-3 text-[length:var(--text-body)] font-medium text-[var(--text)]">
              All steps
            </summary>
            <nav aria-label="Getting started steps" className="px-1 pb-2">
              <StepList gs={gs} current={current} />
            </nav>
          </details>
        </div>

        {/* Wide: the list beside the step. */}
        <nav aria-label="Getting started steps" className="hidden w-[300px] shrink-0 flex-col gap-4 md:flex">
          <span className="text-[length:var(--text-meta)] font-medium uppercase tracking-wide text-[var(--text-muted)]">Getting started</span>
          <Progress gs={gs} id="gs-progress-wide" />
          <StepList gs={gs} current={current} />
        </nav>

        <main id="step" className="flex min-w-0 max-w-[680px] flex-1 flex-col gap-5">
          <div className="flex flex-col gap-2">
            {stepLine && <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">{stepLine}</p>}
            <FocusHeading className="text-[length:var(--text-display)] font-semibold leading-tight text-[var(--text)]">
              {title}
            </FocusHeading>
            {intro && <div className="text-[length:var(--text-body)] text-[var(--text-muted)]">{intro}</div>}
          </div>
          <div role="status" aria-live="polite">
            {saved && <Banner tone="success">{saved}</Banner>}
          </div>
          {error && <Banner tone="danger">{error}</Banner>}
          {children}
        </main>
      </div>
    </div>
  );
}
