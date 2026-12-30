import { notFound, redirect } from "next/navigation";
import { listOpenCycles } from "@/lib/cycles";
import { loginUrl } from "@/lib/login-destination";
import { isModuleEnabled } from "@/lib/modules";
import { getCommunity } from "@/lib/settings";
import { getViewingContext } from "@/lib/view-as";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { loadInviteContexts } from "../contexts";
import InviteForm from "./InviteForm";

export const dynamic = "force-dynamic";

export default async function NewInvitePage() {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  const communityRow = await getCommunity(viewing);
  if (!isModuleEnabled(communityRow, "recruitment")) notFound();
  const contexts = await loadInviteContexts(viewing.communityId, await listOpenCycles(viewing));

  return (
    <Page
      width="form"
      header={
        <PageHeader
          title="New invite link"
          description="It works once. Whoever opens it sees nothing about you or who is in the community, just a way to join."
          back={{ href: "/invites", label: "Invites" }}
        />
      }
    >
      <InviteForm contexts={contexts} communityName={communityRow.name} />
    </Page>
  );
}
