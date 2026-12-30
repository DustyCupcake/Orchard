import { notFound, redirect } from "next/navigation";
import { listOpenCycles } from "@/lib/cycles";
import { getEventTimeZone } from "@/lib/cycles/time-zone";
import { NotFoundError } from "@/lib/errors";
import { loginUrl } from "@/lib/login-destination";
import { isModuleEnabled } from "@/lib/modules";
import { getCommunity, listBranches } from "@/lib/settings";
import { canOrganiseShiftsForTask, getOrganisingTask, listShiftManagerScopesForMember } from "@/lib/shifts";
import { getViewingContext } from "@/lib/view-as";
import EmptyState from "@/components/ui/EmptyState";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import SeriesForm from "./SeriesForm";

export const dynamic = "force-dynamic";

export default async function NewShiftSeriesPage({ searchParams }: { searchParams: Promise<{ fromTask?: string }> }) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  if (!isModuleEnabled(await getCommunity(viewing), "shifts")) notFound();
  const { fromTask } = await searchParams;

  const [openCycles, managedScopes, branches] = await Promise.all([
    listOpenCycles(viewing),
    listShiftManagerScopesForMember(viewing),
    listBranches(viewing),
  ]);

  // Opened from a task ("Add shifts" on its page), the shifts are organised by
  // that task and go where it is. Anything the viewer can't organise is ignored
  // rather than an error, and leaves the ordinary form.
  let organisingTask: { id: string; title: string; branchId: string; cycleId: string | null } | null = null;
  if (fromTask && /^[0-9a-f-]{36}$/i.test(fromTask)) {
    const found = await getOrganisingTask(viewing, fromTask).catch((err) => {
      if (err instanceof NotFoundError) return null;
      throw err;
    });
    if (found && (await canOrganiseShiftsForTask(viewing, found))) organisingTask = found;
  }

  const isStandingManager = managedScopes.includes(null);
  const events = organisingTask ? openCycles.filter((c) => c.id === organisingTask.cycleId) : openCycles;
  const standing = organisingTask ? organisingTask.cycleId === null : isStandingManager;
  const [communityZone, ...eventZones] = await Promise.all([
    getEventTimeZone(viewing.communityId, null),
    ...events.map((c) => getEventTimeZone(viewing.communityId, c.id)),
  ]);
  const placements = [
    ...events.map((c, i) => ({
      id: c.id,
      label: c.name,
      zone: eventZones[i],
      hint: !c.shiftSignupsOpenedAt
        ? "People can sign up once the shift manager opens sign-ups for the event."
        : managedScopes.includes(c.id)
          ? "People can sign up straight away."
          : "Sign-ups are already open for this event, so its shift manager confirms new shifts first.",
    })),
    ...(standing
      ? [
          {
            id: "",
            label: "All year round, not part of an event",
            zone: communityZone,
            hint: isStandingManager
              ? "People can sign up straight away."
              : "The shift manager for year-round shifts confirms them first.",
          },
        ]
      : []),
  ];

  return (
    <Page
      width="form"
      header={
        <PageHeader
          title="Add shifts"
          description="A job with set times that people sign up for, like cooking dinner or watching the door."
          back={
            organisingTask
              ? { href: `/tasks/${organisingTask.id}`, label: organisingTask.title }
              : { href: "/shifts", label: "Shifts" }
          }
        />
      }
    >
      {placements.length === 0 ? (
        <EmptyState>
          {organisingTask
            ? "This task\u2019s event is closed, so shifts can\u2019t be added to it."
            : "There\u2019s no open event to add shifts to. Year-round shifts are added by their shift manager."}
        </EmptyState>
      ) : (
        <SeriesForm
          placements={placements}
          branches={branches.map((b) => ({ id: b.id, name: b.name }))}
          organisingTask={organisingTask}
        />
      )}
    </Page>
  );
}
