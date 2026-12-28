import Link from "next/link";
import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { cycle } from "@/db/schema";
import { getViewingContext } from "@/lib/view-as";
import { getCommunity } from "@/lib/settings";
import { isAdmin } from "@/lib/settings/admins";
import { isModuleEnabled } from "@/lib/modules";
import {
  describeRecruitmentAuthority,
  getCycleJoiningState,
  getMyRecruitmentSubscription,
  getRecruitmentApplicationForm,
  isRecruitmentTaskHolder,
  listApplicationAlerts,
  listOpenInterviewsForSubscriber,
  getRecruitmentPipeline,
  isMediationMember,
  listStandingConcernSummaries,
} from "@/lib/recruitment";
import { listPairings, listSharedInterviewOffers } from "@/lib/recruitment/pairs";
import { listLanes } from "@/lib/recruitment/admission-lanes";
import { listFailedArrivalEmails } from "@/lib/email/failures";
import { listDeclined } from "@/lib/recruitment/decline-message";
import { answerSharedInterviewAction, linkArrivalsAction, setAccompanimentOfferAction } from "./actions";
import { accompanimentOffer, ACCOMPANIMENT_OFFER_MAX } from "@/db/schema";
import SelectField from "@/components/ui/SelectField";
import { ForbiddenError } from "@/lib/errors";
import { resolveAppUrlFromHeaders } from "@/lib/app-url";
import { Banner, BUTTON_SECONDARY, CARD, INPUT, Tag } from "@/components/ui/kit";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { getViewerClock } from "@/lib/view-clock";

export const dynamic = "force-dynamic";

const PAIR_LABEL: Record<string, string> = {
  awaiting_applicant: "waiting on them",
  awaiting_accept: "waiting on a yes",
  accepted: "confirmed",
  declined: "turned down",
};

// The stage names are admission-stage.ts's (docs/plans/admission-flow.md §4) — the same
// ones the person's own page and the dashboard read — in the holders' words.
const STAGE_LABEL: Record<string, string> = {
  entered: "Just arrived",
  awaiting_consent: "Waiting for their consent",
  check_pending: "Community check open",
  application_submitted: "Application in",
  interview_scheduled: "Interview booked",
  interview_held: "Interview done — reports due",
  evaluation_in_progress: "Reports coming in",
  decision_pending: "Decision pending",
  wider_discussion: "Wider discussion open",
  admitted: "Admitted",
  waitlisted: "Waiting for a place",
  declined: "Declined",
  withdrawn: "Stopped by them",
};

const OUTCOME_LABEL: Record<string, string> = {
  proceed: "Proceed",
  wider_discussion: "Wider discussion",
  decline: "Decline",
};

function timeSince(date: Date): string {
  const days = Math.floor((Date.now() - new Date(date).getTime()) / 86_400_000);
  if (days < 1) return "today";
  return days === 1 ? "1 day" : `${days} days`;
}

const TH = "border-b border-[var(--border)] px-2 py-2 text-left text-[length:var(--text-micro)] font-semibold uppercase tracking-wide text-[var(--text-muted)]";
const TD = "border-b border-[var(--border)] px-2 py-2 text-[var(--text)]";

// How many per-event door rows to resolve on this page. The hub is a
// summary, not an index of every event the community has ever run — an
// old closed event still in `cycle` is not news, and getCycleJoiningState
// costs a few queries apiece, so the list is deliberately truncated with
// a "and N more" line rather than resolved in full.
const MAX_EVENT_ROWS = 6;

// "Not a community-wide view" is the right rule for the *pipeline* — it
// is one person's working queue of other people's applicants. It was the
// wrong rule for the *page*: this route is the Recruitment nav entry for
// every member, so a member without the task used to arrive, read a title
// saying "Recruitment pipeline", and then be told the view wasn't visible
// to them. Every link out of the sidebar's Recruitment item that the nav
// config claims is "reachable from within Recruitment itself" also wasn't
// (/invites had no route in from here at all), and the one state that
// actually needed reporting — nobody is staffing Recruitment — was
// invisible to everyone including whoever could fix it.
//
// So this is now a hub: the shared "how do people get in" facts every
// member can act on, the authority state (staffed / unstaffed / ungranted),
// and the pipeline only for whoever can actually work it. Ordering is
// deliberate — a member who can't hold the task is the common case and
// gets the most useful content; the pipeline is the last section, not the
// page's premise.
export default async function RecruitmentHubPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; offerSaved?: string }>;
}) {
  const { error, offerSaved } = await searchParams;
  const clock = await getViewerClock();
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) {
    redirect(await loginUrl());
  }

  const communityRow = await getCommunity(viewing);
  const moduleOn = isModuleEnabled(communityRow, "recruitment");

  if (!moduleOn) {
    return (
      <Page width="content">
        <PageHeader title="Recruitment" />
        <p className="mt-4 text-[length:var(--text-body)] text-[var(--text-muted)]">
          Recruitment isn&rsquo;t turned on for this Community yet — a current Admins holder can
          enable it under Modules on the Settings screen.
        </p>
      </Page>
    );
  }

  const [isHolder, admin, authority, form, subscription, openInterviews, appUrl, openCycles] = await Promise.all([
    isRecruitmentTaskHolder(viewing),
    isAdmin(viewing),
    describeRecruitmentAuthority(viewing.communityId),
    getRecruitmentApplicationForm(viewing),
    getMyRecruitmentSubscription(viewing),
    listOpenInterviewsForSubscriber(viewing),
    resolveAppUrlFromHeaders(),
    // Open (not closed) events only, newest first — a closed event admits
    // nobody, so its doors are not worth a row here.
    db
      .select({ id: cycle.id, name: cycle.name })
      .from(cycle)
      .where(and(eq(cycle.communityId, viewing.communityId), isNull(cycle.closedAt)))
      .orderBy(cycle.startedAt),
  ]);

  // How many newcomers this member could accompany at each open event
  // (docs/plans/getting-started-plan.md D8) — the same answer the
  // getting-started walkthrough asks for, changeable here any time.
  const offers = communityRow.accompanimentEnabled
    ? await db
        .select({ cycleId: accompanimentOffer.cycleId, capacity: accompanimentOffer.capacity })
        .from(accompanimentOffer)
        .where(eq(accompanimentOffer.memberId, viewing.id))
    : [];
  const offerByCycle = new Map(offers.map((o) => [o.cycleId, o.capacity]));

  const shownCycles = openCycles.slice(0, MAX_EVENT_ROWS);
  const hiddenCycleCount = openCycles.length - shownCycles.length;
  const eventRows = await Promise.all(
    shownCycles.map(async (c) => ({ cycle: c, state: await getCycleJoiningState(viewing.communityId, c.id) })),
  );

  let pipeline = null;
  let declined: Awaited<ReturnType<typeof listDeclined>> = [];
  let missedEmail = new Set<string>();
  if (isHolder) {
    pipeline = await getRecruitmentPipeline(viewing);
    declined = await listDeclined(viewing);
    const failedEmails = await listFailedArrivalEmails(viewing);
    missedEmail = new Set([...failedEmails.personal, ...failedEmails.shared].map((p) => p.arrivalId));
  }

  // §2.6/§5.4's three addition panels, holder-only like the pipeline
  // itself. The objection counts are the load-bearing part: the hub is
  // where somebody would otherwise assume a concern is theirs, and the
  // whole point of the redesign is that it isn't — it is the mediation
  // body's, and the hub says so in as many words.
  let standingObjections: Awaited<ReturnType<typeof listStandingConcernSummaries>> = [];
  let pairings: Awaited<ReturnType<typeof listPairings>> = [];
  let sharedOffers: Awaited<ReturnType<typeof listSharedInterviewOffers>> = [];
  let isMediationMemberNow = false;
  if (isHolder) {
    [standingObjections, pairings, sharedOffers, isMediationMemberNow] = await Promise.all([
      listStandingConcernSummaries(viewing),
      listPairings(viewing),
      listSharedInterviewOffers(viewing),
      isMediationMember(viewing),
    ]);
  }

  // A non-holder's own view: "something is pending", never the answers.
  // listApplicationAlerts enforces holder-or-subscriber and throws for
  // anyone else, which is the correct rule for the list itself — the hub
  // just doesn't treat "not subscribed" as an error worth surfacing.
  let alerts: Awaited<ReturnType<typeof listApplicationAlerts>> = [];
  if (!isHolder) {
    try {
      alerts = await listApplicationAlerts(viewing);
    } catch (err) {
      if (!(err instanceof ForbiddenError)) throw err;
    }
  }

  const canAct = isHolder || admin;
  const { open, grants, holders, evaluatorCount, needsTaskToFileUnder } = authority;
  const hasForm = Boolean(form);
  // The contradiction this hub exists partly to surface: a lane needs N reports
  // per person, but only a current holder of a recruitment-granted task can file
  // one. evaluatorCount counts the distinct holders across every task granting
  // recruitment, so it grows when the community grants the module on a second
  // task (any module may be granted by several, plan §2.3). A lane needing 2
  // with one holder can never get its reports and every arrival on it waits for ever.
  // Held back rather than auto-widened: opening evaluation to everyone is a real
  // policy decision for the community, so the interface reports the gap, naming
  // the lane, instead of resolving it. An open module makes evaluatorCount
  // infinite and so never trips this — which is correct, because open *is* the
  // resolution.
  const unreachableLanes = !open && evaluatorCount > 0
    ? (await listLanes(communityRow.id)).filter((l) => l.reportsNeeded !== null && l.reportsNeeded > evaluatorCount)
    : [];
  const evaluationUnreachable = unreachableLanes.length > 0;

  return (
    <Page width="content">
      <PageHeader
        title="Recruitment"
        description="How people get into this Community — the doors that are open, and who is looking after the applications that come through them."
      />

      {error && (
        <div className="mt-4">
          <Banner tone="danger">{error}</Banner>
        </div>
      )}

      {/* 1. The shared, always-true part. Every member can act on all of
          this, which is the point: the old page had nothing here. */}
      <section className="mt-6">
        <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">Bringing someone in</h2>
        <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
          {hasForm
            ? "Anyone can apply, and any member can create a single-use invite link."
            : "Any member can still create a single-use invite link — an Admins holder picks an application form under Recruitment on the Settings screen."}
        </p>

        <div className="mt-3 space-y-3">
          <div className={CARD}>
            <div className="flex flex-wrap items-center gap-2">
              <strong className="text-[var(--text)]">Public applications</strong>
              <Tag tone={communityRow.recruitmentApplicationsOpen ? "success" : "warning"}>
                {communityRow.recruitmentApplicationsOpen ? "open" : "closed"}
              </Tag>
            </div>
            <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
              {hasForm
                ? "Anyone with the link can fill in the form and become an applicant — no account needed to start."
                : "No application form is configured, so there is nothing to apply with yet."}
            </p>
            {hasForm && (
              <p className="mt-1 text-[length:var(--text-body)] text-[var(--text)]">
                Share <span className="break-all">{appUrl}/apply</span>
              </p>
            )}
            <Link href="/invites" className={`${BUTTON_SECONDARY} mt-2 inline-block`}>
              Create an invite link
            </Link>
          </div>
        </div>
      </section>

      {/* 2. Per-event doors. The community-level toggle only says the
          community hasn't closed its doors; an event can still be full or
          explicitly shut, and that used to only be discoverable on the
          event's own participation page. */}
      {eventRows.length > 0 && (
        <section className="mt-6">
          <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">Events accepting people</h2>
          <ul className="mt-3 flex flex-col gap-2">
            {eventRows.map(({ cycle: c, state }) => {
              const admitting = state.applicationsOpen || state.invitesOpen;
              return (
                <li key={c.id} className={CARD}>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/${c.id}/participation`}
                      className="text-[length:var(--text-heading)] font-medium text-[var(--text)] hover:underline"
                    >
                      {c.name}
                    </Link>
                    <Tag tone={admitting ? "success" : "neutral"}>{admitting ? "admitting" : "closed"}</Tag>
                    {state.applicationsOpen && <Tag tone="accent">applications</Tag>}
                    {state.invitesOpen && <Tag tone="accent">invites</Tag>}
                  </div>
                  <p className="mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                    {state.capacity === null
                      ? "No capacity limit"
                      : state.remainingCapacity !== null && state.remainingCapacity > 0
                        ? `${state.remainingCapacity} of ${state.capacity} places left`
                        : "Full"}
                    {state.holds > 0 && ` · ${state.holds} place${state.holds === 1 ? "" : "s"} held by an outstanding invite`}
                    {!admitting && state.atCapacity && " · at capacity"}
                  </p>
                </li>
              );
            })}
          </ul>
          {hiddenCycleCount > 0 && (
            <p className="mt-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
              And {hiddenCycleCount} more open event{hiddenCycleCount === 1 ? "" : "s"} — see{" "}
              <Link href="/participation" className="text-[var(--accent-1)] hover:underline">
                Events
              </Link>
              .
            </p>
          )}
        </section>
      )}

      {/* 3. The authority state — the thing the old page could not report.
          Three distinct stuck states, and they need different fixes, so
          they get different copy. */}
      {/* The "no task grants this" warning is only true when the module is
          also not open. An open Community is staffed by definition, so
          showing it here would say "nobody can evaluate applications" about
          a Community where everyone can — the exact self-contradiction this
          hub exists to end. */}
      {grants.length === 0 && !open && (
        <section className="mt-6">
          <Banner tone="warning">
            No task grants Recruitment, so nobody can evaluate applications or answer the inquiry inbox.
            {admin ? (
              <>
                {" "}
                Grant one under{" "}
                <Link href="/settings?tab=permissions" className="underline">
                  Access &amp; permissions
                </Link>
                , or turn on{" "}
                <Link href="/settings?tab=permissions" className="underline">
                  everyone has this permission
                </Link>
                .
              </>
            ) : (
              <> A current Admins holder can grant one, or open it to everyone, under Access &amp; permissions.</>
            )}
          </Banner>
        </section>
      )}

      {/* The other half of the open story, and the one that is genuinely a
          gap: an open module has no granting task, and both decision
          side-effects take their branchId from that task. There is no
          member- or cycle-scoped branch to fall back on, so a real interview
          poll and a real accompaniment task are not created. Reported rather
          than filed under an arbitrary branch. */}
      {open && needsTaskToFileUnder && canAct && (
        <section className="mt-6">
          <Banner tone="warning">
            Recruitment is open to everyone, so applications can be evaluated and decided — but no
            task grants Recruitment, and the interview and the accompaniment task are filed under that
            task&rsquo;s branch. Without one, those two are not created.
            {admin ? (
              <>
                {" "}
                Grant one under{" "}
                <Link href="/settings?tab=permissions" className="underline">
                  Access &amp; permissions
                </Link>
                .
              </>
            ) : (
              <> A current Admins holder can grant one under Access &amp; permissions.</>
            )}
          </Banner>
        </section>
      )}

      {grants.length > 0 && holders.length === 0 && !open && (
        <section className="mt-6">
          <Banner tone="warning">
            {grants.length === 1 ? (
              <>
                <Link href={`/tasks/${grants[0].taskId}`} className="underline">
                  {grants[0].taskTitle}
                </Link>{" "}
                grants Recruitment, but nobody is holding it right now — so applications aren&rsquo;t
                being evaluated.
              </>
            ) : (
              <>
                {grants.length} tasks grant Recruitment, but none of them is held right now — so
                applications aren&rsquo;t being evaluated.
              </>
            )}{" "}
            {canAct ? "Open the task to see how to put yourself forward." : "A member can put themselves forward for it."}
          </Banner>
        </section>
      )}

      {/* 4. The evaluator-count contradiction, reported rather than
          resolved. Only worth saying to someone who can act on it — for a
          plain member it's a settings problem, not their problem. */}
      {evaluationUnreachable && canAct && (
        <section className="mt-6">
          <Banner tone="warning">
            {unreachableLanes.map((l) => `“${l.name}” needs ${l.reportsNeeded} reports`).join(", ")} per person, but only{" "}
            {evaluatorCount} {evaluatorCount === 1 ? "person is" : "people are"} currently able to file one — so
            nobody on {unreachableLanes.length === 1 ? "that lane" : "those lanes"} can ever be decided and they wait
            indefinitely. Either lower the reports the lane needs, or widen who may report — see{" "}
            <Link href="/settings?tab=recruitment" className="underline">
              Recruitment settings
            </Link>
            .
          </Banner>
        </section>
      )}

      {/* 5. Where to actually do things. This is the routing the nav
          config assumed existed ("reachable from within Recruitment
          itself") and /invites in particular had none of. */}
      <section className="mt-6">
        <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">Your part in it</h2>
        <ul className="mt-3 flex flex-col gap-2">
          <li className={CARD}>
            <Link href="/applications" className="text-[length:var(--text-heading)] font-medium text-[var(--text)] hover:underline">
              Applications
            </Link>
            <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
              {isHolder
                ? "Full applicant answers, your recommendations, decisions and the wider-discussion window."
                : "Subscribe to see that something is pending and to offer your availability for interviews."}
            </p>
          </li>
          <li className={CARD}>
            <Link href="/community-check" className="text-[length:var(--text-heading)] font-medium text-[var(--text)] hover:underline">
              Community check
            </Link>
            <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
              Raise a concern about someone whose arrival the community has a say in. It goes privately to the mediation body.
            </p>
          </li>
          <li className={CARD}>
            <Link href="/invites" className="text-[length:var(--text-heading)] font-medium text-[var(--text)] hover:underline">
              Invites
            </Link>
            <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
              {isHolder
                ? "Your invite links, plus the inquiry inbox."
                : "Create invite links and see the ones you've made."}
            </p>
          </li>
        </ul>

        {!isHolder && (
          <p className="mt-3 text-[length:var(--text-body)] text-[var(--text-muted)]">
            {subscription?.active ? (
              <>
                You&rsquo;re subscribed to application alerts
                {openInterviews.length > 0 && (
                  <>
                    {" "}and have{" "}
                    {openInterviews.length === 1 ? "an interview" : `${openInterviews.length} interviews`} still
                    gathering availability —{" "}
                    <Link
                      href={`/scheduling-polls/${openInterviews[0].pollId}`}
                      className="text-[var(--accent-1)] hover:underline"
                    >
                      submit yours
                    </Link>
                    .
                  </>
                )}
              </>
            ) : (
              <>
                Subscribing on{" "}
                <Link href="/applications" className="text-[var(--accent-1)] hover:underline">
                  Applications
                </Link>{" "}
                gets you a say: alerts when something is pending, and the ability to object while wider
                discussion is open. You can&rsquo;t see applicants&rsquo; own answers without the task.
              </>
            )}
          </p>
        )}

        {communityRow.accompanimentEnabled && openCycles.length > 0 && (
          <div className="mt-5" id="accompanying">
            <h3 className="text-[length:var(--text-heading)] font-medium text-[var(--text)]">Accompanying newcomers</h3>
            <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
              How many new people could you accompany at each event? About an hour a week each. Nobody is assigned from
              this — it puts your name forward when someone joins, until you&rsquo;re accompanying that many.
            </p>
            {offerSaved && (
              <div className="mt-2" role="status">
                <Banner tone="success">Saved.</Banner>
              </div>
            )}
            <ul className="mt-2 flex flex-col gap-2">
              {openCycles.map((c) => (
                <li key={c.id}>
                  <form action={setAccompanimentOfferAction} className="flex flex-wrap items-center gap-2">
                    <input type="hidden" name="cycleId" value={c.id} />
                    <label htmlFor={`offer-${c.id}`} className="min-w-[10rem] text-[length:var(--text-body)] text-[var(--text)]">
                      {c.name}
                    </label>
                    <SelectField
                      id={`offer-${c.id}`}
                      name="capacity"
                      defaultValue={offerByCycle.has(c.id) ? String(offerByCycle.get(c.id)) : ""}
                      className={`${INPUT} w-fit`}
                    >
                      <option value="" disabled>
                        Not answered
                      </option>
                      {Array.from({ length: ACCOMPANIMENT_OFFER_MAX + 1 }, (_, n) => (
                        <option key={n} value={String(n)}>
                          {n === 0 ? "None this time" : n === 1 ? "1 person" : `${n} people`}
                        </option>
                      ))}
                    </SelectField>
                    <button type="submit" className={BUTTON_SECONDARY}>
                      Save
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* 6. What a subscriber can see, if they asked to see it. The same
          "pending, not answers" rule /applications renders — the hub
          summarises rather than duplicating the objection forms, which
          live on /applications. */}
      {!isHolder && subscription?.active && (
        <section className="mt-6">
          <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">
            Pending applications ({alerts.length})
          </h2>
          {alerts.length === 0 && (
            <p className="mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">Nothing pending.</p>
          )}
          {alerts.length > 0 && (
            <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
              Stage only — you&rsquo;re not a current recruitment-task holder, so not the
              applicant&rsquo;s own answers.
            </p>
          )}
          {alerts.length > 0 && (
            <ul className="mt-3 flex flex-col gap-2">
              {alerts.map((a) => (
                <li key={a.id} className={CARD}>
                  <p className="text-[length:var(--text-body)] text-[var(--text)]">
                    Submitted {clock.date(a.submittedAt)} ·{" "}
                    {a.evaluationsFiled}/{a.evaluatorsNeeded} evaluations filed
                    {a.outcome && (
                      <>
                        {" "}· <strong>{OUTCOME_LABEL[a.outcome] ?? a.outcome}</strong>
                      </>
                    )}
                    {a.widerDiscussionStatus && <> · window {a.widerDiscussionStatus}</>}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {alerts.some((a) => a.widerDiscussionStatus === "open") && (
            <p className="mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">
              A wider-discussion window is open — you can object to one of these on{" "}
              <Link href="/applications" className="text-[var(--accent-1)] hover:underline">
                Applications
              </Link>
              .
            </p>
          )}
        </section>
      )}

      {/* 7. Holder-only, and last: the working queue. */}
      {isHolder && (
        <>
          <section className="mt-6">
            <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">Context</h2>
            <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
              Informational only — never a scoring formula. What &ldquo;balanced&rdquo; means for
              this group is a human call.
            </p>
            {pipeline?.capacity ? (
              <p className="mt-2 text-[length:var(--text-body)] text-[var(--text)]">
                Capacity {pipeline.capacity.capacity ?? "unset"} · {pipeline.capacity.comingCount} coming
                this event
                {pipeline.capacity.holds > 0 && ` · ${pipeline.capacity.holds} held`}
                {pipeline.capacity.remainingCapacity !== null && (
                  <>
                    {" · "}
                    {pipeline.capacity.remainingCapacity < 0
                      ? `${-pipeline.capacity.remainingCapacity} over capacity`
                      : `${pipeline.capacity.remainingCapacity} remaining`}
                  </>
                )}
              </p>
            ) : (
              <p className="mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">
                No current event — remaining capacity isn&rsquo;t tracked.
              </p>
            )}

            {pipeline && pipeline.composition.tierCounts.length > 0 && (
              <p className="mt-1 text-[length:var(--text-body)] text-[var(--text)]">
                Tiers: {pipeline.composition.tierCounts.map((t) => `${t.name} ${t.count}`).join(" · ")}
              </p>
            )}
            {pipeline && pipeline.composition.branchSpread.length > 0 && (
              <p className="mt-1 text-[length:var(--text-body)] text-[var(--text)]">
                Branches:{" "}
                {pipeline.composition.branchSpread.map((b) => `${b.name} ${b.memberCount}`).join(" · ")}
              </p>
            )}
          </section>

          <section className="mt-6">
            <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">
              Candidates ({pipeline?.candidates.length ?? 0})
            </h2>
            {pipeline?.candidates.length === 0 && (
              <p className="mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">Nobody in flight right now.</p>
            )}
            {pipeline && pipeline.candidates.length > 0 && (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full border-collapse text-[length:var(--text-body)]">
                  <thead>
                    <tr>
                      <th className={TH}>Who</th>
                      <th className={TH}>Stage</th>
                      <th className={TH}>Time in stage</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pipeline.candidates.map((c) => (
                      <tr key={c.id} className="hover:bg-[var(--surface-sunken)]">
                        <td className={TD}>
                          {c.name}
                          <span className="block text-[length:var(--text-micro)] text-[var(--text-muted)]">
                            {c.laneName ?? "—"} · arrived {clock.date(c.submittedAt)}
                          </span>
                        </td>
                        <td className={TD}>
                          <span className="flex flex-wrap items-center gap-2">
                            {STAGE_LABEL[c.stage] ?? c.stage}
                            {c.needsAction && <Tag tone="warning">{c.actionLabel ?? "needs action"}</Tag>}
                            {missedEmail.has(c.id) && (
                              <Link href="/recruitment/undelivered">
                                <Tag tone="danger">an email didn&rsquo;t arrive</Tag>
                              </Link>
                            )}
                          </span>
                        </td>
                        <td className={TD}>{timeSince(c.stageSince)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-3 text-[length:var(--text-body)] text-[var(--text-muted)]">
              Evaluate recommendations, manage the wider-discussion window, or view an
              applicant&rsquo;s own answers on{" "}
              <Link href="/applications" className="text-[var(--accent-1)] hover:underline">
                Applications
              </Link>
              .
            </p>
          </section>

          {/* Everyone declined, whichever way it was settled (community-voice
              plan §5.2): each is owed a word from the community, and the
              untold come first. */}
          {declined.length > 0 && (
            <section className="mt-6">
              <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">Declined</h2>
              <p className="mt-1 max-w-[620px] text-[length:var(--text-body)] text-[var(--text-muted)]">
                Nobody is told automatically. Until someone tells them, or says they did, they stay on the to-do list.
              </p>
              <ul className="mt-3 flex flex-col gap-2">
                {declined.map((d) => (
                  <li key={d.id} className={`${CARD} flex flex-wrap items-center justify-between gap-2`}>
                    <span className="text-[length:var(--text-body)] text-[var(--text)]">
                      {d.name}
                      {d.declinedAt && (
                        <span className="block text-[length:var(--text-micro)] text-[var(--text-muted)]">
                          declined {clock.date(d.declinedAt)}
                        </span>
                      )}
                    </span>
                    {d.declineToldAt ? (
                      <Link href={`/recruitment/declined/${d.id}`} className="text-[length:var(--text-meta)] text-[var(--accent-1)] hover:underline">
                        {d.declineTold === "handled" ? "Told another way" : d.declineTold === "before" ? "Before messages" : "Told"}
                      </Link>
                    ) : (
                      <Link href={`/recruitment/declined/${d.id}`} className={BUTTON_SECONDARY}>
                        Tell them
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* §5.4's "the objection state at a glance on the applications
              pipeline". Counts and nothing else: the pipeline is the
              evaluators' surface, and the evaluators are precisely the
              people §2.6's shield keeps away from who objected. So what
              belongs here is "the body has this", and a link to the body
              — not the note, the date, or anything that could be read as
              a hint about who. */}
          {standingObjections.length > 0 && (
            <section className="mt-6">
              <h2 className="flex items-center gap-2 text-[length:var(--text-title)] font-semibold text-[var(--text)]">
                Concerns the community has raised
                <Tag tone="warning">{standingObjections.length} standing</Tag>
              </h2>
              <p className="mt-1 max-w-[620px] text-[length:var(--text-body)] text-[var(--text-muted)]">
                Someone has raised a concern about {standingObjections.length}{" "}
                {standingObjections.length === 1 ? "arrival" : "arrivals"}, and{" "}
                {standingObjections.length === 1 ? "it" : "they"} stand until the mediation body
                talks {standingObjections.length === 1 ? "it" : "them"} through. That is not yours
                to resolve — and you won&rsquo;t be told who raised {standingObjections.length === 1 ? "it" : "them"}.
              </p>
              <ul className="mt-3 flex flex-col gap-1.5">
                {standingObjections.map((o) => (
                  <li key={o.id} className="text-[length:var(--text-body)] text-[var(--text-muted)]">
                    An arrival in its community check —
                    raised {timeSince(o.raisedAt)}{" "}
                    {isMediationMemberNow && (
                      <Link href="/recruitment/mediation" className="text-[var(--accent-1)] hover:underline">
                        Open the mediation queue
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* §2.8's pairing record. Shown because it is a fact the
              humans should see — two applicants who said they were
              coming together — and shown with an explicit statement of
              what it does *not* do, because the most likely misreading of
              a "who are you sticking with" list is that the platform
              decided something. */}
          {pairings.length > 0 && (
            <section className="mt-6">
              <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">Coming together</h2>
              <p className="mt-1 max-w-[620px] text-[length:var(--text-body)] text-[var(--text-muted)]">
                People who named each other as the person they&rsquo;re arriving with. That is all
                this is: a fact, recorded so the two of you can see each other and be offered one
                interview together. Nothing about how either of you is assessed depends on it.
              </p>
              <div className="mt-3 flex flex-col gap-2">
                {pairings.map((p) => (
                  <div key={p.id} className={`${CARD} flex flex-wrap items-center gap-2`}>
                    <span className="text-[length:var(--text-body)] text-[var(--text)]">
                      {p.namer?.name ?? "Someone"} · {p.other ? p.other.name : "nobody yet"}{p.linkedByTeam ? " · linked by the team" : ""}
                    </span>
                    <Tag
                      tone={
                        p.sharedCall === "accepted"
                          ? "success"
                          : p.sharedCall === "offered"
                            ? "accent"
                            : p.status === "accepted"
                              ? "accent"
                              : "neutral"
                      }
                    >
                      {PAIR_LABEL[p.status] ?? p.status}
                      {p.sharedCall === "accepted" ? " · one interview" : ""}
                    </Tag>
                  </div>
                ))}
              </div>
            </section>
          )}

          {pipeline && pipeline.candidates.filter((c) => !["admitted", "declined", "withdrawn"].includes(c.stage)).length >= 2 && (
            <section className="mt-6">
              <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">Link two people who are coming together</h2>
              <p className="mt-1 max-w-[620px] text-[length:var(--text-body)] text-[var(--text-muted)]">
                For two people you know are arriving together who didn&rsquo;t say so. It only records the fact, and waits for one of them to
                confirm it on their own page before they can be offered a single interview.
              </p>
              <form action={linkArrivalsAction} className={`${CARD} mt-3 flex flex-wrap items-end gap-3`}>
                {(["firstArrivalId", "secondArrivalId"] as const).map((name) => (
                  <label key={name} className="flex flex-col gap-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                    {name === "firstArrivalId" ? "One person" : "The other"}
                    <select name={name} required defaultValue="" className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-[length:var(--text-body)] text-[var(--text)]">
                      <option value="" disabled>
                        — choose —
                      </option>
                      {pipeline.candidates
                        .filter((c) => !["admitted", "declined", "withdrawn"].includes(c.stage))
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                    </select>
                  </label>
                ))}
                <button type="submit" className={BUTTON_SECONDARY}>
                  Link them
                </button>
              </form>
            </section>
          )}

          {sharedOffers.length > 0 && (
            <section className="mt-6">
              <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">Shared interviews to offer</h2>
              <p className="mt-1 max-w-[620px] text-[length:var(--text-body)] text-[var(--text-muted)]">
                Both sides of these pairs are at the interview stage. Offering one interview between
                them is opt-in and never automatic — §2.8 is explicit about that, because a joint
                call is the one place a pair could quietly become a stronger unit than either person.
              </p>
              <div className="mt-3 flex flex-col gap-2">
                {sharedOffers.map((o) => (
                  <form key={o.pairId} action={answerSharedInterviewAction} className={`${CARD} flex flex-wrap items-center gap-2`}>
                    <input type="hidden" name="pairId" value={o.pairId} />
                    <span className="text-[length:var(--text-body)] text-[var(--text)]">{o.names.first} and {o.names.second}: one interview</span>
                    <button type="submit" name="accept" value="1" className={BUTTON_SECONDARY}>
                      Offer it
                    </button>
                    <button type="submit" name="accept" value="0" className={BUTTON_SECONDARY}>
                      Leave them separate
                    </button>
                  </form>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </Page>
  );
}
