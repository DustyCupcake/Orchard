import { notFound, redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { getViewingContext } from "@/lib/view-as";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import FlashBanner from "@/components/ui/FlashBanner";
import AgentSection from "./AgentSection";
import { PROFILE_BACK } from "../labels";

export const dynamic = "force-dynamic";

// The member's connected agents: their tokens, what each can do, what an agent
// did in their name, and a way to end any of it.
export default async function ProfileAgentsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  // A token is a credential in this member's name, so this screen exists only
  // for the member themselves: a View-as session must not list their tokens.
  if (real.id !== viewing.id) notFound();
  const { error } = await searchParams;

  return (
    <Page width="content" header={<PageHeader title="Connected agents" back={PROFILE_BACK} />}>
      <FlashBanner error={error} />
      <AgentSection member={viewing} />
    </Page>
  );
}
