import { notFound, redirect } from "next/navigation";
import { resolveDefaultScopeSegment, resolveSingleCycleScope } from "@/lib/cycles";
import { loginUrl } from "@/lib/login-destination";
import { isModuleEnabled } from "@/lib/modules";
import { getCommunity } from "@/lib/settings";
import { getViewingContext } from "@/lib/view-as";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { submitEventProposalAction } from "../actions";
import { loadPaintGrid } from "../paint-grid";
import ProposalForm from "../ProposalForm";

export const dynamic = "force-dynamic";

export default async function NewSessionPage() {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  const community = await getCommunity(viewing);
  if (!isModuleEnabled(community, "event_scheduling")) notFound();

  const resolution = await resolveSingleCycleScope(viewing, await resolveDefaultScopeSegment(viewing));
  // The programme page is where one of several events is picked.
  if (resolution.kind === "ambiguous") redirect("/schedule");
  const cycle = resolution.kind === "resolved" ? resolution.cycle : null;

  return (
    <Page
      width="form"
      header={
        <PageHeader
          title="Propose a session"
          description={`You're proposing this${cycle ? ` for ${cycle.name}` : ""} as ${viewing.name}. Other members will see it under your name.`}
          back={{ href: "/schedule", label: "Programme" }}
        />
      }
    >
      <ProposalForm
        action={submitEventProposalAction}
        hidden={{ cycleId: cycle?.id ?? "" }}
        grid={await loadPaintGrid(cycle, community)}
        submitLabel="Submit proposal"
      />
    </Page>
  );
}
