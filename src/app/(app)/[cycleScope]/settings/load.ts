import { notFound, redirect } from "next/navigation";
import { canInitiateCycle, getCycle, resolveViewScopeFromSegment } from "@/lib/cycles";
import { loginUrl } from "@/lib/login-destination";
import { getViewingContext } from "@/lib/view-as";

/** What the screens under an event's settings share: the open event, for someone who may set it up. */
export async function loadEventToConfigure(cycleScope: string) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  const scope = await resolveViewScopeFromSegment(viewing, cycleScope);
  // The same landing the settings page itself gives a closed event or a mixed scope.
  if (!scope || scope.kind === "aggregate" || scope.cycle.closedAt) redirect(`/${cycleScope}/participation`);
  if (!(await canInitiateCycle(viewing))) notFound();
  return { viewing, event: await getCycle(viewing, scope.cycle.id), settingsHref: `/${cycleScope}/settings` };
}
