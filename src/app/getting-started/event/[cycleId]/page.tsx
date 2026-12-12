import Link from "next/link";
import { notFound } from "next/navigation";
import { listOpenCycles } from "@/lib/cycles";
import { getMyParticipation } from "@/lib/participation";
import { formatEventDates, nextHrefAfter } from "@/lib/getting-started";
import { BUTTON_PRIMARY, BUTTON_SECONDARY, INPUT, LABEL } from "@/components/ui/kit";
import WalkthroughFrame from "../../WalkthroughFrame";
import { loadWalkthrough, SAVED_MESSAGES } from "../../context";
import { declareComingAction } from "../../actions";

export const dynamic = "force-dynamic";

const CHOICES = [
  { value: "coming", label: "Yes, I'm coming" },
  { value: "maybe", label: "Maybe — I'm not sure yet" },
  { value: "not_coming", label: "Not this time" },
] as const;

// S2: are you coming? (docs/plans/getting-started-plan.md §3, mock-up 1).
// Status and dates only; times, meals and a note stay on the event's own page.
export default async function EventStepPage({
  params,
  searchParams,
}: {
  params: Promise<{ cycleId: string }>;
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const { cycleId } = await params;
  const { error, saved } = await searchParams;
  const { current, community, gs } = await loadWalkthrough();
  const event = (await listOpenCycles(current)).find((c) => c.id === cycleId);
  if (!event) notFound();
  const mine = await getMyParticipation(current, cycleId);
  const dates = formatEventDates(event.startDate, event.endDate);

  return (
    <WalkthroughFrame
      gs={gs}
      current={{ key: "coming", cycleId }}
      communityName={community.name}
      title={`Are you coming to ${event.name}?`}
      intro={
        <p>
          {dates ? `${event.name} runs ${dates}. ` : ""}This helps everyone plan — food, sleeping space, who&rsquo;s around for which
          tasks. You can change it any time.
        </p>
      }
      saved={saved ? SAVED_MESSAGES[saved] ?? null : null}
      error={error ?? null}
    >
      <form action={declareComingAction} className="flex flex-col gap-5">
        <input type="hidden" name="cycleId" value={cycleId} />
        <fieldset className="flex flex-col gap-2">
          <legend className="sr-only">Are you coming?</legend>
          {CHOICES.map((choice) => (
            <label
              key={choice.value}
              className="flex min-h-12 cursor-pointer items-center gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3 has-[:checked]:border-[var(--accent-1)] has-[:checked]:bg-[var(--accent-1-soft)]"
            >
              <input
                type="radio"
                name="status"
                value={choice.value}
                required
                defaultChecked={mine.status === choice.value}
                className="h-5 w-5 accent-[var(--accent-1)]"
              />
              <span className="text-[length:var(--text-body)] font-medium text-[var(--text)]">{choice.label}</span>
            </label>
          ))}
        </fieldset>

        <fieldset className="flex flex-col gap-3">
          <legend className={`${LABEL} mb-2`}>If you&rsquo;re coming: when? (optional)</legend>
          <div className="flex flex-wrap gap-4">
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Arriving</span>
              <input type="date" name="arrivalDate" defaultValue={mine.arrivalDate ?? event.startDate ?? ""} className={`${INPUT} w-fit`} />
            </label>
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Leaving</span>
              <input type="date" name="departureDate" defaultValue={mine.departureDate ?? event.endDate ?? ""} className={`${INPUT} w-fit`} />
            </label>
          </div>
          <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
            Times and meals for the kitchen are on{" "}
            <Link href={`/${cycleId}/participation`} className="text-[var(--accent-1)] hover:underline">
              the event&rsquo;s page
            </Link>
            , if you want to add them later.
          </p>
        </fieldset>

        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className={BUTTON_PRIMARY}>
            Save and continue
          </button>
          <Link href={nextHrefAfter(gs, "coming", cycleId)} className={BUTTON_SECONDARY}>
            Do this later
          </Link>
        </div>
      </form>
    </WalkthroughFrame>
  );
}
