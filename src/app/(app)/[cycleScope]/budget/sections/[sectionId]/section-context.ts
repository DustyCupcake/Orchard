import { notFound, redirect } from "next/navigation";
import { getViewingContext } from "@/lib/view-as";
import { loginUrl } from "@/lib/login-destination";
import { getCommunity } from "@/lib/settings";
import { isModuleEnabled } from "@/lib/modules";
import { getBudgetCycle, getBudgetSection } from "@/lib/budget";
import { resolveSingleCycleScope } from "@/lib/cycles";
import { NotFoundError } from "@/lib/errors";
import { budgetPath } from "../../paths";

// What the section's read page and its three edit screens (add a line, change
// a line, section settings) all need first: who is looking, that the module is
// on and the link's event is the section's own event, and who may change the
// section. One place, so a form screen can never be more permissive than the
// page it was opened from.
export async function loadSection(cycleScope: string, sectionId: string) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());

  const budgetHref = budgetPath(cycleScope);
  if (!isModuleEnabled(await getCommunity(viewing), "budget")) redirect(budgetHref);
  const resolution = await resolveSingleCycleScope(viewing, cycleScope);
  if (resolution.kind !== "resolved") redirect(budgetHref);

  let data;
  try {
    data = await getBudgetSection(viewing, sectionId);
  } catch (err) {
    if (err instanceof NotFoundError) notFound();
    throw err;
  }
  const { view, people, isHolder } = data;
  const budget = await getBudgetCycle(viewing, view.section.budgetCycleId);
  // A section belongs to one event; a link with another event's scope is wrong, not a different view.
  if (budget.cycleId !== resolution.cycle.id) notFound();

  const open = budget.status === "proposals_open";
  return {
    viewing,
    budget,
    view,
    people,
    isHolder,
    /** The event's own record (closedAt), for "is anyone still spending?". */
    cycle: resolution.cycle,
    open,
    /** The section's manager or the budget holder, while the budget is open. */
    canManage: view.canManage && open,
    /** The budget holder, while the budget is open: may also rename, move and remove the section. */
    canHold: isHolder && open,
    budgetHref,
    pageHref: `${budgetHref}/sections/${sectionId}`,
  };
}
