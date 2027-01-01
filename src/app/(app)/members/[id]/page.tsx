import Link from "next/link";
import { eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { db } from "@/db";
import { emergencyAccessLog, member } from "@/db/schema";
import { getViewingContext } from "@/lib/view-as";
import { getVisibleContactMethods, listEmergencyOnlyContactMethods } from "@/lib/contact-methods";
import { getMostRecentActivation, listEmergencyAnswers } from "@/lib/emergency-access";
import { Banner, BUTTON_PRIMARY, INPUT, LABEL } from "@/components/ui/kit";
import { activateEmergencyAccessAction, addEmergencyAccessExplanationAction } from "./actions";
import { requestTime } from "@/lib/request-time";
import EmptyState from "@/components/ui/EmptyState";
import Page from "@/components/ui/Page";
import { Avatar } from "@/components/ui/Avatar";
import { personColumns } from "@/lib/person-columns";
import PageHeader from "@/components/ui/PageHeader";

type EmergencyAccessLogRow = typeof emergencyAccessLog.$inferSelect;

export const dynamic = "force-dynamic";

// A fresh activation stays "live" on this page for a few minutes so a
// slow page load or a follow-up explanation edit doesn't need a second
// real activation — after that it's gone, same as the rest of this
// flow: it's a real logged act each time, not a standing unlock.
const ACTIVATION_WINDOW_MS = 5 * 60 * 1000;

export default async function MemberPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ activated?: string; error?: string }>;
}) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) {
    redirect(await loginUrl());
  }

  const { id } = await params;
  if (id === viewing.id) {
    redirect("/profile");
  }
  const { activated, error } = await searchParams;

  const [target] = await db
    .select({ ...personColumns, communityId: member.communityId, leftAt: member.leftAt })
    .from(member)
    .where(eq(member.id, id));

  if (!target || target.communityId !== viewing.communityId) {
    notFound();
  }

  if (target.leftAt) {
    return (
      <Page width="content" header={<PageHeader title={target.name} back={{ href: "/members", label: "Members" }} />}>
        <EmptyState>This person is no longer a member. What they wrote and did here stays, and nothing else about them is kept to show.</EmptyState>
      </Page>
    );
  }

  const visibleMethods = await getVisibleContactMethods(viewing, target.id);
  // Counted up front so the form can label the reason field as required
  // rather than letting the server bounce the submit — a refusal the
  // person can't see coming reads as a broken button, and the field is
  // the whole accountability mechanism, so it has to be asked for
  // deliberately rather than discovered.
  const emergencyAnswers = await listEmergencyAnswers(target.id);
  const explanationRequired = emergencyAnswers.length > 0;

  // Reveal emergency-only methods only right after a real, fresh
  // activation this member just performed — proven by a recent
  // EmergencyAccessLog row, never by anything carried in the URL
  // itself (the redirect after activating only ever passes a plain
  // `activated=1` marker, not the contact values).
  let revealedMethods: Awaited<ReturnType<typeof listEmergencyOnlyContactMethods>> = [];
  let revealedAnswers: Awaited<ReturnType<typeof listEmergencyAnswers>> = [];
  let recentLog: EmergencyAccessLogRow | null = null;
  if (activated === "1") {
    const mostRecent = await getMostRecentActivation(viewing, target.id);
    if (mostRecent && requestTime() - mostRecent.activatedAt.getTime() < ACTIVATION_WINDOW_MS) {
      recentLog = mostRecent;
      revealedMethods = await listEmergencyOnlyContactMethods(target.id);
      revealedAnswers = emergencyAnswers;
    }
  }

  return (
    <Page width="content">
      <PageHeader
        title={
          <span className="flex items-center gap-4">
            <Avatar person={target} size={64} />
            <span className="min-w-0 break-words">{target.name}</span>
          </span>
        }
        back={{ href: "/members", label: "Members" }} />
      {error && (
        <div className="mt-4">
          <Banner tone="danger">{error}</Banner>
        </div>
      )}

      <section className="mt-6">
        <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">Contact methods</h2>
        {visibleMethods.length === 0 && (
          <p className="mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">Nothing visible to you right now.</p>
        )}
        <ul className="mt-2 flex flex-col gap-1">
          {visibleMethods.map((m) => (
            <li key={m.id} className="text-[length:var(--text-body)] text-[var(--text)]">
              {m.type}: {m.value}
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-6">
        <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">Emergency access</h2>
        <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
          Any member can activate this to reveal {target.name}&rsquo;s emergency-only contact info
          when it&rsquo;s genuinely needed. Both of you are notified, and every activation is
          logged — see your <Link href="/dashboard" className="text-[var(--accent-1)] hover:underline">Dashboard</Link> for recent activity.
          {explanationRequired && (
            <>
              {" "}
              {target.name} has {emergencyAnswers.length === 1 ? "a question" : `${emergencyAnswers.length} questions`}{" "}
              marked for emergency access, so the reason is required before activating —{" "}
              {viewing.name === target.name ? "they" : "they"}&rsquo;ll be told it was read.
            </>
          )}
        </p>

        {recentLog && (
          <div className="mt-3">
            <Banner tone="success">
              <p className="font-medium">Revealed just now:</p>
              {revealedMethods.length === 0 ? (
                <p className="mt-1 opacity-80">{target.name} hasn&rsquo;t set any emergency-only method.</p>
              ) : (
                <ul className="mt-1 flex flex-col gap-1">
                  {revealedMethods.map((m) => (
                    <li key={m.id}>
                      {m.type}: {m.value}
                    </li>
                  ))}
                </ul>
              )}
              {revealedAnswers.length > 0 && (
                <>
                  <p className="mt-2 font-medium">
                    {target.name}&rsquo;s emergency answers ({revealedAnswers.length}):
                  </p>
                  {/* Answering one of these is what consented to this read
                      — there's no separate box anyone ticked, exactly as a
                      filled-in emergency contact method has no opt-out from
                      being reachable. Not answering was the only refusal. */}
                  <p className="mt-1 text-[length:var(--text-meta)] opacity-80">
                    Answering these is what agreed to them being readable in an emergency.
                  </p>
                  <ul className="mt-1 flex flex-col gap-1">
                    {revealedAnswers.map((a) => (
                      <li key={a.questionId}>
                        {a.label}: <span className="font-medium">{a.value}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <form action={addEmergencyAccessExplanationAction} className="mt-2">
                <input type="hidden" name="targetMemberId" value={target.id} />
                <input type="hidden" name="logId" value={recentLog.id} />
                <label className="flex flex-col gap-1">
                  <span className={LABEL}>Explanation (can be added or edited any time)</span>
                  <input type="text" name="explanation" defaultValue={recentLog.explanation ?? ""} className={INPUT} />
                </label>
                <button type="submit" className={`${BUTTON_PRIMARY} mt-2 w-fit`}>
                  Save explanation
                </button>
              </form>
            </Banner>
          </div>
        )}

        <form action={activateEmergencyAccessAction} className="mt-3 flex flex-col gap-2">
          <input type="hidden" name="targetMemberId" value={target.id} />
          <label className="flex flex-col gap-1">
            <span className={LABEL}>
              {explanationRequired
                ? "Why — required, because a member's answer is about to be read"
                : "Why (optional — can be added after the fact instead)"}
            </span>
            <input
              type="text"
              name="explanation"
              className={INPUT}
              // Required in the HTML too, not only on the server. The
              // server check is the one that matters, but a field the
              // browser lets you skip and the server then rejects is the
              // worst of both.
              required={explanationRequired}
            />
          </label>
          <button type="submit" className={`${BUTTON_PRIMARY} w-fit`}>
            Activate emergency access
          </button>
        </form>
      </section>
    </Page>
  );
}
