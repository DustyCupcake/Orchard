import Link from "next/link";
import { CheckCircle } from "@phosphor-icons/react/dist/ssr";
import { flattenSteps } from "@/lib/getting-started";
import { BUTTON_PRIMARY, BUTTON_SECONDARY, CARD } from "@/components/ui/kit";
import WalkthroughFrame from "../WalkthroughFrame";
import { loadWalkthrough, SAVED_MESSAGES } from "../context";

export const dynamic = "force-dynamic";

// The end of the walkthrough (docs/plans/getting-started-plan.md §3). All done:
// "You're all set", and the indicator has already gone. Something skipped:
// what's left, each with its link, and the reassurance that it waits on the
// dashboard.
export default async function DoneStepPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const { saved } = await searchParams;
  const { community, gs } = await loadWalkthrough();
  const left = flattenSteps(gs).filter((s) => !s.done);

  return (
    <WalkthroughFrame
      gs={gs}
      current={null}
      communityName={community.name}
      kicker={left.length === 0 ? "All done" : "Nearly there"}
      title={left.length === 0 ? "You're all set" : "That's the walkthrough"}
      intro={
        left.length === 0 ? (
          <p>Everything {community.name} needs from you right now is done. Thank you.</p>
        ) : (
          <p>
            {left.length === 1 ? "One thing is" : `${left.length} things are`} still open. They&rsquo;ll wait for you on your
            dashboard, whenever suits.
          </p>
        )
      }
      saved={saved ? SAVED_MESSAGES[saved] ?? null : null}
    >
      {left.length === 0 ? (
        <div className={`${CARD} flex items-center gap-3`}>
          <CheckCircle size={28} weight="fill" className="shrink-0 text-[var(--success)]" aria-hidden="true" />
          <p className="text-[length:var(--text-body)] text-[var(--text)]">
            You&rsquo;ll find what you signed up for on your dashboard.
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {left.map((s) => (
            <li key={`${s.key}-${s.cycleId ?? "you"}`} className={`${CARD} flex flex-wrap items-center justify-between gap-3`}>
              <span className="flex flex-col">
                <span className="text-[length:var(--text-body)] font-medium text-[var(--text)]">{s.title}</span>
                <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">{s.groupTitle}</span>
              </span>
              <Link href={s.href} className={BUTTON_SECONDARY}>
                {s.actionLabel}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <div>
        <Link href="/dashboard" className={BUTTON_PRIMARY}>
          Go to your dashboard
        </Link>
      </div>
    </WalkthroughFrame>
  );
}
