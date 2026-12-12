import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getViewingContext } from "@/lib/view-as";
import { loginUrl } from "@/lib/login-destination";
import { getCommunity } from "@/lib/settings";
import { isModuleEnabled } from "@/lib/modules";
import { getBudgetCycleForCycle } from "@/lib/budget";
import { resolveSingleCycleScope } from "@/lib/cycles";
import { BUTTON_GHOST } from "@/components/ui/kit";
import PageHeader from "@/components/ui/PageHeader";
import { budgetPath } from "../paths";
import ImportForm from "./ImportForm";

export const dynamic = "force-dynamic";

// Paste or upload a sheet into an event's budget (docs/plans/budget-overhaul-
// plan.md B15): expenses and money in, or a plan's lines. Open to everyone
// taking part; what each row may become is the ledger's rules, so a member's
// rows wait for the holder like anything they add by hand.
export default async function BudgetImportPage({ params }: { params: Promise<{ cycleScope: string }> }) {
  const { cycleScope } = await params;
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());

  const backHref = budgetPath(cycleScope);
  if (!isModuleEnabled(await getCommunity(viewing), "budget")) redirect(backHref);
  const resolution = await resolveSingleCycleScope(viewing, cycleScope);
  if (resolution.kind !== "resolved") redirect(backHref);
  const budget = await getBudgetCycleForCycle(viewing, resolution.cycle.id);
  if (!budget) notFound();

  return (
    <main className="mx-auto max-w-[1100px] px-6 py-10 md:px-12 md:py-14">
      <PageHeader
        title="Import into the budget"
        description="Paste rows from a spreadsheet, or upload a CSV. Nothing is written until you've seen what each row becomes."
        actions={
          <Link href={backHref} className={BUTTON_GHOST}>
            Back to {budget.title}
          </Link>
        }
      />
      <ImportForm budgetCycleId={budget.id} cycleScope={cycleScope} />
    </main>
  );
}
