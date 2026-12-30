import Link from "next/link";
import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { and, eq, ne } from "drizzle-orm";
import { db } from "@/db";
import { cycle, member } from "@/db/schema";
import { getViewingContext } from "@/lib/view-as";
import { getCommunity } from "@/lib/settings";
import { isModuleEnabled } from "@/lib/modules";
import {
  getMyRecruitmentSubscription,
  getRecruitmentApplicationForm,
  isRecruitmentTaskHolder,
  listApplicationAlerts,
  listApplicationsForEvaluation,
  listConversationsForEvaluation,
  listHeldRecruitmentScopes,
  listOpenInterviewsForSubscriber,
  listOutstandingReferralInvites,
} from "@/lib/recruitment";
import type { FormField } from "@/lib/forms";
import { ForbiddenError } from "@/lib/errors";
import { resolveAppUrlFromHeaders } from "@/lib/app-url";
import {
  askMembersToSupportAction,
  confirmInterviewAction,
  markInterviewHeldAction,
  setRecruitmentSubscriptionAction,
  submitArrivalEvaluationAction,
  submitEvaluationAction,
  supportApplicationAction,
} from "./actions";
import EmptyState from "@/components/ui/EmptyState";
import FlashBanner from "@/components/ui/FlashBanner";
import { Field } from "@/components/ui/Form";
import Modal from "@/components/ui/Modal";
import Section from "@/components/ui/Section";
import SelectField from "@/components/ui/SelectField";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { BUTTON_GHOST, BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, CheckField, INPUT, LABEL, Tag, type Tone } from "@/components/ui/kit";
import { getViewerClock } from "@/lib/view-clock";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";

export const dynamic = "force-dynamic";

const LINK = "font-medium text-[var(--accent-1)] hover:underline";
const META = "text-[length:var(--text-meta)] text-[var(--text-muted)]";
// One subject inside an application's card (reports, vouching, interview, decision).
const BLOCK = "flex flex-col gap-2 border-t border-[var(--border)] pt-4";

const RECOMMENDATION_LABEL: Record<string, string> = {
  proceed: "Proceed",
  unsure: "Unsure",
  decline: "Decline",
};

const OUTCOME_TONE: Record<string, Tone> = { proceed: "success", wider_discussion: "warning", decline: "danger" };
const RESOLUTION_TONE: Record<string, Tone> = { accepted: "success", declined: "danger" };

const OUTCOME_LABEL: Record<string, string> = {
  proceed: "Proceed",
  wider_discussion: "Wider discussion",
  decline: "Decline",
};

const RESOLUTION_LABEL: Record<string, string> = {
  accepted: "Accepted",
  declined: "Declined",
};

// §4.3's objection lifecycle, as the evaluators see it. They get the
// note and the state and never the name — the identity is shielded to the
// mediation body (J7), and this list is deliberately the same shape it
// was before the redesign so that the *only* thing that changed for the
// evaluators is that they can no longer wave a standing concern through.
const OBJECTION_STATE_LABEL: Record<string, string> = {
  standing: "standing — with the mediation body",
  cleared: "cleared",
  upheld: "the concern stood, and they didn't join",
  overruled: "overruled by the mediation body",
  withdrawn: "withdrawn by whoever raised it",
  asked_for_more: "the person was asked for more",
  moot: "answered by how the arrival was decided",
};

// See docs/spec.md's Recruitment ("Evaluation + decision logic",
// "Recruitment-mode subscription", "Wider discussion window",
// "Accompaniment", "Rejection templates") and docs/plans/development-plan.md's
// Phases 33-34.
export default async function ApplicationsPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string;
    notice?: string;
  }>;
}) {
  const clock = await getViewerClock();
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) {
    redirect(await loginUrl());
  }

  const { error, notice } = await searchParams;

  const communityRow = await getCommunity(viewing);
  const moduleOn = isModuleEnabled(communityRow, "recruitment");

  const [subscription, isHolder, form, appUrl, openInterviews, heldScopes, cycles] = await Promise.all([
    moduleOn ? getMyRecruitmentSubscription(viewing) : Promise.resolve(null),
    moduleOn ? isRecruitmentTaskHolder(viewing) : Promise.resolve(false),
    moduleOn ? getRecruitmentApplicationForm(viewing) : Promise.resolve(null),
    resolveAppUrlFromHeaders(),
    moduleOn ? listOpenInterviewsForSubscriber(viewing) : Promise.resolve([]),
    moduleOn ? listHeldRecruitmentScopes(viewing) : Promise.resolve(new Set<string | null>()),
    moduleOn
      ? db.select({ id: cycle.id, name: cycle.name }).from(cycle).where(eq(cycle.communityId, viewing.communityId))
      : Promise.resolve([] as { id: string; name: string }[]),
  ]);
  const fields = (form?.fields as FormField[] | undefined) ?? [];
  // Where this holder's recruitment authority reaches (docs/cycle-
  // scope-remediation-plan.md §4.3) — the scope line and per-
  // application cycle tag below both render it.
  const cycleNameById = new Map(cycles.map((c) => [c.id, c.name] as const));
  const heldScopeCycles = cycles.filter((c) => heldScopes.has(c.id));
  const coverageLine = heldScopes.has(null)
    ? "You cover the community-wide scope — every application, event-tagged or not."
    : `You cover only: ${heldScopeCycles.map((c) => c.name).join(", ")}.`;
  let alerts: Awaited<ReturnType<typeof listApplicationAlerts>> = [];
  let full: Awaited<ReturnType<typeof listApplicationsForEvaluation>> = [];
  let conversations: Awaited<ReturnType<typeof listConversationsForEvaluation>> = [];
  let referralInvites: Awaited<ReturnType<typeof listOutstandingReferralInvites>> = [];
  if (moduleOn && isHolder) {
    full = await listApplicationsForEvaluation(viewing);
    conversations = await listConversationsForEvaluation(viewing);
    referralInvites = await listOutstandingReferralInvites(viewing);
  } else if (moduleOn) {
    try {
      alerts = await listApplicationAlerts(viewing);
    } catch (err) {
      if (!(err instanceof ForbiddenError)) throw err;
    }
  }

  // Everybody who could be asked to vouch — loaded only when there is an
  // application to ask about, because it is the whole member list.
  const askable =
    full.length > 0
      ? await db
          .select({ id: member.id, name: member.name })
          .from(member)
          .where(and(eq(member.communityId, viewing.communityId), ne(member.id, viewing.id)))
          .orderBy(member.name)
      : [];

  return (
    <Page
      width="content"
      header={
        <PageHeader
          title="Applications"
          description={moduleOn && isHolder ? coverageLine : undefined}
          actions={
            moduleOn && (
              <form action={setRecruitmentSubscriptionAction}>
                <input type="hidden" name="active" value={(!subscription?.active).toString()} />
                <SubmitButton className={BUTTON_SECONDARY}>
                  {subscription?.active ? "Unsubscribe from alerts" : "Subscribe to alerts"}
                </SubmitButton>
              </form>
            )
          }
        />
      }
    >
      <FlashBanner error={error} notice={notice} />

      {!moduleOn && (
        <EmptyState>
          Recruitment isn&rsquo;t turned on for this community yet. An Admins holder can turn it on under Modules in
          Settings.
        </EmptyState>
      )}

      {moduleOn && (
        <>
          {subscription?.active && openInterviews.length > 0 && (
            <Section title="Interviews gathering availability">
              <ul className="flex flex-col gap-1 text-[length:var(--text-body)]">
                {openInterviews.map((c) => (
                  <li key={c.pollId} className="flex flex-wrap items-center gap-2">
                    <Link href={`/scheduling-polls/${c.pollId}`} className={LINK}>
                      {c.submittedByMe ? "Update your availability" : "Submit your availability"}
                    </Link>
                    {c.submittedByMe && <Tag tone="success">Submitted</Tag>}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {!form && (
            <div className="mt-8 first:mt-0">
              <EmptyState>
                There is no application form yet. An Admins holder can pick one under Recruitment in Settings.
              </EmptyState>
            </div>
          )}

          {form && !isHolder && (
            <Section
              title="Pending applications"
              description="You see that something is pending. Only recruitment-task holders see the answers."
            >
              {alerts.length === 0 && (
                <EmptyState>
                  {subscription?.active ? "Nothing pending." : "Subscribe to alerts to see pending applications here."}
                </EmptyState>
              )}
              <div className="flex flex-col gap-3">
                {alerts.map((a) => (
                  <div key={a.id} className={CARD}>
                    <div className="flex flex-wrap items-center gap-2 text-[length:var(--text-body)] text-[var(--text)]">
                      <span>Submitted {clock.dateTime(a.submittedAt)}</span>
                      <DecisionTags outcome={a.outcome} resolution={a.resolution} />
                    </div>
                    <p className={`mt-1 ${META}`}>
                      {a.evaluationsFiled}/{a.evaluatorsNeeded} evaluations filed
                      {a.widerDiscussionStatus && <> · window {a.widerDiscussionStatus}</>}
                    </p>
                    {a.widerDiscussionStatus === "open" && (
                      <p className="mt-2 text-[length:var(--text-body)] text-[var(--text)]">
                        Anyone can raise a concern while the window is open:{" "}
                        <Link href="/community-check" className={LINK}>
                          see who&rsquo;s waiting on the community
                        </Link>
                        .
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </Section>
          )}

          {form && isHolder && (
            <>
              {referralInvites.length > 0 && (
                <Section
                  title={`Outstanding referral invites (${referralInvites.length})`}
                  description="Whoever uses one applies here. They hold no place in the event until then."
                >
                  <ul className="flex flex-col gap-2">
                    {referralInvites.map((r) => (
                      <li key={`${r.cycleId}:${r.createdAt.toISOString()}`} className={CARD}>
                        <p className="text-[length:var(--text-body)] font-medium text-[var(--text)]">{r.label || "(unlabeled)"}</p>
                        <p className={`mt-0.5 ${META}`}>
                          For {r.cycleName}, created {clock.date(r.createdAt)}
                        </p>
                      </li>
                    ))}
                  </ul>
                </Section>
              )}

              <Section title={`Applications (${full.length})`}>
                {full.length === 0 && <EmptyState>Nothing pending.</EmptyState>}
                <div className="flex flex-col gap-4">
                  {full.map(({ response, evaluations, outcome, evaluationsFiled, evaluatorsNeeded, decision, widerDiscussionStatus, widerDiscussionDeadline, objections, convertedMember, arrival, supports, interview, interviewerIds }) => (
                    <article key={response.id} className={`${CARD} flex flex-col gap-4 text-[length:var(--text-body)] text-[var(--text)]`}>
                      <p className={META}>
                        Submitted {clock.dateTime(response.submittedAt)}
                        {response.cycleId
                          ? `, for ${cycleNameById.get(response.cycleId) ?? "that event"}`
                          : ", not tied to an event"}
                      </p>

                      <dl className="flex flex-col gap-2">
                        {fields.map((f) => {
                          const v = (response.values as Record<string, unknown>)[f.key];
                          const display = Array.isArray(v) ? v.join(", ") : String(v ?? "");
                          return (
                            <div key={f.key}>
                              <dt className={LABEL}>{f.label}</dt>
                              <dd className="whitespace-pre-wrap break-words">{display || "—"}</dd>
                            </div>
                          );
                        })}
                      </dl>

                      <Reports
                        filed={`${evaluationsFiled}/${evaluatorsNeeded} evaluations filed`}
                        outcome={outcome}
                        evaluations={evaluations}
                        viewingId={viewing.id}
                        otherLabel="Another evaluator"
                      />

                      {arrival && (
                        <div className={BLOCK}>
                          <p>
                            <strong className="font-medium">Vouched for by</strong>{" "}
                            {supports.length === 0
                              ? "nobody yet"
                              : supports.map((sp) => `${sp.name} (${sp.knowsPersonally ? "knows them" : "thinks they'd fit"}${sp.knowsPersonally && sp.thinksGoodFit ? ", and thinks they'd fit" : ""})`).join("; ")}
                            {arrival.supportShortcutCount
                              ? ` — ${supports.length} of the ${arrival.supportShortcutCount} that would admit them without the rest`
                              : ""}
                          </p>
                          {!supports.some((sp) => sp.memberId === viewing.id) && (
                            <form action={supportApplicationAction} className="flex flex-wrap items-center gap-x-4 gap-y-2">
                              <input type="hidden" name="arrivalId" value={arrival.id} />
                              <span>I support them:</span>
                              <CheckField name="knowsPersonally" label="I know them" />
                              <CheckField name="thinksGoodFit" label="I think they’d fit" />
                              <SubmitButton className={BUTTON_SECONDARY}>Add my word</SubmitButton>
                            </form>
                          )}
                          <div className="-ml-2.5">
                            <Modal
                              trigger="Ask members who might know them"
                              triggerClassName={BUTTON_GHOST}
                              title="Ask members who might know them"
                              description="Each gets their own email with the link. Nobody else hears anything, and if none answer nothing happens to them."
                            >
                              <form action={askMembersToSupportAction} className="flex flex-col gap-4">
                                <input type="hidden" name="arrivalId" value={arrival.id} />
                                <Field id={`ask-${arrival.id}`} label="Members" hint="Hold Ctrl or Cmd to pick several.">
                                  <select name="memberId" multiple size={6} className={INPUT}>
                                    {askable.map((m) => (
                                      <option key={m.id} value={m.id}>
                                        {m.name}
                                      </option>
                                    ))}
                                  </select>
                                </Field>
                                <SubmitButton className={`${BUTTON_PRIMARY} w-fit`}>Ask them</SubmitButton>
                              </form>
                              <p className={META}>
                                Or hand over the link yourself:{" "}
                                <span className="break-all">
                                  {appUrl}/support/{arrival.supportToken}
                                </span>
                              </p>
                            </Modal>
                          </div>
                        </div>
                      )}

                      {interview && arrival && (
                        <InterviewBlock interview={interview} arrivalId={arrival.id} interviewerIds={interviewerIds} viewingId={viewing.id} />
                      )}

                      <RecommendationForm
                        action={submitEvaluationAction}
                        subject={{ name: "formResponseId", id: response.id }}
                        mine={evaluations.find((e) => e.evaluatorId === viewing.id)}
                      />

                      {decision && (
                        <div className={BLOCK}>
                          <DecisionLine decision={decision} />

                          {widerDiscussionStatus && (
                            <>
                              <p>
                                Wider-discussion window: <strong className="font-medium">{widerDiscussionStatus}</strong>
                                {widerDiscussionDeadline &&
                                  ` (${widerDiscussionStatus === "open" ? "closes" : "closed"} ${clock.dateTime(widerDiscussionDeadline)})`}
                                . It belongs to the community, not to the holders: it ends when nobody has raised a
                                concern by its deadline, or when the mediation body has settled the ones that were.
                              </p>
                              {objections.length > 0 && (
                                <ul className="ml-5 list-disc">
                                  {objections.map((o) => (
                                    <li key={o.id}>
                                      {o.note}{" "}
                                      <span className="text-[var(--text-muted)]">
                                        ({clock.date(o.raisedAt)} · {OBJECTION_STATE_LABEL[o.resolution] ?? o.resolution}
                                        {o.resolutionNote ? ` — ${o.resolutionNote}` : ""})
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              )}
                              {/* §5/J7: while a concern is standing the arrival is the mediation body's.
                                  There is no button here at all — nobody on the recruitment team can wave
                                  a concern through, and a window ends by itself or by mediation. */}
                              {objections.some((o) => o.resolution === "standing") && (
                                <p>
                                  Someone has raised a concern and it <strong className="font-medium">stands</strong> until
                                  the mediation body talks it through. It is not resolved by waiting, and it isn&rsquo;t
                                  yours to resolve.{" "}
                                  <Link href="/recruitment/mediation" className={LINK}>
                                    Open the mediation queue
                                  </Link>
                                  .
                                </p>
                              )}
                            </>
                          )}

                          {decision.resolution === "declined" && arrival && (
                            <p>
                              <Link href={`/recruitment/declined/${arrival.id}`} className={LINK}>
                                {arrival.declineToldAt ? "They have been told — see how" : "Tell them, as the community"}
                              </Link>
                            </p>
                          )}

                          {decision.resolution === "accepted" &&
                            (convertedMember ? (
                              <p>
                                New member created: <strong className="font-medium">{convertedMember.name}</strong>.
                              </p>
                            ) : (
                              <p className="text-[var(--warning)]">
                                No member was created automatically: this application&rsquo;s form isn&rsquo;t tagged with a
                                name or email field.
                              </p>
                            ))}

                          {decision.accompanimentTaskId && (
                            <p>
                              <Link href={`/tasks/${decision.accompanimentTaskId}`} className={LINK}>
                                Accompaniment task
                              </Link>{" "}
                              created.
                            </p>
                          )}
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              </Section>

              {conversations.length > 0 && (
                <Section
                  title={`Conversations without an application (${conversations.length})`}
                  description="People whose lane asks only for a conversation. There is nothing to read: you meet them, and the people who took part report."
                >
                  <div className="flex flex-col gap-4">
                    {conversations.map((item) => (
                      <ConversationCard
                        key={item.arrival.id}
                        item={item}
                        viewingId={viewing.id}
                        cycleName={item.arrival.cycleId ? (cycleNameById.get(item.arrival.cycleId) ?? "that event") : null}
                      />
                    ))}
                  </div>
                </Section>
              )}
            </>
          )}
        </>
      )}
    </Page>
  );
}

function DecisionTags({ outcome, resolution }: { outcome: string | null; resolution: string | null }) {
  return (
    <>
      {outcome && <Tag tone={OUTCOME_TONE[outcome]}>{OUTCOME_LABEL[outcome] ?? outcome}</Tag>}
      {resolution && <Tag tone={RESOLUTION_TONE[resolution]}>{RESOLUTION_LABEL[resolution] ?? resolution}</Tag>}
    </>
  );
}

function DecisionLine({ decision }: { decision: { ruleOutcome: string; resolution: string | null } }) {
  return (
    <p className="flex flex-wrap items-center gap-2">
      <strong className="font-medium">Decision</strong>
      <DecisionTags outcome={decision.ruleOutcome} resolution={decision.resolution} />
    </p>
  );
}

type Evaluation = Awaited<ReturnType<typeof listConversationsForEvaluation>>[number]["evaluations"][number];

function Reports({
  filed,
  outcome,
  evaluations,
  viewingId,
  otherLabel,
}: {
  filed: string;
  outcome: string | null;
  evaluations: Pick<Evaluation, "id" | "evaluatorId" | "recommendation" | "notes">[];
  viewingId: string;
  otherLabel: string;
}) {
  return (
    <div className={BLOCK}>
      <p className="flex flex-wrap items-center gap-2">
        {filed}
        <DecisionTags outcome={outcome} resolution={null} />
      </p>
      {evaluations.length > 0 && (
        <ul className="ml-5 list-disc">
          {evaluations.map((e) => (
            <li key={e.id}>
              {e.evaluatorId === viewingId ? "You" : otherLabel}: {RECOMMENDATION_LABEL[e.recommendation] ?? e.recommendation}
              {e.notes ? ` — ${e.notes}` : ""}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RecommendationForm({
  action,
  subject,
  mine,
}: {
  action: (formData: FormData) => Promise<void>;
  /** The hidden field naming what the report is about: an application, or an arrival without one. */
  subject: { name: "formResponseId" | "arrivalId"; id: string };
  mine: Pick<Evaluation, "recommendation" | "notes"> | undefined;
}) {
  return (
    <form action={action} className={BLOCK}>
      <input type="hidden" name={subject.name} value={subject.id} />
      <Field id={`recommendation-${subject.id}`} label="Your recommendation">
        <SelectField name="recommendation" defaultValue={mine?.recommendation ?? "unsure"} className={`${INPUT} w-fit`}>
          {Object.entries(RECOMMENDATION_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectField>
      </Field>
      <Field id={`notes-${subject.id}`} label="Notes" optional>
        <textarea name="notes" rows={2} defaultValue={mine?.notes ?? ""} className={`${INPUT} max-w-[480px]`} />
      </Field>
      <SubmitButton className={`${BUTTON_SECONDARY} w-fit`}>{mine ? "Update recommendation" : "File recommendation"}</SubmitButton>
    </form>
  );
}

// Where a person's interview is, read live — so a holder looking at the list can see
// whether it's waiting on the person, on holders, or ready to book — and the two things a
// holder does with it. Shared by the applications and by the arrivals that sent none.
type InterviewState = NonNullable<Awaited<ReturnType<typeof listApplicationsForEvaluation>>[number]["interview"]>;
async function InterviewBlock({
  interview,
  arrivalId,
  interviewerIds,
  viewingId,
}: {
  interview: InterviewState;
  arrivalId: string;
  interviewerIds: string[];
  viewingId: string;
}) {
  const clock = await getViewerClock();
  return (
    <div className={BLOCK}>
      <p>
        <strong className="font-medium">Interview:</strong>{" "}
        {interview.confirmed
          ? `booked for ${clock.dateTime(interview.confirmed.start)}${interview.held ? " — it has happened; the people who took part file the reports" : ""}`
          : !interview.poll
            ? "not made yet — conversations are closed, or no recruitment task has been created to file it under"
            : !interview.personHasOffered
              ? "waiting for them to say when they're free"
              : interview.qualifyingSlots.length === 0
                ? "waiting for enough of you to offer a time they're free"
                : `${interview.qualifyingSlots.length} time${interview.qualifyingSlots.length === 1 ? "" : "s"} suit them and enough of you — pick one to book`}
      </p>
      {interview.companions.some((c) => c.status !== "declined") && (
        <p className="text-[var(--text-muted)]">
          {interview.companions
            .filter((c) => c.status !== "declined")
            .map((c) => (c.status === "accepted" ? `${c.name}, who invited them, would like to be there` : `${c.name}, who invited them, has been asked to be there`))
            .join("; ")}
          . They are company, not an interviewer, and never stop a time being booked.
          {interview.confirmed && interview.companionsAttending.length > 0 && ` ${interview.companionsAttending.join(" and ")} will be at this one.`}
        </p>
      )}
      {interview.poll && !interview.confirmed && (
        <p className="text-[var(--text-muted)]">
          <Link href="/recruitment/availability" className={LINK}>
            Your standing availability
          </Link>{" "}
          counts here automatically, or offer times for just this one on{" "}
          <Link href={`/scheduling-polls/${interview.poll.id}`} className={LINK}>
            its poll
          </Link>
          .
        </p>
      )}
      {!interview.confirmed && interview.qualifyingSlots.length > 0 && (
        <form action={confirmInterviewAction} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="arrivalId" value={arrivalId} />
          <SelectField name="slot" aria-label="Interview time" defaultValue={interview.qualifyingSlots[0]} className={`${INPUT} max-w-full`}>
            {interview.qualifyingSlots.map((slot) => (
              <option key={slot} value={slot}>
                {clock.dateTime(slot)}
                {interview.slotNotes[slot] ? ` — ${interview.slotNotes[slot]}` : ""}
              </option>
            ))}
          </SelectField>
          <SubmitButton className={BUTTON_SECONDARY}>Book this time</SubmitButton>
        </form>
      )}
      {interview.confirmed && !interview.held && interviewerIds.includes(viewingId) && (
        <form action={markInterviewHeldAction}>
          <input type="hidden" name="arrivalId" value={arrivalId} />
          <SubmitButton className={BUTTON_SECONDARY}>It happened</SubmitButton>
        </form>
      )}
    </div>
  );
}

// An arrival whose lane asks only for a conversation has no application to read, so what
// a holder is shown is the person, where their conversation is, and the reports on it.
type Conversation = Awaited<ReturnType<typeof listConversationsForEvaluation>>[number];
async function ConversationCard({ item, viewingId, cycleName }: { item: Conversation; viewingId: string; cycleName: string | null }) {
  const clock = await getViewerClock();
  const { arrival, evaluations, outcome, evaluationsFiled, evaluatorsNeeded, decision, supports, interview, interviewerIds, concerns, windowDeadline } = item;
  return (
    <article className={`${CARD} flex flex-col gap-4 text-[length:var(--text-body)] text-[var(--text)]`}>
      <div>
        <h3 className="text-[length:var(--text-heading)] font-medium">{arrival.name}</h3>
        <p className={`mt-0.5 break-words ${META}`}>
          {arrival.email} · arrived {clock.dateTime(arrival.createdAt)}
          {cycleName ? `, for ${cycleName}` : ", not tied to an event"}
        </p>
      </div>
      <Reports
        filed={`${evaluationsFiled}/${evaluatorsNeeded} reports filed`}
        outcome={outcome}
        evaluations={evaluations}
        viewingId={viewingId}
        otherLabel="Another interviewer"
      />
      {supports.length > 0 && (
        <p>
          <strong className="font-medium">Vouched for by</strong> {supports.map((sp) => sp.name).join(", ")}
        </p>
      )}
      {interview && <InterviewBlock interview={interview} arrivalId={arrival.id} interviewerIds={interviewerIds} viewingId={viewingId} />}
      {interview?.held && (
        <RecommendationForm
          action={submitArrivalEvaluationAction}
          subject={{ name: "arrivalId", id: arrival.id }}
          mine={evaluations.find((e) => e.evaluatorId === viewingId)}
        />
      )}
      {decision && <DecisionLine decision={decision} />}
      {windowDeadline && (
        <p>
          Community check open until {clock.dateTime(windowDeadline)}.{" "}
          {concerns.some((c) => c.resolution === "standing") ? (
            <>
              A concern stands until the{" "}
              <Link href="/recruitment/mediation" className={LINK}>
                mediation body
              </Link>{" "}
              has talked it through; it isn&rsquo;t yours to resolve.
            </>
          ) : (
            "Anyone can raise a concern in the window."
          )}
        </p>
      )}
    </article>
  );
}
