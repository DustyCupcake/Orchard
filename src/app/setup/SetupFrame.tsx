import Link from "next/link";
import { CheckCircle, Circle, DotOutline } from "@phosphor-icons/react/dist/ssr";
import type { FoundingSetup } from "@/lib/founding-setup";
import { Banner } from "@/components/ui/kit";
import FocusHeading from "../getting-started/FocusHeading";

// The founding setup's page frame, the same shape as the getting-started
// walkthrough's (src/app/getting-started/WalkthroughFrame.tsx): a header with
// the way out, the computed step list beside the step (folded above it on a
// phone), and the step itself. Each step is its own server-rendered page, so
// it works without JavaScript and the back button means something.

export type SetupCurrent = FoundingSetup["steps"][number]["key"] | "review" | "overview";

function StepList({ setup, current }: { setup: FoundingSetup; current: SetupCurrent }) {
  return (
    <ol className="flex flex-col gap-0.5">
      {setup.steps.map((step) => {
        const isCurrent = step.key === current;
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
      <li>
        <Link
          href="/setup/review"
          aria-current={current === "review" ? "step" : undefined}
          className={`flex min-h-11 items-start gap-3 rounded-[var(--radius-md)] px-3 py-2 no-underline ${
            current === "review"
              ? "border border-[var(--accent-1-border)] bg-[var(--accent-1-soft)]"
              : "border border-transparent hover:bg-[var(--surface-sunken)]"
          }`}
        >
          <Circle size={22} className="mt-0.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
          <span className="flex min-w-0 flex-col">
            <span className={`text-[length:var(--text-body)] text-[var(--text)] ${current === "review" ? "font-semibold" : "font-medium"}`}>
              Review the defaults
            </span>
            <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Nothing to answer</span>
          </span>
        </Link>
      </li>
    </ol>
  );
}

function Progress({ setup, id }: { setup: FoundingSetup; id: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[length:var(--text-body)] font-medium text-[var(--text)]">
        {setup.doneCount} of {setup.totalCount} done
      </label>
      <progress id={id} value={setup.doneCount} max={setup.totalCount} className="progress-accent h-2 w-full">
        {setup.doneCount} of {setup.totalCount}
      </progress>
    </div>
  );
}

export default function SetupFrame({
  setup,
  current,
  communityName,
  title,
  intro,
  saved,
  error,
  children,
}: {
  setup: FoundingSetup;
  current: SetupCurrent;
  communityName: string;
  title: string;
  intro?: React.ReactNode;
  saved?: string | null;
  error?: string | null;
  children: React.ReactNode;
}) {
  const index = setup.steps.findIndex((s) => s.key === current);
  const stepLine = index >= 0 ? `Step ${index + 1} of ${setup.totalCount}` : null;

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
        <div className="md:hidden">
          <Progress setup={setup} id="setup-progress-narrow" />
          <details className="mt-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)]">
            <summary className="flex min-h-11 cursor-pointer items-center px-3 text-[length:var(--text-body)] font-medium text-[var(--text)]">
              All steps
            </summary>
            <nav aria-label="Community setup steps" className="px-1 pb-2">
              <StepList setup={setup} current={current} />
            </nav>
          </details>
        </div>

        <nav aria-label="Community setup steps" className="hidden w-[300px] shrink-0 flex-col gap-4 md:flex">
          <span className="text-[length:var(--text-meta)] font-medium uppercase tracking-wide text-[var(--text-muted)]">Community setup</span>
          <Progress setup={setup} id="setup-progress-wide" />
          <StepList setup={setup} current={current} />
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
