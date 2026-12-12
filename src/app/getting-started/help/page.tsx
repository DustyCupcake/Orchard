import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { listOpenCycles } from "@/lib/cycles";
import { findStep, nextHrefAfter } from "@/lib/getting-started";
import { getMyAccompanimentOffer } from "@/lib/accompaniment-offers";
import { getMyRecruitmentSubscription } from "@/lib/recruitment/subscriptions";
import { BUTTON_PRIMARY, BUTTON_SECONDARY } from "@/components/ui/kit";
import WalkthroughFrame from "../WalkthroughFrame";
import { loadWalkthrough, SAVED_MESSAGES } from "../context";
import { saveHelpWelcomeAction } from "../actions";

export const dynamic = "force-dynamic";

const OPTION =
  "flex min-h-12 cursor-pointer items-start gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3 has-[:checked]:border-[var(--accent-1)] has-[:checked]:bg-[var(--accent-1-soft)]";
const RADIO = "mt-0.5 h-5 w-5 shrink-0 accent-[var(--accent-1)]";

// S5: help welcome new people (docs/plans/getting-started-plan.md §3, D6-D8,
// mock-up 5). Shown only to existing members, and to people who joined through
// an application from their second event on — getGettingStarted decides that,
// and this page shows whichever of its two questions are on the checklist.
// Each can be answered without the other.
export default async function HelpStepPage({
  searchParams,
}: {
  searchParams: Promise<{ cycle?: string; error?: string; saved?: string }>;
}) {
  const { cycle: cycleParam, error, saved } = await searchParams;
  const { current, community, gs } = await loadWalkthrough();
  const event = cycleParam ? (await listOpenCycles(current)).find((c) => c.id === cycleParam) : null;
  if (cycleParam && !event) notFound();
  const cycleId = event?.id ?? null;

  const accompanyStep = cycleId ? findStep(gs, "accompany", cycleId) : null;
  const modeStep = findStep(gs, "recruitment_mode", null);
  if (!accompanyStep && !modeStep) redirect(gs.next?.href ?? "/getting-started/done");

  const [subscription, offer] = await Promise.all([
    modeStep ? getMyRecruitmentSubscription(current) : null,
    accompanyStep && cycleId ? getMyAccompanimentOffer(current, cycleId) : null,
  ]);
  const modeAnswer = subscription?.id ? (subscription.active ? "on" : "off") : null;

  let next = accompanyStep && cycleId ? nextHrefAfter(gs, "accompany", cycleId) : nextHrefAfter(gs, "recruitment_mode", null);
  if (modeStep && next === "/getting-started/help") next = nextHrefAfter(gs, "recruitment_mode", null);

  return (
    <WalkthroughFrame
      gs={gs}
      current={accompanyStep && cycleId ? { key: "accompany", cycleId } : { key: "recruitment_mode", cycleId: null }}
      communityName={community.name}
      title="Help welcome new people"
      intro={<p>Both of these are optional, and you can change them any time from Recruitment.</p>}
      saved={saved ? SAVED_MESSAGES[saved] ?? null : null}
      error={error ?? null}
    >
      <form action={saveHelpWelcomeAction} className="flex flex-col gap-6">
        {cycleId && <input type="hidden" name="cycleId" value={cycleId} />}

        {modeStep && (
          <fieldset className="flex flex-col gap-2">
            <legend className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">Recruitment mode</legend>
            <ul className="mb-1 list-disc pl-5 text-[length:var(--text-body)] text-[var(--text-muted)]">
              <li>You get an alert when someone applies to join.</li>
              <li>You see interviews that still need someone to do them.</li>
            </ul>
            <label className={OPTION}>
              <input type="radio" name="recruitmentMode" value="on" defaultChecked={modeAnswer === "on"} className={RADIO} />
              <span className="text-[length:var(--text-body)] font-medium text-[var(--text)]">Turn it on</span>
            </label>
            <label className={OPTION}>
              <input type="radio" name="recruitmentMode" value="off" defaultChecked={modeAnswer === "off"} className={RADIO} />
              <span className="text-[length:var(--text-body)] font-medium text-[var(--text)]">Not right now</span>
            </label>
            {modeAnswer === "on" && (
              <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
                <Link href="/recruitment/availability" className="text-[var(--accent-1)] hover:underline">
                  Offer your times for interviews
                </Link>{" "}
                — optional.
              </p>
            )}
          </fieldset>
        )}

        {accompanyStep && event && (
          <fieldset className="flex flex-col gap-2">
            <legend className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">
              How many new people could you accompany at {event.name}?
            </legend>
            <p className="mb-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
              About an hour a week: being someone a newcomer can ask questions of and check in with. Nobody is assigned from
              this — it only puts your name forward when someone new joins.
            </p>
            {[
              { value: "0", label: "None this time" },
              { value: "1", label: "1 person" },
              { value: "2", label: "2 people" },
              { value: "3", label: "3 people" },
            ].map((o) => (
              <label key={o.value} className={OPTION}>
                <input
                  type="radio"
                  name="capacity"
                  value={o.value}
                  defaultChecked={offer ? String(offer.capacity) === o.value : false}
                  className={RADIO}
                />
                <span className="text-[length:var(--text-body)] font-medium text-[var(--text)]">{o.label}</span>
              </label>
            ))}
          </fieldset>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className={BUTTON_PRIMARY}>
            Save and continue
          </button>
          <Link href={next} className={BUTTON_SECONDARY}>
            Do this later
          </Link>
        </div>
      </form>
    </WalkthroughFrame>
  );
}
