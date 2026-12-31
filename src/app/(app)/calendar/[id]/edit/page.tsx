import { notFound, redirect } from "next/navigation";
import { listMyCalendarEvents } from "@/lib/calendar-events";
import { listCycles } from "@/lib/cycles";
import { loginUrl } from "@/lib/login-destination";
import { listBranches } from "@/lib/settings";
import { getViewingContext } from "@/lib/view-as";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import CalendarEntryForm from "../../CalendarEntryForm";
import { calendarReturnHref } from "../../return-href";

export const dynamic = "force-dynamic";

export default async function EditCalendarEntryPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string }>;
}) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  const [{ id }, { from = "tab=your-events" }] = await Promise.all([params, searchParams]);
  const [mine, events, branches] = await Promise.all([
    listMyCalendarEvents(viewing),
    listCycles(viewing),
    listBranches(viewing),
  ]);
  // Only its creator can change an entry, so for anyone else there is no such screen.
  const entry = mine.find((e) => e.id === id && e.memberId === viewing.id);
  if (!entry) notFound();
  const backHref = calendarReturnHref(from);

  return (
    <Page width="form" header={<PageHeader title={`Edit ${entry.title}`} back={{ href: backHref, label: "Calendar" }} />}>
      <CalendarEntryForm
        entry={{
          id: entry.id,
          title: entry.title,
          description: entry.description,
          cycleId: entry.cycleId,
          dateType: entry.dateType,
          date: entry.date,
          shareTarget: entry.shareTarget,
          sharedBranchId: entry.sharedBranchId,
        }}
        events={events.map((e) => ({ id: e.id, name: e.name, hasDates: Boolean(e.startDate || e.endDate) }))}
        branches={branches.map((b) => ({ id: b.id, name: b.name }))}
        from={from}
        cancelHref={backHref}
      />
    </Page>
  );
}
