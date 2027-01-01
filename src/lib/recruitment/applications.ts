import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  admission,
  communityInvite,
  cycle,
  form,
  formResponse,
  member,
  recruitmentApplicationInvite,
  recruitmentSubscription,
  task,
  taskAssignment,
} from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { AppError, ConflictError, ForbiddenError, NotFoundError } from "../errors";
import { requireModuleEnabled } from "../modules";
import { notify } from "../notifications/dispatch";
import { listGrantingTaskIds } from "../permissions";
import { getForm, submitPublicFormResponse } from "../forms";
import { computeArrivalOutcome, computeRecruitmentOutcome } from "./evaluations";
import { entryRefusal, getCycleJoiningState, type CycleJoiningState } from "./joining";
import { getCommunityRow, isRecruitmentTaskHolder, listHeldRecruitmentScopes, requireRecruitmentTaskHolder } from "./access";
import { getArrivalDecision, getRecruitmentDecision } from "./decisions";
import { getOpenCheck, getWiderDiscussionWindow, listConcerns, listConcernsForArrival } from "./community-check";
import { consensusDisclosure, consensusWindowFor, recordApplicationConsent } from "./consensus";
import { listSupports } from "./support";
import { getInterviewers, getInterviewState } from "./interviews";
import { attachArrivalToPairing, createPairings, resolvePairingForApplication } from "./pairs";
import { assertEmailFreeToArrive, createAdmissionArrival, personFromApplication } from "./admission";
import { declarationFromInvite, resolveInviteLane, resolvePublicLane, type AdmissionLane } from "./admission-lanes";
import type { FormField } from "../forms";
import { holdsGrants } from "../grant-pause";
import { membersOf } from "../members/current";

type Member = typeof memberTable.$inferSelect;

export async function getRecruitmentApplicationForm(actor: Member) {
  const communityRow = await getCommunityRow(actor.communityId);
  if (!communityRow.recruitmentApplicationFormId) {
    return null;
  }
  return getForm(actor, communityRow.recruitmentApplicationFormId);
}

// Public — no actor. Used by /apply, which has no member session to
// scope a lookup through.
export async function getRecruitmentApplicationFormPublic(communityId: string) {
  const communityRow = await getCommunityRow(communityId);
  if (!communityRow.recruitmentApplicationFormId) {
    return null;
  }
  const [formRow] = await db
    .select()
    .from(form)
    .where(and(eq(form.id, communityRow.recruitmentApplicationFormId), eq(form.communityId, communityId)));
  return formRow ?? null;
}

export const submitRecruitmentApplicationInput = z.object({
  values: z.record(z.string(), z.unknown()),
  // Optional — see src/db/schema/recruitment.ts's
  // recruitmentApplicationInvite comment for why an applicant might
  // reference an invite link here instead of just redeeming it.
  inviteToken: z.string().min(1).nullable().optional(),
  // The cycle this application is for (§4.3/8c): null = the community's
  // general, cycle-less door. When set, the cycle's own joining config
  // gates the submission and the response is tagged with the cycle.
  cycleId: z.string().uuid().nullable().optional(),
  // §2a — which public lane this is for (`/apply` or `/apply/<slug>`).
  // Null = the default public lane at `/apply`.
  publicSlug: z.string().min(1).nullable().optional(),
  // §2.8 — "who are you sticking with", for an applicant naming another
  // applicant. The link that carries this is the pairing link, and the
  // pair is recorded at the funnel: the platform never decides anything
  // from it (J9), it only exists so the two humans can be offered a
  // shared interview and can see each other's name.
  pairingToken: z.string().min(1).nullable().optional(),
  // §2.8 — names the *members* this applicant is coming with. Each one
  // gets a pairing link; a member who opens it sees the support view.
  pairingMemberIds: z.array(z.string().uuid()).max(20).default([]),
  // J10's binding consent, for a public lane the community set to
  // community_check. Read and ticked on /apply itself (there is no
  // redemption step for somebody who applied on their own), and stored
  // with the exact disclosure that was shown.
  consentAccepted: z.boolean().optional(),
  disclosure: z.string().optional(),
});
export type SubmitRecruitmentApplicationInput = z.input<typeof submitRecruitmentApplicationInput>;
export type ParsedRecruitmentApplicationInput = z.output<typeof submitRecruitmentApplicationInput>;

// Public — no actor. Always resolves the form id itself from the
// Community/Cycle config rather than accepting one from request input —
// see submitPublicFormResponse's own comment for why that matters.
//
// Takes the schema's *input* type, not its output, so a caller can
// submit just the answers and let the defaults (no pairing, no consent,
// no cycle) apply — which is the shape the plain /apply form and the
// public JSON API both actually send.
// Who is told when an application comes in: everyone with the standing alert
// subscription on, and whoever holds a recruitment task that covers it (a
// cycle-less one covers every cycle; a cycle's own covers its applications).
// The spec: "On submission, everyone subscribed to recruitment notifications is
// alerted with a link." Where recruitment is open to everyone, only the
// subscribers are named rather than the whole community.
async function listApplicationAlertRecipientIds(communityId: string, cycleId: string | null): Promise<string[]> {
  const subscribers = await db
    .select({ id: recruitmentSubscription.memberId })
    .from(recruitmentSubscription)
    .innerJoin(member, eq(member.id, recruitmentSubscription.memberId))
    .where(and(eq(recruitmentSubscription.active, true), membersOf(communityId)));
  const ids = new Set(subscribers.map((r) => r.id));

  const grantingTaskIds = await listGrantingTaskIds(communityId, "recruitment");
  if (grantingTaskIds.length > 0) {
    const holders = await db
      .select({ memberId: taskAssignment.memberId })
      .from(taskAssignment)
      .innerJoin(task, eq(task.id, taskAssignment.taskId))
      .where(
        and(
          inArray(task.id, grantingTaskIds),
          eq(taskAssignment.isShadow, false),
          holdsGrants,
          cycleId === null ? isNull(task.cycleId) : or(isNull(task.cycleId), eq(task.cycleId, cycleId)),
        ),
      );
    for (const h of holders) ids.add(h.memberId);
  }
  return [...ids];
}

// After the application is stored, and best-effort: an application nobody was
// rung about still stands and is on the recruitment page. Says only that one is
// waiting, never who from or what they wrote, since a subscriber who doesn't
// hold the task isn't allowed to read the answers.
async function notifyRecruiters(communityId: string, cycleId: string | null, formResponseId: string) {
  try {
    await notify({
      category: "application_received",
      recipientIds: await listApplicationAlertRecipientIds(communityId, cycleId),
      push: {
        title: "A new application is waiting",
        body: "Open the recruitment page to see where it stands.",
        url: "/recruitment",
        tag: `application:${formResponseId}`,
      },
    });
  } catch (err) {
    console.error("[recruitment] could not alert the recruiters", err);
  }
}

export async function submitRecruitmentApplication(
  communityId: string,
  input: SubmitRecruitmentApplicationInput,
) {
  const communityRow = await getCommunityRow(communityId);
  requireModuleEnabled(communityRow, "recruitment");

  // Validated up front, before resolving the door or creating the
  // FormResponse — an invalid token should never leave behind an
  // orphaned, unlinked application the applicant then has to notice and
  // resubmit.
  let invite: typeof communityInvite.$inferSelect | undefined;
  if (input.inviteToken) {
    [invite] = await db
      .select()
      .from(communityInvite)
      .where(and(eq(communityInvite.token, input.inviteToken), eq(communityInvite.communityId, communityId)));
    if (!invite) {
      throw new NotFoundError("Invite link not found");
    }
    if (invite.revokedAt) {
      throw new ConflictError("This invite link has been revoked");
    }
    if (invite.redeemedAt) {
      throw new ConflictError("This invite link has already been used");
    }
    if (invite.expiresAt && invite.expiresAt < new Date()) {
      throw new ConflictError("This invite link has expired");
    }
  }
  const pairing = input.pairingToken
    ? await resolvePairingForApplication(input.pairingToken)
    : null;
  if (input.pairingToken && !pairing) {
    throw new NotFoundError("That pairing link isn't valid any more");
  }
  if (pairing && pairing.communityId !== communityId) {
    throw new AppError("That pairing link belongs to another community");
  }

  // Which door does this submission knock on (§4.3/8c)? A cycle-targeted
  // application gates on the cycle's own joining state (period + door +
  // capacity room); the general application gates on the community-wide
  // door toggles. An invite's own event, when it has one, decides the event.
  let targetCycleId = input.cycleId ?? null;
  if (invite?.cycleId) {
    if (input.cycleId && input.cycleId !== invite.cycleId) {
      throw new AppError("This invite is for a different event");
    }
    targetCycleId = invite.cycleId;
  }
  if (pairing?.cycleId && !targetCycleId) {
    targetCycleId = pairing.cycleId;
  }
  const joining = targetCycleId ? await getCycleJoiningState(communityId, targetCycleId) : null;

  // Which lane is this application on? An invite's own, found from what the
  // inviter declared; otherwise the public lane the link points at
  // (docs/plans/admission-flow.md §2a). Resolved among the lanes open *here*, so an
  // event that hasn't opened a lane doesn't take people through it.
  let lane: AdmissionLane;
  if (invite) {
    const resolved = await resolveInviteLane(communityId, targetCycleId, declarationFromInvite(invite));
    if (!resolved) {
      throw new ConflictError(
        "This invitation can't be used right now — the community isn't taking this kind of invitation at the moment. Your link is kept, so try again later.",
      );
    }
    lane = resolved;
  } else {
    const resolved = await resolvePublicLane(communityId, targetCycleId, input.publicSlug ?? null);
    if (!resolved) {
      throw new AppError(
        targetCycleId ? "This event isn't taking public applications" : "This community isn't taking public applications right now",
      );
    }
    lane = resolved;
  }
  // The doors, now that the lane is known: the same check creating an invite and
  // opening one make, so the three can never disagree (docs/plans/admission-flow.md §6).
  const refusal = await entryRefusal({ communityId, cycleId: targetCycleId, lane, via: "application", withInvite: Boolean(invite) });
  if (refusal) throw new AppError(refusal);

  if (!lane.applicationRequired) {
    // A lane without an application is entered another way: an invite's own
    // join page, which asks for just an email.
    throw new AppError("This lane doesn't ask for an application — use the invite's own join link instead");
  }

  // A community-check lane requires the applicant's own consent before
  // anything is created (§5: the arrival is announced once consent is given).
  if (lane.verification === "community_check" && !input.consentAccepted) {
    throw new AppError(
      "Applying through this door means your arrival is announced to the community — read the disclosure and tick the box to go on",
    );
  }

  const formId = joining?.cycle.recruitmentApplicationFormId ?? communityRow.recruitmentApplicationFormId;
  if (!formId) {
    throw new AppError("No application form is configured for this Community yet");
  }

  // The arrival holds the applicant's name and email (§4) — the Member they
  // become does not exist yet — and they come from the form, so a form that
  // can't produce them could take an application and never admit anyone. It
  // is refused here, before anything is stored, rather than after.
  const [formRow] = await db.select().from(form).where(and(eq(form.id, formId), eq(form.communityId, communityId)));
  const fields = (formRow?.fields ?? []) as FormField[];
  if (!fields.some((f) => f.isNameField) || !fields.some((f) => f.isEmailField)) {
    throw new AppError(
      "This community's application form needs a question marked as the applicant's name and one marked as their email before it can take applications",
    );
  }
  const person = personFromApplication(fields, input.values);
  if (!person) {
    throw new AppError("Please give your name and a valid email address");
  }
  await assertEmailFreeToArrive(communityId, person.email);

  // The FormResponse is the artifact the arrival carries; the arrival is the
  // thing that moves through the funnel.
  const formResponseCreated = await submitPublicFormResponse(formId, { values: input.values });

  // Record consent if this is a community-check lane (§5: consent is
  // recorded with the exact disclosure the person read).
  if (lane.verification === "community_check") {
    const { communityName, windowHours } = await consensusWindowFor(communityId);
    await recordApplicationConsent(
      formResponseCreated.id,
      input.disclosure?.trim() || consensusDisclosure(communityName, windowHours),
    );
  }

  let tagged = formResponseCreated;
  if (joining) {
    const [updated] = await db
      .update(formResponse)
      .set({ cycleId: joining.cycle.id })
      .where(eq(formResponse.id, formResponseCreated.id))
      .returning();
    tagged = updated;
  }

  // The invite is the vouch behind this application. It is spent now — an
  // application is what redeeming an invite on an application lane *is* —
  // and linked, so the inviter's marks feed the outcome either way.
  if (invite) {
    await db
      .insert(recruitmentApplicationInvite)
      .values({ formResponseId: formResponseCreated.id, communityInviteId: invite.id });
    await db.update(communityInvite).set({ redeemedAt: new Date() }).where(eq(communityInvite.id, invite.id));
  }

  const { arrival, token } = await createAdmissionArrival({
    communityId,
    cycleId: targetCycleId,
    email: person.email,
    name: person.name,
    lane,
    route: invite ? "invite" : "application",
    inviteId: invite?.id ?? null,
    formResponseId: formResponseCreated.id,
    applicationSubmitted: true,
    consentGiven: lane.verification === "community_check",
  });

  // §2.8 — the pair is a fact recorded at the funnel. Nothing reads it
  // to make a decision; it exists so two humans can be shown each other's
  // name and offered one interview between them.
  if (pairing) {
    await attachArrivalToPairing(pairing.token, arrival.id);
  }
  const pairingMemberIds = input.pairingMemberIds ?? [];
  if (invite && pairingMemberIds.length > 0) {
    // The pair needs a `requestedById` — a pairing with nobody behind it
    // isn't a pairing — and the applicant isn't a member yet, so there
    // is no Member row of theirs to point at. The inviter is the person
    // actually standing behind this arrival, so that is who gets named.
    // A public applicant with no invite behind them gets no automatic
    // pairing: the recruitment team can still link the two by hand
    // (§2.8's manual route), which has a real member doing it, rather
    // than the platform inventing a "who is this from?" record.
    await createPairings(
      { communityId, memberId: invite.createdBy },
      { nomineeMemberIds: pairingMemberIds, pokeMemberIds: [], cycleId: targetCycleId, firstArrivalId: arrival.id },
      { requireMember: false },
    );
  }

  await notifyRecruiters(communityId, targetCycleId, formResponseCreated.id);

  return { arrivalId: arrival.id, token, formResponse: tagged, invite };
}

// The form a public join lands on — the cycle's own pointer falling
// back to the community's standing form (§4.3/8c). Shared by /apply's
// page (to render the door/context, or "not accepting" copy instead of
// a form) and its action (to build the fields, then submit).
export type PublicApplicationFormResolution =
  | { kind: "general"; form: typeof form.$inferSelect | null; applicationsOpen: boolean }
  | { kind: "cycle"; form: typeof form.$inferSelect | null; joining: CycleJoiningState };

export async function resolvePublicApplicationForm(
  communityId: string,
  cycleId: string | null,
): Promise<PublicApplicationFormResolution> {
  const communityRow = await getCommunityRow(communityId);
  if (!cycleId) {
    const formRow = communityRow.recruitmentApplicationFormId
      ? await getRecruitmentApplicationFormPublicById(communityId, communityRow.recruitmentApplicationFormId)
      : null;
    return { kind: "general", form: formRow, applicationsOpen: communityRow.recruitmentApplicationsOpen };
  }
  const joining = await getCycleJoiningState(communityId, cycleId);
  const formId = joining.cycle.recruitmentApplicationFormId ?? communityRow.recruitmentApplicationFormId;
  const formRow = formId ? await getRecruitmentApplicationFormPublicById(communityId, formId) : null;
  return { kind: "cycle", form: formRow, joining };
}

export async function getRecruitmentApplicationFormPublicById(communityId: string, formId: string) {
  const [formRow] = await db
    .select()
    .from(form)
    .where(and(eq(form.id, formId), eq(form.communityId, communityId)));
  return formRow ?? null;
}

// The form somebody fills in when the mediation body has asked them for an
// application (docs/plans/admission-flow.md §5, "ask for more"): their event's own, else the
// community's. No door is checked — they are already in the funnel, and the doors
// govern entering it.
export async function getAskedApplicationForm(arrival: typeof admission.$inferSelect) {
  const communityRow = await getCommunityRow(arrival.communityId);
  let formId = communityRow.recruitmentApplicationFormId;
  if (arrival.cycleId) {
    const [cycleRow] = await db.select({ formId: cycle.recruitmentApplicationFormId }).from(cycle).where(eq(cycle.id, arrival.cycleId));
    formId = cycleRow?.formId ?? formId;
  }
  return formId ? getRecruitmentApplicationFormPublicById(arrival.communityId, formId) : null;
}

/**
 * The application somebody was asked for. It is attached to the arrival they already
 * are — name and email stay what they were admitted to the funnel with — and from
 * here the funnel is the ordinary one: a conversation if one was asked for, then
 * reports, then a decision.
 */
export async function submitAskedApplication(token: string, values: Record<string, unknown>) {
  const [arrival] = await db.select().from(admission).where(eq(admission.token, token));
  if (!arrival) throw new NotFoundError("This page isn't valid any more");
  if (arrival.admittedMemberId || arrival.declinedAt || arrival.withdrawnAt) {
    throw new ConflictError("This request to join has already finished");
  }
  if (!arrival.requiredApplication || arrival.applicationSubmittedAt) {
    throw new ConflictError("There's no application waiting to be sent");
  }
  const formRow = await getAskedApplicationForm(arrival);
  if (!formRow) throw new AppError("No application form is configured for this community yet");
  const created = await submitPublicFormResponse(formRow.id, { values });
  if (arrival.cycleId) {
    await db.update(formResponse).set({ cycleId: arrival.cycleId }).where(eq(formResponse.id, created.id));
  }
  const [claimed] = await db
    .update(admission)
    .set({ formResponseId: created.id, applicationSubmittedAt: new Date() })
    .where(and(eq(admission.id, arrival.id), isNull(admission.formResponseId)))
    .returning();
  if (!claimed) throw new ConflictError("An application has already been sent");
  await notifyRecruiters(claimed.communityId, claimed.cycleId, created.id);
  // A conversation asked for with it can be arranged now there is an application to
  // be about; best-effort like every place the poll is made.
  if (claimed.requiredInterview) {
    try {
      const { ensureInterviewPoll } = await import("./interviews");
      await ensureInterviewPoll(claimed.id);
    } catch (err) {
      console.error("[admission] could not make the interview poll", err);
    }
    const [withPoll] = await db.select().from(admission).where(eq(admission.id, claimed.id));
    return withPoll ?? claimed;
  }
  return claimed;
}

// Human-readable door enforcement for a resolved application surface —
// the /apply action runs this to turn a shut or unconfigured door into
// a clean redirect error; the page uses the resolution's bare state to
// render "not accepting" copy instead of a form.
export function requireApplicationDoorOpen(resolution: PublicApplicationFormResolution) {
  if (resolution.kind === "general") {
    if (!resolution.form) {
      throw new AppError("No application form is configured for this Community yet");
    }
    if (!resolution.applicationsOpen) {
      throw new AppError("This community isn't accepting applications right now");
    }
    return;
  }
  if (!resolution.form) {
    throw new AppError("No application form is configured for this event yet");
  }
  const { joining } = resolution;
  if (joining.atCapacity) {
    throw new AppError("This event is full — no capacity left for new applications");
  }
  if (!joining.periodOpen) {
    throw new AppError("Applications for this event aren't open right now");
  }
  if (!joining.cycle.applicationsOpen) {
    throw new AppError("Applications for this event are closed");
  }
}

async function isSubscribed(actor: Member): Promise<boolean> {
  const [row] = await db
    .select({ active: recruitmentSubscription.active })
    .from(recruitmentSubscription)
    .where(eq(recruitmentSubscription.memberId, actor.id));
  return Boolean(row?.active);
}

// "On submission, every member with an active RecruitmentSubscription
// gets alerted" — this codebase's existing "visible flag surfaced on a
// page, not a push notification" posture. A subscriber who doesn't
// hold the recruitment task sees that something's pending, never the
// applicant's actual answers — that's holder-only, via
// listApplicationsForEvaluation below.
export async function listApplicationAlerts(actor: Member) {
  const communityRow = await getCommunityRow(actor.communityId);
  if (!communityRow.recruitmentApplicationFormId) {
    return [];
  }
  const isHolder = await isRecruitmentTaskHolder(actor);
  if (!isHolder && !(await isSubscribed(actor))) {
    throw new ForbiddenError("Subscribe to recruitment alerts, or hold the recruitment task, to see this");
  }

  const responses = await db
    .select({ id: formResponse.id, submittedAt: formResponse.submittedAt })
    .from(formResponse)
    .where(eq(formResponse.formId, communityRow.recruitmentApplicationFormId))
    .orderBy(desc(formResponse.submittedAt));

  return Promise.all(
    responses.map(async (r) => {
      const { outcome, evaluationsFiled, evaluatorsNeeded } = await computeRecruitmentOutcome(communityRow, r.id);
      const decision = await getRecruitmentDecision(r.id);
      return {
        id: r.id,
        submittedAt: r.submittedAt,
        evaluationsFiled,
        evaluatorsNeeded,
        outcome,
        resolution: decision?.resolution ?? null,
        widerDiscussionStatus: (await getWiderDiscussionWindow(r.id))?.status ?? null,
      };
    }),
  );
}

// Holder-only — the arrivals a lane brought in *without* an application (it asks only
// for a conversation), which are evaluated like any other: the interview, the reports
// from the people who took part, the decision. They have no form answers to show, so
// what is listed is the person, how they came and where they are. Scoped like the
// applications are.
export async function listConversationsForEvaluation(actor: Member) {
  await requireRecruitmentTaskHolder(actor);
  const communityRow = await getCommunityRow(actor.communityId);
  const heldScopes = await listHeldRecruitmentScopes(actor);
  const arrivals = await db
    .select()
    .from(admission)
    .where(
      and(
        eq(admission.communityId, actor.communityId),
        eq(admission.requiredEvaluation, true),
        isNull(admission.formResponseId),
        isNull(admission.admittedMemberId),
        isNull(admission.declinedAt),
        isNull(admission.withdrawnAt),
      ),
    )
    .orderBy(desc(admission.createdAt));
  const covered = arrivals.filter((a) => heldScopes.has(null) || (a.cycleId !== null && heldScopes.has(a.cycleId)));
  return Promise.all(
    covered.map(async (arrival) => {
      const { outcome, evaluationsFiled, evaluatorsNeeded, evaluations } = await computeArrivalOutcome(communityRow, arrival.id);
      const decision = await getArrivalDecision(arrival.id);
      const interview = arrival.requiredInterview ? await getInterviewState(arrival) : null;
      const interviewers = arrival.requiredInterview && interview?.confirmed ? await getInterviewers(arrival) : [];
      const window = await getOpenCheck(arrival.id);
      return {
        arrival,
        evaluations,
        outcome,
        evaluationsFiled,
        evaluatorsNeeded,
        decision,
        supports: await listSupports(arrival.id),
        interview,
        interviewerIds: interviewers.map((m) => m.id),
        concerns: await listConcernsForArrival(actor, arrival.id),
        windowDeadline: window?.deadline ?? null,
      };
    }),
  );
}

// Holder-only — full applicant answers, filed evaluations, the
// live-computed outcome, and (once reached) the persisted decision
// plus any objections, one row per pending application. Scoped by the
// holder's recruitment placement (docs/plans/archive/cycle-scope-remediation-plan.md
// §4.3): a cycle-placed holder sees only that cycle's applications
// (formResponse.cycleId in their held scopes); a holder of the
// cycle-less community/evergreen task sees every application — its own
// cycle's and untagged — the same filter feedback's
// listPostCycleFeedbackResponses already builds.
export async function listApplicationsForEvaluation(actor: Member) {
  await requireRecruitmentTaskHolder(actor);
  const communityRow = await getCommunityRow(actor.communityId);
  if (!communityRow.recruitmentApplicationFormId) {
    return [];
  }

  const heldScopes = await listHeldRecruitmentScopes(actor);
  const conditions = [eq(formResponse.formId, communityRow.recruitmentApplicationFormId)];
  if (!heldScopes.has(null)) {
    conditions.push(
      inArray(
        formResponse.cycleId,
        [...heldScopes].filter((c): c is string => c !== null),
      ),
    );
  }

  const responses = await db
    .select()
    .from(formResponse)
    .where(and(...conditions))
    .orderBy(desc(formResponse.submittedAt));

  return Promise.all(
    responses.map(async (response) => {
      const { outcome, evaluationsFiled, evaluatorsNeeded, evaluations } = await computeRecruitmentOutcome(
        communityRow,
        response.id,
      );
      const decision = await getRecruitmentDecision(response.id);
      const objections = decision ? await listConcerns(actor, response.id) : [];
      const widerDiscussionWindow = await getWiderDiscussionWindow(response.id);
      // The vouches on this application, shown to everyone evaluating it whether or
      // not the lane's support shortcut is reached (docs/plans/admission-flow.md §2).
      const [arrival] = await db
        .select({
          id: admission.id,
          supportToken: admission.supportToken,
          supportShortcutCount: admission.supportShortcutCount,
          declineToldAt: admission.declineToldAt,
        })
        .from(admission)
        .where(eq(admission.formResponseId, response.id));
      const supports = arrival ? await listSupports(arrival.id) : [];
      // Where this application's interview is, read live — so a holder looking at the
      // list can see whether it's waiting on the person, on holders, or ready to book.
      const [fullArrival] = arrival ? await db.select().from(admission).where(eq(admission.id, arrival.id)) : [];
      const interview = fullArrival?.requiredInterview ? await getInterviewState(fullArrival) : null;
      const interviewers = fullArrival?.requiredInterview && interview?.confirmed ? await getInterviewers(fullArrival) : [];
      const convertedMember = decision?.convertedMemberId
        ? await db.select().from(member).where(eq(member.id, decision.convertedMemberId)).then((rows) => rows[0] ?? null)
        : null;
      return {
        response,
        evaluations,
        outcome,
        evaluationsFiled,
        evaluatorsNeeded,
        decision,
        widerDiscussionStatus: widerDiscussionWindow?.status ?? null,
        widerDiscussionDeadline: widerDiscussionWindow?.deadline ?? null,
        objections,
        convertedMember,
        arrival: arrival ?? null,
        supports,
        interview,
        interviewerIds: interviewers.map((m) => m.id),
      };
    }),
  );
}
