import Link from "next/link";
import { CheckCircle, Circle } from "@phosphor-icons/react/dist/ssr";
import { BUTTON_PRIMARY, CARD } from "@/components/ui/kit";
import SetupFrame from "./SetupFrame";
import { loadSetup } from "./context";

export const dynamic = "force-dynamic";

// The setup's front door (docs/plans/permissions-overhaul-plan.md §4.1): what
// is done and what is missing, with a way into each. Computed, so on an
// existing community it opens showing only what is missing.
export default async function SetupPage() {
  const { community, setup } = await loadSetup();
  const complete = setup.next === null;

  return (
    <SetupFrame
      setup={setup}
      current="overview"
      communityName={community.name}
      title={complete ? "Community setup is complete" : `Set up ${community.name}`}
      intro={
        complete ? (
          <p>Everything below is in place. You can still open any step to change it.</p>
        ) : (
          <p>
            A few short steps, and nothing here locks you in: every choice can be changed in Settings later. You can leave at any
            point and come back, and the list always shows what is still missing.
          </p>
        )
      }
    >
      <ol className="flex flex-col gap-3">
        {setup.steps.map((step) => (
          <li key={step.key} className={`${CARD} flex flex-wrap items-center justify-between gap-3`}>
            <div className="flex min-w-0 items-start gap-3">
              {step.done ? (
                <CheckCircle size={22} weight="fill" className="mt-0.5 shrink-0 text-[var(--success)]" aria-hidden="true" />
              ) : (
                <Circle size={22} className="mt-0.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
              )}
              <div className="flex min-w-0 flex-col">
                <h2 className="text-[length:var(--text-body)] font-semibold text-[var(--text)]">
                  {step.title}
                  <span className="sr-only">{step.done ? " (done)" : " (not done yet)"}</span>
                </h2>
                <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">{step.detail}</p>
              </div>
            </div>
            <Link href={step.href} className="flex min-h-11 items-center text-[length:var(--text-body)] text-[var(--accent-1)] hover:underline">
              {step.done ? "Review" : "Do this"}
              <span className="sr-only"> {step.title.toLowerCase()}</span>
            </Link>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-3">
        {setup.next ? (
          <Link href={setup.next.href} className={`${BUTTON_PRIMARY} no-underline`}>
            Next: {setup.next.title.toLowerCase()}
          </Link>
        ) : null}
        <Link href="/setup/review" className="flex min-h-11 items-center text-[length:var(--text-body)] text-[var(--accent-1)] hover:underline">
          Review the other defaults
        </Link>
      </div>
    </SetupFrame>
  );
}
