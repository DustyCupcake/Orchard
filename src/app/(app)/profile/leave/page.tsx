import Link from "next/link";
import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { getViewingContext } from "@/lib/view-as";
import { getViewerClock } from "@/lib/view-clock";
import { describeLeaving } from "@/lib/members/leaving";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import FlashBanner from "@/components/ui/FlashBanner";
import { FormActions } from "@/components/ui/Form";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { Banner, BUTTON_DESTRUCTIVE, CheckField } from "@/components/ui/kit";
import { leaveAction } from "./actions";

export const dynamic = "force-dynamic";

const LINK = "text-[var(--accent-1)] underline";

export default async function LeavePage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  // Support looking at the app as somebody never gets this screen.
  if (real.id !== viewing.id) redirect("/profile/privacy");
  const { error } = await searchParams;
  const [{ tasks, shifts, lastAdmin }, clock] = await Promise.all([describeLeaving(viewing), getViewerClock()]);

  return (
    <Page
      width="form"
      header={<PageHeader title="Leave the community" back={{ href: "/profile/privacy", label: "Privacy and consent" }} />}
    >
      <FlashBanner error={error} />
      <div className="flex flex-col gap-5 text-[length:var(--text-body)] text-[var(--text)]">
        {lastAdmin && (
          <Banner tone="warning">
            Nobody else holds the Admins task. After you leave, nobody can change the settings until somebody takes it on, so ask someone first.
          </Banner>
        )}
        <div className="flex flex-col gap-2">
          <p className="font-medium">What is deleted</p>
          <p className="text-[var(--text-muted)]">
            How you sign in, your contact details, the answers on your profile, your application and what was written about it, forms you filled in with
            your name, your own calendar entries, and what you agreed to.
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <p className="font-medium">What stays</p>
          <p className="text-[var(--text-muted)]">
            What you wrote and did for the community, such as comments, notes, pages, answers in assemblies and on tasks, votes and money, without your name on it. So do
            concerns about safety. If something you or somebody else wrote names you, ask the community to change it.
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <p className="font-medium">What you let go of</p>
          {tasks.length === 0 && shifts.length === 0 ? (
            <p className="text-[var(--text-muted)]">You hold no tasks and no coming shifts.</p>
          ) : (
            <ul className="list-disc pl-5">
              {tasks.map((t) => (
                <li key={t.id}>
                  <Link href={`/tasks/${t.id}`} className={LINK}>
                    {t.title}
                  </Link>
                </li>
              ))}
              {shifts.map((s) => (
                <li key={s.id}>
                  {s.title}, {clock.dateTime(s.startsAt)}
                </li>
              ))}
            </ul>
          )}
          <p className="text-[var(--text-muted)]">You also come off events that haven&rsquo;t started yet.</p>
        </div>
        <div className="flex flex-col gap-2">
          <p className="font-medium">Before you go</p>
          <ul className="list-disc pl-5 text-[var(--text-muted)]">
            <li>
              {/* Not a Link: this is a file, and nothing should fetch it ahead of the click. */}
              <a href="/api/data-copy" download className={LINK}>
                Download your data
              </a>
              . Afterwards you can&rsquo;t.
            </li>
            <li>If you owe the community money, or it owes you, settle it first. Without your name nobody can tell whose it was.</li>
          </ul>
        </div>
        <form action={leaveAction} className="flex flex-col gap-4">
          <CheckField name="keepName" label="Keep my name on what I wrote and did. Everything else is still deleted." />
          <CheckField name="sure" required label="I want to leave, and I know this can't be undone." />
          <FormActions cancelHref="/profile/privacy">
            <SubmitButton className={BUTTON_DESTRUCTIVE}>Leave the community</SubmitButton>
          </FormActions>
        </form>
      </div>
    </Page>
  );
}
