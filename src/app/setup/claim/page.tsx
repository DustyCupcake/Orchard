import Link from "next/link";
import { BUTTON_PRIMARY, BUTTON_SECONDARY, CARD } from "@/components/ui/kit";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { listFoundingRoleStatus } from "@/lib/founding-setup";
import { founderBootstrapFor } from "@/lib/founder";
import SetupFrame from "../SetupFrame";
import { loadSetup, SAVED_MESSAGES } from "../context";
import { claimFoundingTasksAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function SetupClaimPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const { current, community, setup } = await loadSetup();
  const { error, saved } = await searchParams;
  const [roles, standingIn] = await Promise.all([listFoundingRoleStatus(current), founderBootstrapFor(current)]);
  const claimable = roles.filter((r) => r.exists && !r.heldByActor);

  return (
    <SetupFrame
      setup={setup}
      current="claim"
      communityName={community.name}
      title="Claim your tasks"
      intro={
        <p>
          Take Admins and community coordination yourself, or leave them open for candidates. Until someone holds them, you stand in as
          the admin and as a curator of every task, so nothing is blocked either way.
        </p>
      }
      saved={saved ? SAVED_MESSAGES[saved] ?? null : null}
      error={error ?? null}
    >
      <ul className="flex flex-col gap-3">
        {roles.map((r) => (
          <li key={r.key} className={`${CARD} flex flex-col gap-1`}>
            <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">{r.title}</h2>
            <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
              {!r.exists
                ? "No task carries this yet. Create it on the previous step."
                : r.holders.length === 0
                  ? "Nobody holds it yet."
                  : `Held by ${r.holders.map((h) => h.name).join(", ")}.`}
            </p>
          </li>
        ))}
      </ul>

      {claimable.length > 0 ? (
        <form action={claimFoundingTasksAction} className="flex flex-col gap-4">
          <fieldset className="flex flex-col gap-2">
            <legend className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">I will hold</legend>
            {claimable.map((r) => (
              <label key={r.key} className="flex items-center gap-2 text-[length:var(--text-body)] text-[var(--text)]">
                <input type="checkbox" name="claim" value={r.key} defaultChecked={r.holders.length === 0} />
                {r.title}
              </label>
            ))}
          </fieldset>
          <p className="text-[length:var(--text-micro)] text-[var(--text-muted)]">
            You claim these directly, even where they are chosen by endorsement: at the start nobody else is here to endorse you. People
            who come later go through the endorsement the task asks for.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Claiming…">
              Claim the ones ticked
            </SubmitButton>
            <Link href="/setup/review" className={`${BUTTON_SECONDARY} no-underline`}>
              Leave them open for candidates
            </Link>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-3">
          <Link href="/setup/review" className={`${BUTTON_PRIMARY} no-underline`}>
            Continue to the review
          </Link>
        </div>
      )}

      {(standingIn.admin || standingIn.curator) && (
        <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
          Right now you stand in as {standingIn.admin && standingIn.curator ? "admin and curator" : standingIn.admin ? "admin" : "curator"}
          {" "}
          because{" "}
          {standingIn.admin && standingIn.curator
            ? "nobody holds Admins or community coordination"
            : standingIn.admin
              ? "nobody holds Admins"
              : "nobody holds community coordination"}
          . That ends as soon as someone does.
        </p>
      )}
    </SetupFrame>
  );
}
