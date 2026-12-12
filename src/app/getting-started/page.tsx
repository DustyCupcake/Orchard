import { redirect } from "next/navigation";
import { ONBOARDING_CARDS } from "@/lib/onboarding";
import { BUTTON_PRIMARY, CARD } from "@/components/ui/kit";
import WalkthroughFrame from "./WalkthroughFrame";
import { loadWalkthrough } from "./context";
import { startWalkthroughAction } from "./actions";

export const dynamic = "force-dynamic";

// The walkthrough's front door (docs/plans/getting-started-plan.md §3). The
// first time: three short cards, then the first step. After that it just
// resumes at the first unfinished step, or the finish page when there's none.
export default async function GettingStartedPage() {
  const { current, community, gs } = await loadWalkthrough();
  if (current.hasCompletedOnboarding) {
    redirect(gs.next?.href ?? "/getting-started/done");
  }

  return (
    <WalkthroughFrame
      gs={gs}
      current={null}
      communityName={community.name}
      kicker="Before you start"
      title={`Welcome to ${community.name}`}
      intro={
        <p>
          A few things about how it works here, then {gs.totalCount === 1 ? "one step" : `${gs.totalCount} short steps`}.
          You can leave at any point and pick up where you left off.
        </p>
      }
    >
      <form action={startWalkthroughAction}>
        <button type="submit" className="min-h-11 text-[length:var(--text-body)] text-[var(--accent-1)] hover:underline">
          Skip the intro
        </button>
      </form>
      <ol className="flex flex-col gap-3">
        {ONBOARDING_CARDS.map((card, i) => (
          <li key={card.title} className={CARD}>
            <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">{i + 1} of {ONBOARDING_CARDS.length}</p>
            <h2 className="mt-1 text-[length:var(--text-title)] font-semibold text-[var(--text)]">{card.title}</h2>
            <p className="mt-1 text-[length:var(--text-body)] text-[var(--text)]">{card.body}</p>
          </li>
        ))}
      </ol>
      {/* "Skip the intro" sits above the cards for someone who has been here
          before in spirit (moved from another platform, say); both buttons
          mark the cards seen, so neither brings them back. */}
      <form action={startWalkthroughAction}>
        <button type="submit" className={BUTTON_PRIMARY}>
          Let&rsquo;s start
        </button>
      </form>
    </WalkthroughFrame>
  );
}
