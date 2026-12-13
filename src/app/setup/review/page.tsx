import Link from "next/link";
import { BUTTON_PRIMARY, CARD } from "@/components/ui/kit";
import { setupDefaultsReview } from "@/lib/founding-setup";
import SetupFrame from "../SetupFrame";
import { loadSetup } from "../context";

export const dynamic = "force-dynamic";

export default async function SetupReviewPage() {
  const { community, setup } = await loadSetup();
  const rows = await setupDefaultsReview(community.id);

  return (
    <SetupFrame
      setup={setup}
      current="review"
      communityName={community.name}
      title="Review the defaults"
      intro={
        <p>
          These are the defaults the community starts with. Nothing here needs answering: change any now, or later in Settings.
        </p>
      }
    >
      <ul className="flex flex-col gap-3">
        {rows.map((r) => (
          <li key={r.key} className={`${CARD} flex flex-wrap items-start justify-between gap-3`}>
            <div className="flex min-w-0 flex-col gap-0.5">
              <h2 className="text-[length:var(--text-body)] font-semibold text-[var(--text)]">{r.label}</h2>
              <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">{r.value}</p>
            </div>
            {r.href ? (
              <Link href={r.href} className="flex min-h-11 items-center text-[length:var(--text-body)] text-[var(--accent-1)] hover:underline">
                Change<span className="sr-only"> {r.label.toLowerCase()}</span>
              </Link>
            ) : (
              <span className="flex min-h-11 items-center text-[length:var(--text-meta)] text-[var(--text-muted)]">Not editable in Settings yet</span>
            )}
          </li>
        ))}
      </ul>
      <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
        Left for later: branding, sign-in, forms, call defaults and privacy fields. The getting-started checklist points at them once
        the community is running.
      </p>
      <div className="flex flex-wrap gap-3">
        <Link href="/getting-started" className={`${BUTTON_PRIMARY} no-underline`}>
          Continue to your own getting started
        </Link>
        <Link href="/dashboard" className="flex min-h-11 items-center text-[length:var(--text-body)] text-[var(--accent-1)] hover:underline">
          Go to the dashboard
        </Link>
      </div>
    </SetupFrame>
  );
}
