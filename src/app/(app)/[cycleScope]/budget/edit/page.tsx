import Link from "next/link";
import { redirect } from "next/navigation";
import { getViewingContext } from "@/lib/view-as";
import { loginUrl } from "@/lib/login-destination";
import { getCommunity } from "@/lib/settings";
import { isModuleEnabled } from "@/lib/modules";
import { effectiveTimeZone } from "@/lib/dates";
import { ensureEventBudget, isBudgetOwner } from "@/lib/budget";
import { resolveSingleCycleScope } from "@/lib/cycles";
import { Banner, BUTTON_GHOST, BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, CheckField, INPUT, LABEL } from "@/components/ui/kit";
import PageHeader from "@/components/ui/PageHeader";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { updateBudgetCycleAction } from "../actions";
import { toDatetimeLocal } from "../format";
import { budgetPath, COMMUNITY_BUDGET_SCOPE } from "../paths";

export const dynamic = "force-dynamic";

// Configuration gets its own screen, the same way task configuration lives at
// /tasks/[id]/edit: a holder arrives here from a visible "Edit budget" button
// rather than hunting for a collapsed disclosure buried halfway down the
// overview. The form still posts to the existing Server Action, so every
// authority and validation rule is unchanged.
export default async function BudgetEditPage({
  params,
  searchParams,
}: {
  params: Promise<{ cycleScope: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { cycleScope } = await params;
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());

  const { error } = await searchParams;
  const backHref = budgetPath(cycleScope);
  const communityRow = await getCommunity(viewing);
  // The community's own budget has no row to edit.
  if (!isModuleEnabled(communityRow, "budget") || cycleScope === COMMUNITY_BUDGET_SCOPE) redirect(backHref);

  const resolution = await resolveSingleCycleScope(viewing, cycleScope);
  if (resolution.kind !== "resolved") redirect(backHref);
  const cycleId = resolution.cycle.id;

  const currentCycle = await ensureEventBudget(viewing, cycleId);
  const isHolder = await isBudgetOwner(viewing, { cycleId });
  // The Server Action re-checks all of this; the redirect is just so a
  // non-holder (or a finished budget) never lands on a form they can't use.
  if (!currentCycle || !isHolder || currentCycle.status !== "proposals_open") redirect(backHref);

  const eventClock = effectiveTimeZone(resolution.cycle, communityRow);

  return (
    <main className="mx-auto max-w-[720px] px-6 py-10 md:px-12 md:py-14">
      <PageHeader
        title="Edit budget"
        description={`${currentCycle.title} — its title and proposal deadline. What the event costs is set out in its sections, and the ask is published from the overview.`}
        actions={
          <Link href={backHref} className={BUTTON_GHOST}>
            Back to budget
          </Link>
        }
      />

      {error && (
        <div className="mt-4">
          <Banner tone="danger">{error}</Banner>
        </div>
      )}

      <form action={updateBudgetCycleAction} className={`mt-6 flex flex-col gap-4 ${CARD}`}>
        <input type="hidden" name="budgetCycleId" value={currentCycle.id} />
        <input type="hidden" name="cycleScope" value={cycleScope} />
        <input type="hidden" name="returnTo" value="edit" />

        <label className="flex flex-col gap-1">
          <span className={LABEL}>Budget title</span>
          <input type="text" name="title" required defaultValue={currentCycle.title} className={INPUT} />
        </label>

        <div className="flex flex-col gap-1">
          <span className={LABEL}>Proposals close (optional), {eventClock}</span>
          <input
            type="datetime-local"
            name="proposalDeadline"
            defaultValue={currentCycle.proposalDeadline ? toDatetimeLocal(new Date(currentCycle.proposalDeadline), eventClock) : ""}
            className={`${INPUT} w-fit`}
          />
          <CheckField
            label="No deadline — keep proposals open until the owner finishes the budget"
            name="noDeadline"
            defaultChecked={!currentCycle.proposalDeadline}
          />
          <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
            A deadline stops <em>new</em> proposals only; members can still back and you can still decide the ones already in.
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Saving…">
            Save changes
          </SubmitButton>
          <Link href={backHref} className={BUTTON_SECONDARY}>
            Cancel
          </Link>
        </div>
      </form>

      <p className="mt-4 text-[length:var(--text-meta)] text-[var(--text-muted)]">
        Some things stay as they are: money already entered in the ledger is never edited or deleted (a correction adds a
        reversing entry), and a member&rsquo;s proposal can only be changed by its submitter while it is open.
      </p>
    </main>
  );
}
