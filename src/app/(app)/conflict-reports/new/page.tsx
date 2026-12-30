import { inArray } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { db } from "@/db";
import { member } from "@/db/schema";
import { isConflictManagementSetUp, listConflictTeamMemberIds } from "@/lib/conflict";
import { loginUrl } from "@/lib/login-destination";
import { getViewingContext } from "@/lib/view-as";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import ReportForm from "./ReportForm";

export const dynamic = "force-dynamic";

export default async function NewConflictReportPage() {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  if (!(await isConflictManagementSetUp(viewing.communityId))) notFound();

  const teamIds = (await listConflictTeamMemberIds(viewing.communityId)).filter((id) => id !== viewing.id);
  const teamMembers =
    teamIds.length > 0
      ? await db.select({ id: member.id, name: member.name }).from(member).where(inArray(member.id, teamIds)).orderBy(member.name)
      : [];

  return (
    <Page
      width="form"
      header={
        <PageHeader
          title="File a report"
          description="Only you and whoever handles it can see a report, unless you choose to escalate it. Wanting to talk to someone is enough."
          back={{ href: "/conflict-reports", label: "Conflict management" }}
        />
      }
    >
      <ReportForm teamMembers={teamMembers} />
    </Page>
  );
}
