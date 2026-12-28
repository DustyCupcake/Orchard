import { redirect } from "next/navigation";
import EmptyState from "@/components/ui/EmptyState";
import FlashBanner from "@/components/ui/FlashBanner";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { CARD } from "@/components/ui/kit";
import { listFailedArrivalEmails, mayDealWithArrivalEmails } from "@/lib/email/failures";
import { loginUrl } from "@/lib/login-destination";
import { getViewingContext } from "@/lib/view-as";
import { getViewerClock } from "@/lib/view-clock";
import FailedEmails from "./FailedEmails";

export const dynamic = "force-dynamic";

// Emails to people joining that didn't arrive (docs/plans/community-voice-plan.md
// §4.4, step E4): their private page is only in those emails, so somebody has to
// reach them another way. For whoever looks after joining, and for administrators
// while nobody does.
export default async function UndeliveredPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const { real, viewing, viewAs } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  if (!(await mayDealWithArrivalEmails(viewing))) redirect("/dashboard");
  const [{ error, notice }, lists, clock] = await Promise.all([searchParams, listFailedArrivalEmails(viewing), getViewerClock()]);
  const people = [...lists.personal, ...lists.shared];

  return (
    <Page
      width="content"
      header={
        <PageHeader
          title="Emails that didn't arrive"
          description="These people are missing an email about joining. Send it again, or, if the address looks wrong, reach them another way."
          back={{ href: "/recruitment", label: "Recruitment" }}
        />
      }
    >
      <FlashBanner error={error} notice={notice} />
      {people.length === 0 ? (
        <EmptyState>Nothing here. Every email to someone joining has gone out, or is still being tried.</EmptyState>
      ) : (
        <ul className="flex flex-col gap-3">
          {people.map((p) => (
            <li key={p.arrivalId} className={CARD}>
              <h2 className="text-[length:var(--text-heading)] font-medium text-[var(--text)]">{p.name}</h2>
              <p className="mb-1 break-all text-[length:var(--text-meta)] text-[var(--text-muted)]">{p.email}</p>
              <FailedEmails list="joining" failed={p.failed} clock={clock} canAct={!viewAs} dealtWith="They've been told another way" />
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}
