import { and, eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { db } from "@/db";
import { task } from "@/db/schema";
import { listOpenCycles } from "@/lib/cycles";
import { loginUrl } from "@/lib/login-destination";
import { isModuleEnabled } from "@/lib/modules";
import { getCommunity, listBranches } from "@/lib/settings";
import { listShiftManagerScopesForMember } from "@/lib/shifts";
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
  const isStandingManager = managedScopes.includes(null);
  const placements = [
    ...(isStandingManager ? [{ id: "", label: "Standing: community-wide, always open" }] : []),
    ...openCycles.map((c) => ({
      id: c.id,
      label: `Event ${c.name}${c.shiftSignupsOpenedAt ? " (its manager confirms new additions)" : " (opens with the event's roster)"}`,
    })),
  ];

  // The task a series is being started from ("Make this a recurring shift" on
  // the task page) fills in the form. Looked up in the viewer's own community
  // only; anything that isn't a task of theirs is ignored rather than an error.
  const sourceTask =
    fromTask && /^[0-9a-f-]{36}$/i.test(fromTask)
      ? ((
          await db
            .select({
              id: task.id,
              title: task.title,
              description: task.description,
              branchId: task.branchId,
              capacity: task.capacity,
            })
            .from(task)
            .where(and(eq(task.id, fromTask), eq(task.communityId, viewing.communityId)))
        )[0] ?? null)
      : null;

  return (
    <Page
      width="form"
      header={
        <PageHeader
          title="Add a shift series"
          description="A series is a recurring job people sign up for, like kitchen cleanup or the door."
          back={sourceTask ? { href: `/tasks/${sourceTask.id}`, label: sourceTask.title } : { href: "/shifts", label: "Shifts" }}
        />
      }
    >
      {placements.length === 0 ? (
        <EmptyState>
          There&rsquo;s no open event to add a series to. Standing series are added by the standing shift manager.
        </EmptyState>
      ) : (
        <SeriesForm
          placements={placements}
          branches={branches.map((b) => ({ id: b.id, name: b.name }))}
          sourceTask={sourceTask}
          defaultPlacement={sourceTask && isStandingManager ? "" : (openCycles[0]?.id ?? "")}
        />
      )}
    </Page>
  );
}
