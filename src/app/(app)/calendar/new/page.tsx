import { redirect } from "next/navigation";
import { listCycles } from "@/lib/cycles";
import { loginUrl } from "@/lib/login-destination";
import { listBranches } from "@/lib/settings";
import { getViewingContext } from "@/lib/view-as";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import CalendarEntryForm from "../CalendarEntryForm";
import { calendarReturnHref } from "../return-href";

export const dynamic = "force-dynamic";

export default async function NewCalendarEntryPage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  const { from = "" } = await searchParams;
  const [events, branches] = await Promise.all([listCycles(viewing), listBranches(viewing)]);
  const backHref = calendarReturnHref(from);

  return (
    <Page width="form" header={<PageHeader title="New calendar entry" back={{ href: backHref, label: "Calendar" }} />}>
      <CalendarEntryForm
        events={events.map((e) => ({ id: e.id, name: e.name, hasDates: Boolean(e.startDate || e.endDate) }))}
        branches={branches.map((b) => ({ id: b.id, name: b.name }))}
        from={from}
        cancelHref={backHref}
      />
    </Page>
  );
}
