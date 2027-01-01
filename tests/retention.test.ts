import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { ensureArrivalForApplication } from "@/lib/recruitment/admission";
import { getPollAggregate } from "@/lib/scheduling-polls/availability";
import { NO_FACTS, suggestedNotice } from "@/lib/privacy/template";
import { deleteClosedArrival } from "@/lib/retention/applicants";
import { cutoff, PERIODS, periodText, type PeriodKey } from "@/lib/retention/periods";
import { DELETED_MESSAGE, sweepRetention } from "@/lib/retention/sweep";
import { createFixtures, insertTask, resetDatabase } from "./helpers";

// docs/plans/data-privacy-plan.md §6: what is deleted by itself, and when.

const NOW = new Date("2027-03-15T03:17:00Z");
const DAY = 86_400_000;
/** Either side of a period's edge. */
const over = (key: PeriodKey) => new Date(cutoff(key, NOW).getTime() - DAY);
const within = (key: PeriodKey) => new Date(cutoff(key, NOW).getTime() + DAY);

let f: Awaited<ReturnType<typeof createFixtures>>;
beforeEach(async () => {
  await resetDatabase();
  // These belong to no community, so the reset doesn't reach them.
  await db.delete(s.magicLinkToken);
  await db.delete(s.actionToken);
  f = await createFixtures();
});

let n = 0;
async function arrival(name: string, over: Partial<typeof s.admission.$inferInsert> = {}) {
  n++;
  const [lane] = await db.insert(s.admissionLane).values({ communityId: f.community.id, name: `Lane ${n}`, kind: "public" }).returning();
  const [row] = await db
    .insert(s.admission)
    .values({ communityId: f.community.id, name, email: `a${n}@example.org`, laneId: lane.id, route: "application", token: `t${n}`, supportToken: `s${n}`, ...over })
    .returning();
  return row;
}
const names = async () => (await db.select({ name: s.admission.name }).from(s.admission)).map((r) => r.name).sort();

describe("the periods", () => {
  it("counts calendar months, to the last day of a shorter one", () => {
    expect(cutoff("applicant", new Date("2026-08-31T10:00:00Z")).toISOString()).toBe("2026-02-28T10:00:00.000Z");
    expect(cutoff("engagement", new Date("2028-02-29T10:00:00Z")).toISOString()).toBe("2027-02-28T10:00:00.000Z");
    expect(cutoff("applicant", new Date("2026-07-15T10:00:00Z")).toISOString()).toBe("2026-01-15T10:00:00.000Z");
    expect(cutoff("emailDelivery", new Date("2026-03-15T10:00:00Z")).toISOString()).toBe("2026-02-13T10:00:00.000Z");
  });

  it("are the ones the privacy notice promises", () => {
    const { retention } = suggestedNotice({ ...NO_FACTS, agents: true, signInHost: "login.example.org" });
    // Said in general terms, or of no interest to the person: how long a dead login link lies around.
    const unsaid: PeriodKey[] = ["expiredAccess"];
    const says: Partial<Record<PeriodKey, string>> = {
      applicant: "Your application, if you don't become a member: P after",
      invitation: "An invitation that doesn't lead to an account: P after",
      inquiry: "A message you send us through the form on this site: P after",
      unmatchedSignIn: "Your details from the sign-in service, if you have no account here: P after",
      engagement: "Notes that a request to you went unanswered: after P",
      emergencyAccess: "The record of who opened your emergency details, and of who looked at the app as you: after P",
      viewAs: "of who looked at the app as you: after P",
      messageText: "What a message sent to members says: after P",
      emailDelivery: "The record of which emails we sent you: after P",
      agentCalls: "The list of what a connected AI assistant looked up: after P",
    };
    expect([...Object.keys(says), ...unsaid].sort()).toEqual(Object.keys(PERIODS).sort());
    for (const [key, line] of Object.entries(says)) expect(retention).toContain(line.replace("P", periodText(key as PeriodKey)));
    // One sentence covers both.
    expect(PERIODS.viewAs).toEqual(PERIODS.emergencyAccess);
  });
});

describe("an application that led nowhere", () => {
  it("goes six months after it was closed, and no other does", async () => {
    await arrival("Declined long ago", { declinedAt: over("applicant") });
    await arrival("Withdrew long ago", { withdrawnAt: over("applicant") });
    await arrival("Declined lately", { declinedAt: within("applicant") });
    await arrival("Still waiting", { createdAt: new Date("2020-01-01") });
    await arrival("Admitted", { admittedAt: over("applicant"), admittedMemberId: f.alice.id, declinedAt: over("applicant") });
    expect(await sweepRetention(NOW)).toMatchObject({ applicant: 2 });
    expect(await names()).toEqual(["Admitted", "Declined lately", "Still waiting"]);
  });

  it("takes everything written about the person with it, and leaves the community's own record", async () => {
    const [form] = await db.insert(s.form).values({ communityId: f.community.id, title: "Join", createdBy: f.bob.id, audience: "public", fields: [] }).returning();
    const [response] = await db.insert(s.formResponse).values({ formId: form.id, values: { why: "Trees" } }).returning();
    const [poll] = await db
      .insert(s.schedulingPoll)
      .values({ communityId: f.community.id, branchId: f.branch.id, title: "Interview: Zed Applicant", organizedBy: f.bob.id, resolutionMode: "person_plus_n_holders", rangeStart: "2026-01-01", rangeEnd: "2026-02-01" })
      .returning();
    const [invite] = await db.insert(s.communityInvite).values({ communityId: f.community.id, createdBy: f.bob.id, token: "inv", label: "Zed Applicant", redeemedAt: over("applicant") }).returning();
    const zed = await arrival("Zed Applicant", { declinedAt: over("applicant"), formResponseId: response.id, interviewPollId: poll.id, inviteId: invite.id });
    await db.update(s.schedulingPoll).set({ requiredParticipantIds: [zed.id] }).where(eq(s.schedulingPoll.id, poll.id));
    const facilitate = await insertTask(f.community.id, f.branch.id, f.bob.id, { title: `Facilitate "Interview: Zed Applicant"`, sourcePollId: poll.id, sourcePollRole: "facilitate" });

    await db.insert(s.schedulingEntry).values([{ pollId: poll.id, arrivalId: zed.id }, { pollId: poll.id, memberId: f.bob.id, availableSlots: ["2026-01-05T10:00:00.000Z"] }]);
    await db.insert(s.pollAttendance).values({ pollId: poll.id, memberId: f.bob.id, attended: true, recordedBy: f.bob.id });
    await db.insert(s.callAgendaItem).values({ pollId: poll.id, addedBy: f.bob.id, text: "Ask Zed why" });
    const [summary] = await db.insert(s.callSummary).values({ pollId: poll.id, body: "Zed was nervous" }).returning();
    await db.insert(s.callSummaryRead).values({ summaryId: summary.id, memberId: f.bob.id });
    await db.insert(s.taskComment).values({ taskId: facilitate.id, memberId: f.bob.id, body: "Zed is late" });
    await db.insert(s.taskWikiRevision).values({ taskId: facilitate.id, editedBy: f.bob.id, content: "Zed said…" });
    await db.insert(s.taskResource).values({ taskId: facilitate.id, addedBy: f.bob.id, label: "Zed's site", url: "https://example.org" });
    await db.insert(s.evaluation).values({ arrivalId: zed.id, formResponseId: response.id, evaluatorId: f.bob.id, recommendation: s.recruitmentRecommendationEnum.enumValues[0], notes: "Hm" });
    await db.insert(s.recruitmentDecision).values({ arrivalId: zed.id, formResponseId: response.id, ruleOutcome: "decline", resolution: "declined" });
    await db.insert(s.recruitmentApplicationConsent).values({ formResponseId: response.id, disclosure: "…" });
    await db.insert(s.recruitmentApplicationInvite).values({ formResponseId: response.id, communityInviteId: invite.id });
    await db.insert(s.admissionSupport).values({ arrivalId: zed.id, supporterId: f.alice.id });
    await db.insert(s.interviewCompanion).values({ arrivalId: zed.id, memberId: f.alice.id });
    await db.insert(s.recruitmentPair).values({ communityId: f.community.id, token: "pair", secondArrivalId: zed.id, requestedById: f.alice.id });
    await db.insert(s.emailDelivery).values({ communityId: f.community.id, kind: "admission_received", arrivalId: zed.id, nextAttemptAt: NOW });
    const [check] = await db.insert(s.communityCheck).values({ communityId: f.community.id, arrivalId: zed.id, kind: "entry", onQuiet: "continue", windowHours: 72, deadline: NOW }).returning();
    const [concern] = await db.insert(s.communityCheckConcern).values({ communityId: f.community.id, checkId: check.id, raisedById: f.alice.id, note: "Careful" }).returning();
    await db.insert(s.communityCheckConcernExclusion).values({ concernId: concern.id, memberId: f.bob.id, addedById: f.alice.id });
    await db.insert(s.communityCheckConcernConsent).values({ concernId: concern.id, memberId: f.bob.id });
    await db.insert(s.communityCheckOverruleSupport).values({ concernId: concern.id, memberId: f.bob.id, note: "Zed is fine" });

    expect(await sweepRetention(NOW)).toMatchObject({ applicant: 1, invitation: 1 });

    for (const table of [
      s.admission, s.formResponse, s.evaluation, s.recruitmentDecision, s.recruitmentApplicationConsent, s.recruitmentApplicationInvite, s.admissionSupport,
      s.interviewCompanion, s.recruitmentPair, s.emailDelivery, s.communityCheck, s.communityCheckConcern, s.communityCheckConcernExclusion, s.communityCheckConcernConsent,
      s.communityCheckOverruleSupport, s.callAgendaItem,
      s.callSummary, s.callSummaryRead, s.communityInvite, s.taskComment, s.taskWikiRevision, s.taskResource,
    ]) expect(await db.select().from(table)).toEqual([]);
    // Bob still organised and attended a call.
    const [after] = await db.select().from(s.schedulingPoll);
    expect(after).toMatchObject({ title: "Interview with somebody who applied", requiredParticipantIds: [], organizedBy: f.bob.id });
    expect(await db.select().from(s.pollAttendance)).toHaveLength(1);
    expect(await db.select({ m: s.schedulingEntry.memberId }).from(s.schedulingEntry)).toEqual([{ m: f.bob.id }]);
    const [task] = await db.select().from(s.task).where(eq(s.task.id, facilitate.id));
    expect(task.title).not.toContain("Zed");
    // There is nobody left to interview, so no slot can be booked.
    const { slots } = await getPollAggregate(f.bob, poll.id);
    expect(slots.some((slot) => slot.qualifies)).toBe(false);
  });

  it("leaves the other person's side of a shared interview", async () => {
    const [poll] = await db
      .insert(s.schedulingPoll)
      .values({ communityId: f.community.id, branchId: f.branch.id, title: "Interview: Zed and Yara", organizedBy: f.bob.id, resolutionMode: "person_plus_n_holders", rangeStart: "2026-01-01", rangeEnd: "2026-02-01" })
      .returning();
    const zed = await arrival("Zed", { declinedAt: over("applicant"), interviewPollId: poll.id });
    const yara = await arrival("Yara", { interviewPollId: poll.id });
    await db.update(s.schedulingPoll).set({ requiredParticipantIds: [zed.id, yara.id] }).where(eq(s.schedulingPoll.id, poll.id));
    await db.insert(s.schedulingEntry).values([{ pollId: poll.id, arrivalId: zed.id }, { pollId: poll.id, arrivalId: yara.id }]);
    await sweepRetention(NOW);
    expect(await names()).toEqual(["Yara"]);
    expect(await db.select().from(s.schedulingPoll)).toMatchObject([{ title: "Interview: Yara", requiredParticipantIds: [yara.id] }]);
    expect(await db.select({ a: s.schedulingEntry.arrivalId }).from(s.schedulingEntry)).toEqual([{ a: yara.id }]);
  });

  const applicationForm = async () => {
    const [form] = await db
      .insert(s.form)
      .values({
        communityId: f.community.id, title: "Join", createdBy: f.bob.id, audience: "public",
        fields: [{ key: "n", label: "Name", responseType: "text", isNameField: true }, { key: "e", label: "Email", responseType: "text", isEmailField: true }],
      })
      .returning();
    await db.update(s.community).set({ recruitmentApplicationFormId: form.id }).where(eq(s.community.id, f.community.id));
    return form;
  };
  const apply = async (formId: string, name: string, email: string) =>
    (await db.insert(s.formResponse).values({ formId, values: { n: name, e: email } }).returning())[0];

  it("doesn't come back from a second application by the same address", async () => {
    const form = await applicationForm();
    const first = await apply(form.id, "Zed", "zed@example.org");
    const second = await apply(form.id, "Zed", "ZED@example.org");
    const other = await apply(form.id, "Yara", "yara@example.org");
    await arrival("Zed", { email: "zed@example.org", formResponseId: first.id, declinedAt: over("applicant") });
    await sweepRetention(NOW);
    expect((await db.select({ id: s.formResponse.id }).from(s.formResponse)).map((r) => r.id)).toEqual([other.id]);
    expect(await ensureArrivalForApplication(second.id)).toBeNull();
  });

  it("covers applications declined before arrivals existed, and nobody decided on since", async () => {
    const form = await applicationForm();
    const decided = async (name: string, v: Partial<typeof s.recruitmentDecision.$inferInsert>) => {
      const r = await apply(form.id, name, `${name}@example.org`);
      await db.insert(s.recruitmentDecision).values({ formResponseId: r.id, ruleOutcome: "decline", resolution: "declined", decidedAt: over("applicant"), ...v });
      return r;
    };
    await decided("no-arrival", {});
    await decided("lately", { decidedAt: within("applicant") });
    await decided("accepted", { resolution: "accepted" });
    const made = await arrival("arrival made later");
    await decided("made-later", { arrivalId: made.id });
    const reopened = await arrival("Reopened", { decisionRecordedAt: over("applicant") });
    await decided("reopened", { arrivalId: reopened.id });
    expect(await sweepRetention(NOW)).toEqual({ applicant: 2 });
    expect(await names()).toEqual(["Reopened"]);
    expect((await db.select().from(s.formResponse)).map((r) => (r.values as { n: string }).n).sort()).toEqual(["accepted", "lately", "reopened"]);
  });

  it("finds an interview left behind that no arrival points at", async () => {
    const zed = await arrival("Zed", { declinedAt: over("applicant") });
    await db.insert(s.schedulingPoll).values({
      communityId: f.community.id, branchId: f.branch.id, title: "Interview: Zed", organizedBy: f.bob.id, resolutionMode: "person_plus_n_holders",
      requiredParticipantIds: [zed.id], rangeStart: "2026-01-01", rangeEnd: "2026-02-01",
    });
    await sweepRetention(NOW);
    expect((await db.select().from(s.schedulingPoll))[0].title).not.toContain("Zed");
  });

  it("isn't deleted if it was reopened after the sweep saw it", async () => {
    const a = await arrival("Reopened", { declinedAt: null });
    expect(await deleteClosedArrival(a.id, cutoff("applicant", NOW))).toBe(false);
    expect(await names()).toEqual(["Reopened"]);
  });

  it("handles every table that refers to one", async () => {
    const rows = (await db.execute(sql`
      select c.confrelid::regclass::text as target, c.conrelid::regclass::text || '.' || a.attname as ref
      from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.contype = 'f' and c.confrelid in ('admission'::regclass, 'form_response'::regclass, 'community_check'::regclass, 'community_check_concern'::regclass, 'call_summary'::regclass, 'scheduling_poll'::regclass, 'community_invite'::regclass)
      order by 1, 2`)) as unknown as { target: string; ref: string }[];
    // A new one here: delete it, or unlink it, in src/lib/retention/applicants.ts.
    expect(rows.map((r) => `${r.target} <- ${r.ref}`)).toMatchInlineSnapshot(`
      [
        "admission <- accompaniment.arrival_id",
        "admission <- admission_support.arrival_id",
        "admission <- community_check.arrival_id",
        "admission <- email_delivery.arrival_id",
        "admission <- evaluation.arrival_id",
        "admission <- interview_companion.arrival_id",
        "admission <- recruitment_decision.arrival_id",
        "admission <- recruitment_pair.first_arrival_id",
        "admission <- recruitment_pair.second_arrival_id",
        "call_summary <- call_summary_read.summary_id",
        "community_check <- community_check_concern.check_id",
        "community_check_concern <- community_check_concern_consent.concern_id",
        "community_check_concern <- community_check_concern_exclusion.concern_id",
        "community_check_concern <- community_check_overrule_support.concern_id",
        "community_invite <- recruitment_application_invite.community_invite_id",
        "form_response <- admission.form_response_id",
        "form_response <- evaluation.form_response_id",
        "form_response <- recruitment_application_consent.form_response_id",
        "form_response <- recruitment_application_invite.form_response_id",
        "form_response <- recruitment_decision.form_response_id",
        "scheduling_poll <- admission.interview_poll_id",
        "scheduling_poll <- call_agenda_item.poll_id",
        "scheduling_poll <- call_summary.poll_id",
        "scheduling_poll <- poll_attendance.poll_id",
        "scheduling_poll <- scheduling_entry.poll_id",
        "scheduling_poll <- task.source_poll_id",
      ]
    `);
  });
});

describe("the rest of the sweep", () => {
  it("deletes invitations that led nowhere, and keeps live ones and how members joined", async () => {
    const invite = (label: string, v: Partial<typeof s.communityInvite.$inferInsert>) =>
      db.insert(s.communityInvite).values({ communityId: f.community.id, createdBy: f.bob.id, token: label, label, ...v }).returning();
    await invite("revoked", { revokedAt: over("invitation") });
    await invite("ran out", { expiresAt: over("invitation") });
    await invite("no end date", {});
    await invite("just ran out", { expiresAt: within("invitation") });
    await invite("made Alice a member", { redeemedAt: over("invitation"), redeemedByMemberId: f.alice.id });
    const [used] = await invite("still applying", { redeemedAt: over("invitation") });
    await arrival("In progress", { inviteId: used.id });
    const mailed = (email: string, v: Partial<typeof s.existingMemberInvite.$inferInsert>) =>
      db.insert(s.existingMemberInvite).values({ communityId: f.community.id, createdBy: f.bob.id, email, tokenHash: email, expiresAt: over("invitation"), ...v });
    await mailed("old@example.org", {});
    await mailed("new@example.org", { expiresAt: within("invitation") });
    await mailed("joined@example.org", { redeemedAt: over("invitation"), redeemedByMemberId: f.alice.id });
    expect(await sweepRetention(NOW)).toEqual({ invitation: 3 });
    expect((await db.select().from(s.communityInvite)).map((i) => i.label).sort()).toEqual(["just ran out", "made Alice a member", "no end date", "still applying"]);
    expect((await db.select().from(s.existingMemberInvite)).map((i) => i.email).sort()).toEqual(["joined@example.org", "new@example.org"]);
  });

  it("forgets who tried to sign in, but not that somebody was turned away", async () => {
    const held = (sub: string, v: Partial<typeof s.unmatchedSignIn.$inferInsert>) =>
      db.insert(s.unmatchedSignIn).values({ communityId: f.community.id, providerSubject: sub, loginEmail: `${sub}@example.org`, givenName: sub, ...v });
    const old = over("unmatchedSignIn");
    await held("waiting", { lastSeenAt: old });
    await held("back-lately", { firstSeenAt: old, lastSeenAt: within("unmatchedSignIn") });
    await held("linked", { resolution: "linked", resolvedAt: old, lastSeenAt: old });
    await held("refused", { resolution: "turned_away", resolvedAt: old, lastSeenAt: old });
    expect(await sweepRetention(NOW)).toEqual({ unmatchedSignIn: 3 });
    const left = await db.select().from(s.unmatchedSignIn).orderBy(s.unmatchedSignIn.providerSubject);
    expect(left).toMatchObject([
      { providerSubject: "back-lately", loginEmail: "back-lately@example.org" },
      { providerSubject: "refused", resolution: "turned_away", loginEmail: "", givenName: null },
    ]);
    // Nothing left to do the second night.
    expect(await sweepRetention(NOW)).toEqual({});
  });

  it("deletes logs, messages from outside and dead logins at their own age", async () => {
    for (const at of [over, within]) {
      const tag = at === over ? "old" : "new";
      await db.insert(s.inquiry).values({ communityId: f.community.id, message: tag, contactInfo: "x", submittedAt: at("inquiry") });
      await db.insert(s.magicLinkToken).values({ tokenHash: tag, email: "x@example.org", expiresAt: at("expiredAccess") });
      await db.insert(s.actionToken).values({ tokenHash: tag, kind: "k", payload: {}, expiresAt: at("expiredAccess") });
      await db.insert(s.session).values({ tokenHash: tag, memberId: f.alice.id, expiresAt: at("expiredAccess") });
      await db.insert(s.engagementEvent).values({ memberId: f.alice.id, kind: "nudge_ignored", createdAt: at("engagement") });
      await db.insert(s.emergencyAccessLog).values({ activatedBy: f.bob.id, targetMemberId: f.alice.id, activatedAt: at("emergencyAccess") });
      await db.insert(s.viewAsLog).values({ activatedBy: f.bob.id, targetMemberId: f.alice.id, startedAt: at("viewAs") });
      await db.insert(s.emailDelivery).values({ communityId: f.community.id, kind: "k", memberId: f.alice.id, nextAttemptAt: NOW, createdAt: at("emailDelivery") });
    }
    expect(await sweepRetention(NOW)).toEqual({ inquiry: 1, expiredAccess: 3, engagement: 1, emergencyAccess: 1, viewAs: 1, emailDelivery: 1 });
    expect(await db.select({ m: s.inquiry.message }).from(s.inquiry)).toEqual([{ m: "new" }]);
    for (const t of [s.magicLinkToken, s.actionToken, s.session, s.engagementEvent, s.emergencyAccessLog, s.viewAsLog, s.emailDelivery]) {
      expect(await db.select().from(t)).toHaveLength(1);
    }
  });

  it("drops what a message said, and the log says so", async () => {
    await db.insert(s.outboundMessage).values([
      { communityId: f.community.id, sentBy: f.bob.id, scope: "community", subject: "Old", body: "Old words", format: "content", sentAt: over("messageText") },
      { communityId: f.community.id, sentBy: f.bob.id, scope: "community", subject: "New", body: "New words", sentAt: within("messageText") },
    ]);
    expect(await sweepRetention(NOW)).toEqual({ messageText: 1 });
    const [old, recent] = await db.select().from(s.outboundMessage).orderBy(s.outboundMessage.sentAt);
    expect(old).toMatchObject({ sentBy: f.bob.id, ...DELETED_MESSAGE });
    expect(old.body).toContain("12 months");
    expect(recent.body).toBe("New words");
    expect(await sweepRetention(NOW)).toEqual({});
  });

  it("never touches conflict reports", async () => {
    await db.insert(s.conflictReport).values({ communityId: f.community.id, reportedBy: f.alice.id, description: "Old", createdAt: new Date("2015-01-01"), resolvedAt: new Date("2015-02-01") });
    expect(await sweepRetention(NOW)).toEqual({});
    expect(await db.select().from(s.conflictReport)).toHaveLength(1);
  });

  it("does the rest when one rule fails, and then says which did", async () => {
    await db.insert(s.inquiry).values({ communityId: f.community.id, message: "m", contactInfo: "x", submittedAt: over("inquiry") });
    const spy = vi.spyOn(db, "update").mockImplementationOnce(() => { throw new Error("boom"); });
    await expect(sweepRetention(NOW)).rejects.toThrow(/retention rule unmatchedSignIn failed/);
    spy.mockRestore();
    expect(await db.select().from(s.inquiry)).toEqual([]);
  });
});
