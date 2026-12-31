import { notFound, redirect } from "next/navigation";
import { canInitiateCycle, listCycles } from "@/lib/cycles";
import { loginUrl } from "@/lib/login-destination";
import { listCycleTypes } from "@/lib/settings";
import { listTaskPacks } from "@/lib/task-packs";
import { getViewingContext } from "@/lib/view-as";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import NewEventForm from "./NewEventForm";

export const dynamic = "force-dynamic";

export default async function NewEventPage() {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  if (!(await canInitiateCycle(viewing))) notFound();

  const [events, types, packs] = await Promise.all([listCycles(viewing), listCycleTypes(viewing), listTaskPacks(viewing)]);
  const packById = new Map(packs.map((p) => [p.id, { id: p.id, name: p.name }]));

  return (
    <Page width="wide" header={<PageHeader title="New event" back={{ href: "/manage-events", label: "Manage events" }} />}>
      <NewEventForm
        previousEventName={events[0]?.name ?? null}
        openEventName={events.find((e) => !e.closedAt)?.name ?? null}
        eventTypes={types.map((t) => ({
          id: t.id,
          name: t.name,
          pack: (t.defaultPackId && packById.get(t.defaultPackId)) || null,
        }))}
      />
    </Page>
  );
}
