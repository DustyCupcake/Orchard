import { Banner, type Tone, STATUS_TONE } from "@/components/ui/kit";
import { getCommunityFace } from "@/lib/public-site/face";

const STATUS_MESSAGE: Record<string, string> = {
  accepted: "Confirmed — you're all set, nothing else to do.",
  declined: "Got it — released back to Unclaimed, no explanation needed.",
  not_now: "Got it — released back to Unclaimed for now.",
  invalid: "That link isn't valid — it may have already been used, or expired.",
};

const ANSWER_TONE: Record<string, Exclude<Tone, "neutral" | "accent" | "accent2">> = {
  accepted: STATUS_TONE.settled,
  declined: STATUS_TONE.settled,
  not_now: STATUS_TONE.settled,
  invalid: STATUS_TONE.rejected,
};

// Public, no login — where a one-click nomination-response email link
// lands. Same shell-free, unauthenticated posture as /login, /apply,
// /invite/[token] — see docs/plans/development-plan.md's Phase 43 note on
// which routes stay outside the (app) group.
export default async function NominationResponsePage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const { status } = await searchParams;
  const key = status && STATUS_MESSAGE[status] ? status : "invalid";
  const { name } = await getCommunityFace();

  return (
    <main className="mx-auto max-w-[480px] px-6 py-16">
      <h1 className="text-[length:var(--text-display)] font-semibold leading-tight text-[var(--text)]">{name}</h1>
      <div className="mt-4">
        <Banner tone={ANSWER_TONE[key]}>{STATUS_MESSAGE[key]}</Banner>
      </div>
    </main>
  );
}
