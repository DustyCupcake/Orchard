import { notFound } from "next/navigation";
import { and, asc, ne } from "drizzle-orm";
import { db } from "@/db";
import { member } from "@/db/schema";
import { mayMakeCopyForOthers } from "@/lib/data-export";
import { FormActions } from "@/components/ui/Form";
import { BUTTON_PRIMARY } from "@/components/ui/kit";
import { SelectField } from "../ui";
import { loadSettingsScreen, settingsHref, SettingsScreen } from "../screen";
import { membersOf } from "@/lib/members/current";

export const dynamic = "force-dynamic";

export default async function DataCopyPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { viewing, authorized } = await loadSettingsScreen({ adminOnly: true });
  if (!(await mayMakeCopyForOthers(viewing))) notFound();
  const { error } = await searchParams;
  const others = await db
    .select({ id: member.id, name: member.name })
    .from(member)
    .where(and(membersOf(viewing.communityId), ne(member.id, viewing.id)))
    .orderBy(asc(member.name));
  return (
    <SettingsScreen
      title="Copy a member's data"
      description="For somebody who asks for their data and can't sign in. Anyone who can sign in should download their own, from Profile → Privacy and consent, because only that copy is complete."
      tab="profile-privacy"
      anchor="data-copies"
      authorized={authorized}
      error={error}
    >
      {/* A plain form, so the browser saves the file that comes back. */}
      <form method="post" action="/api/data-copy" className="flex flex-col gap-5">
        <SelectField
          label="Member"
          name="memberId"
          defaultValue=""
          options={[{ value: "", label: "Choose a member" }, ...others.map((m) => ({ value: m.id, label: m.name }))]}
        />
        <div className="flex flex-col gap-2 text-[length:var(--text-body)] text-[var(--text-muted)]">
          <p>
            The copy has what the app already shows every member about them. It leaves out sensitive answers, contact details that aren&rsquo;t
            open to everyone, money, and concerns they raised, and says so.
          </p>
          <p>
            Make sure the person asking is who they say they are before you send it. The settings history will show every member that you made
            it, and the person sees it on their profile.
          </p>
        </div>
        <FormActions cancelHref={settingsHref("profile-privacy", "data-copies")}>
          <button type="submit" className={BUTTON_PRIMARY}>
            Download the copy
          </button>
        </FormActions>
      </form>
    </SettingsScreen>
  );
}
