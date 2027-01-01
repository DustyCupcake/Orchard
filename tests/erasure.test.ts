import { beforeEach, describe, expect, it } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { holdsGrants } from "@/lib/grant-pause";
import { organizes } from "@/lib/scheduling-polls/resolve";
import { getFounderId } from "@/lib/founder";
import { erasePerson, findPerson, listErasableMembers } from "@/lib/members/erase";
import { leaveCommunity, REFERENCES } from "@/lib/members/leave";
import { describeLeaving } from "@/lib/members/leaving";
import { deleteConflictReport } from "@/lib/conflict";
import { nominateForTask } from "@/lib/tasks/nominations";
import { createFixtures, holdAdminsTask, holdGrantTask, insertMember, insertTask, resetDatabase } from "./helpers";

// docs/plans/data-privacy-plan.md §7: leaving, and being erased on request.

const NAME = "Zebulon Quackenbush";
const EMAIL = "zeb.quack@example.org";
const DAY = 86_400_000;
const soon = new Date(Date.now() + 30 * DAY);
const past = new Date(Date.now() - 30 * DAY);
const day = (d: Date) => d.toISOString().slice(0, 10);

let f: Awaited<ReturnType<typeof createFixtures>>;
beforeEach(async () => {
  await resetDatabase();
  await db.delete(s.magicLinkToken);
  await db.delete(s.actionToken);
  f = await createFixtures();
});

/** Every text and json value in the database that has one of these words in it, as table.column. */
async function whereSaid(words: string[]): Promise<string[]> {
  const columns = (await db.execute(sql`
    select c.table_name as t, c.column_name as c from information_schema.columns c join information_schema.tables x using (table_schema, table_name)
    where c.table_schema = 'public' and x.table_type = 'BASE TABLE' and c.udt_name in ('text', 'varchar', 'jsonb', 'json', '_text')`)) as unknown as { t: string; c: string }[];
  const found: string[] = [];
  const pattern = words.map((w) => w.replaceAll(".", "\\.")).join("|");
  for (const { t, c } of columns) {
    const [{ n }] = (await db.execute(
      sql`select count(*)::int as n from ${sql.identifier(t)} where ${sql.identifier(c)}::text ~* ${pattern}`,
    )) as unknown as { n: number }[];
    if (n > 0) found.push(`${t}.${c}`);
  }
  return found.sort();
}

async function countBy(ref: string, id: string): Promise<number> {
  const [t, c] = ref.split(".");
  const [{ n }] = (await db.execute(sql`select count(*)::int as n from ${sql.identifier(t)} where ${sql.identifier(c)} = ${id}`)) as unknown as { n: number }[];
  return n;
}

/** Somebody who applied, was let in, and has used most of what there is. */
async function somebodyWithALife() {
  const c = f.community.id;
  const zeb = await insertMember(c, NAME);
  const [form] = await db.insert(s.form).values({
    communityId: c, title: "Join", createdBy: f.bob.id, audience: "public",
    fields: [{ key: "n", label: "Name", responseType: "text", isNameField: true }, { key: "e", label: "Email", responseType: "text", isEmailField: true }],
  }).returning();
  await db.update(s.community).set({ recruitmentApplicationFormId: form.id }).where(eq(s.community.id, c));
  const [response] = await db.insert(s.formResponse).values({ formId: form.id, values: { n: NAME, e: EMAIL } }).returning();
  const [lane] = await db.insert(s.admissionLane).values({ communityId: c, name: "Lane", kind: "public" }).returning();
  const [poll] = await db.insert(s.schedulingPoll).values({
    communityId: c, branchId: f.branch.id, title: `Interview: ${NAME}`, organizedBy: f.bob.id, resolutionMode: "person_plus_n_holders", rangeStart: day(past), rangeEnd: day(past), confirmedAt: past,
  }).returning();
  const [arrival] = await db.insert(s.admission).values({
    communityId: c, name: NAME, email: EMAIL, laneId: lane.id, route: "application", token: "t", supportToken: "s", formResponseId: response.id, interviewPollId: poll.id,
    admittedMemberId: zeb.id, admittedAt: past,
  }).returning();
  await db.update(s.member).set({ joinedViaAdmissionId: arrival.id, avatarEmoji: "🦆", referredByMemberId: f.bob.id }).where(eq(s.member.id, zeb.id));
  await db.insert(s.evaluation).values({ arrivalId: arrival.id, evaluatorId: f.bob.id, recommendation: "proceed", notes: `${NAME} seems kind` });
  await db.insert(s.recruitmentDecision).values({ formResponseId: response.id, arrivalId: arrival.id, convertedMemberId: zeb.id, ruleOutcome: "proceed", resolution: "accepted" });
  await db.insert(s.emailDelivery).values({ communityId: c, memberId: zeb.id, kind: "welcome", params: { to: EMAIL }, nextAttemptAt: soon });

  const accompany = await insertTask(c, f.branch.id, f.bob.id, { title: `Accompany ${NAME}` });
  await db.update(s.task).set({ description: `Be the person ${NAME} can ask` }).where(eq(s.task.id, accompany.id));
  await db.insert(s.taskComment).values({ taskId: accompany.id, memberId: f.bob.id, body: `${NAME} would like someone else` });
  await db.insert(s.accompaniment).values({ communityId: c, memberId: zeb.id, taskId: accompany.id, arrivalId: arrival.id, endsOn: soon });

  await db.insert(s.memberIdentity).values({ memberId: zeb.id, provider: "magic_link", loginEmail: EMAIL.toUpperCase() });
  await db.insert(s.session).values({ tokenHash: "h", memberId: zeb.id, expiresAt: soon });
  await db.insert(s.session).values({ tokenHash: "h2", memberId: f.bob.id, expiresAt: soon, viewingAsMemberId: zeb.id, viewingAsStartedAt: past });
  await db.insert(s.magicLinkToken).values({ tokenHash: "m", email: EMAIL, expiresAt: soon });
  await db.insert(s.actionToken).values({ tokenHash: "a", kind: "x", payload: { memberId: zeb.id }, expiresAt: soon });
  await db.insert(s.contactMethod).values({ memberId: zeb.id, type: "email", value: EMAIL });
  await db.insert(s.unmatchedSignIn).values({ communityId: c, providerSubject: "p1", loginEmail: EMAIL, givenName: NAME, linkedMemberId: zeb.id, resolution: "linked" });
  await db.insert(s.unmatchedSignIn).values({ communityId: c, providerSubject: "p2", loginEmail: "other@example.org", suggestedMemberId: zeb.id });
  await db.insert(s.memberLanguage).values({ memberId: zeb.id, language: "cy" });
  await db.insert(s.engagementEvent).values({ memberId: zeb.id, kind: "task_nomination_expired" });
  await db.insert(s.communityInvite).values({ communityId: c, createdBy: f.bob.id, token: "i1", label: NAME, redeemedByMemberId: zeb.id, redeemedAt: past });
  await db.insert(s.communityInvite).values({ communityId: c, createdBy: zeb.id, token: "i2" });
  await db.insert(s.existingMemberInvite).values({ communityId: c, createdBy: f.bob.id, email: EMAIL, name: NAME, tokenHash: "e", expiresAt: soon, redeemedAt: past, redeemedByMemberId: zeb.id });
  const [connection] = await db.insert(s.agentToken).values({ communityId: c, memberId: zeb.id, label: `${NAME}'s laptop`, tokenHash: "z", prefix: "z", scopes: [], expiresAt: soon }).returning();
  await db.insert(s.emergencyAccessLog).values({ activatedBy: f.bob.id, targetMemberId: zeb.id, explanation: `${NAME} fainted` });

  const t = await insertTask(c, f.branch.id, f.bob.id, { title: "Firewood" });
  const [interest] = await db.insert(s.browseInterest).values({ taskId: t.id, memberId: zeb.id }).returning();
  await db.insert(s.endorsement).values({ browseInterestId: interest.id, endorsedBy: f.bob.id });
  await db.insert(s.taskComment).values({ taskId: t.id, memberId: zeb.id, body: "I have an axe" });
  await db.insert(s.spacePreference).values({ memberId: zeb.id, sleepArrangement: "solo_tent", accessibilityNotes: `${NAME} needs shade` });
  await db.insert(s.spacePreference).values({ memberId: f.bob.id, sleepArrangement: "solo_tent", groupWith: [zeb.id, f.alice.id], sharingWith: [zeb.id] });
  const [event] = await db.insert(s.calendarEvent).values({ communityId: c, memberId: zeb.id, title: `${NAME}'s birthday`, shareTarget: "community" }).returning();
  await db.insert(s.calendarEventInvite).values({ eventId: event.id, memberId: f.bob.id, invitedBy: zeb.id });
  const [theirs] = await db.insert(s.calendarEvent).values({ communityId: c, memberId: f.bob.id, title: "Dinner" }).returning();
  await db.insert(s.calendarEventInvite).values({ eventId: theirs.id, memberId: zeb.id, invitedBy: f.bob.id });
  await db.insert(s.formResponse).values({ formId: form.id, submittedBy: zeb.id, values: { n: NAME } });
  await db.insert(s.eventProposal).values({ communityId: c, submittedBy: zeb.id, host: NAME, title: "Duck calls", durationMinutes: 60 });
  const log = { communityId: c, actorId: f.bob.id, field: "x" };
  await db.insert(s.settingsChange).values([
    { ...log, entity: "member_data", action: "copied", entityId: zeb.id, entityLabel: NAME, newValue: true },
    { ...log, entity: "member_sign_in", action: "linked_sign_in", entityId: zeb.id, entityLabel: NAME, newValue: EMAIL },
    { ...log, entity: "agent_access", action: "revoked", entityId: connection.id, entityLabel: `Laptop (${NAME})`, newValue: true },
  ]);
  return { zeb, arrival, task: t, accompany, poll };
}

describe("what becomes of each reference", () => {
  it("is decided for every column in the database that refers to a member", async () => {
    const rows = (await db.execute(sql`
      select c.conrelid::regclass::text as t, a.attname as c
      from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
      where c.contype = 'f' and c.confrelid = 'member'::regclass`)) as unknown as { t: string; c: string }[];
    // A new column: decide in src/lib/members/leave.ts whether it goes when the person does, and do it there.
    expect(rows.map((r) => `${r.t.replaceAll('"', "")}.${r.c}`).sort()).toEqual(Object.keys(REFERENCES).sort());
  });
});

describe("somebody who leaves", () => {
  it("is named nowhere afterwards, and neither is their address", async () => {
    const { zeb } = await somebodyWithALife();
    expect((await whereSaid(["Quackenbush", EMAIL])).length).toBeGreaterThan(15);
    await leaveCommunity(zeb, { keepName: false });
    expect(await whereSaid(["Quackenbush", EMAIL])).toEqual([]);
    for (const [ref, what] of Object.entries(REFERENCES)) if (what === "deleted" || what === "cleared") expect([ref, await countBy(ref, zeb.id)]).toEqual([ref, 0]);
  });

  it("leaves what others have: their words, their plans and their places", async () => {
    const { zeb, task, accompany, poll } = await somebodyWithALife();
    await leaveCommunity(zeb, { keepName: false });
    expect(await db.select().from(s.taskComment).where(eq(s.taskComment.taskId, task.id))).toMatchObject([{ memberId: zeb.id, body: "I have an axe" }]);
    expect((await db.select().from(s.spacePreference))[0]).toMatchObject({ memberId: f.bob.id, groupWith: [f.alice.id], sharingWith: [] });
    expect((await db.select().from(s.calendarEvent)).map((e) => e.title)).toEqual(["Dinner"]);
    expect((await db.select().from(s.session)).map((x) => [x.memberId, x.viewingAsMemberId])).toEqual([[f.bob.id, null]]);
    expect((await db.select().from(s.schedulingPoll).where(eq(s.schedulingPoll.id, poll.id)))[0].title).toBe("Interview with somebody who applied");
    expect((await db.select().from(s.task).where(eq(s.task.id, accompany.id)))[0]).toMatchObject({ status: "done", title: "Accompany somebody who has left" });
    const invites = await db.select().from(s.communityInvite);
    expect(invites.find((i) => i.token === "i2")!.revokedAt).not.toBeNull();
    expect(invites.find((i) => i.token === "i1")!.revokedAt).toBeNull();
  });

  it("comes off what lies ahead and stays in what is over", async () => {
    const zeb = await insertMember(f.community.id, NAME);
    const [series] = await db.insert(s.shiftSeries).values({ communityId: f.community.id, title: "Bar", defaultCapacity: 2, createdBy: f.bob.id }).returning();
    const at = async (d: Date) => (await db.insert(s.shiftOccurrence).values({ seriesId: series.id, startsAt: d, endsAt: new Date(d.getTime() + 3600_000) }).returning())[0];
    const [done, todo] = [await at(past), await at(soon)];
    await db.insert(s.shiftSignup).values([{ occurrenceId: done.id, memberId: zeb.id }, { occurrenceId: todo.id, memberId: zeb.id }]);
    const event = async (name: string, start: Date, status: "active" | "archived" = "active") =>
      (await db.insert(s.cycle).values({ communityId: f.community.id, name, status, startDate: day(start), endDate: day(new Date(start.getTime() + 5 * DAY)) }).returning())[0];
    const [before, ahead] = [await event("Before", past, "archived"), await event("Ahead", soon)];
    await db.insert(s.participation).values([before, ahead].map((e) => ({ cycleId: e.id, memberId: zeb.id, status: "coming" as const, note: "vegan", arrivalDate: day(soon) })));
    const task = await insertTask(f.community.id, f.branch.id, f.bob.id, { title: "Ask Zeb" });
    await db.insert(s.taskNomination).values({ taskId: task.id, nominatedMemberId: zeb.id, nominatedBy: f.bob.id, respondByDeadline: soon });
    const [open] = await db.insert(s.schedulingPoll).values({
      communityId: f.community.id, branchId: f.branch.id, title: "Call", organizedBy: f.bob.id, resolutionMode: "person_plus_n_holders", requiredParticipantIds: [zeb.id, f.bob.id], rangeStart: day(soon), rangeEnd: day(soon),
    }).returning();
    await db.insert(s.schedulingEntry).values({ pollId: open.id, memberId: zeb.id });

    expect((await describeLeaving(zeb)).shifts.map((x) => x.title)).toEqual(["Bar"]);
    await leaveCommunity(zeb, { keepName: false });

    expect((await db.select().from(s.shiftSignup)).map((x) => x.occurrenceId)).toEqual([done.id]);
    const coming = Object.fromEntries((await db.select().from(s.participation)).map((p) => [p.cycleId, p]));
    expect(coming[before.id]).toMatchObject({ status: "coming", note: null });
    expect(coming[ahead.id]).toMatchObject({ status: "not_coming", arrivalDate: null });
    expect((await db.select().from(s.taskNomination))[0].status).toBe("expired");
    expect((await db.select().from(s.schedulingPoll))[0].requiredParticipantIds).toEqual([f.bob.id]);
    expect(await db.select().from(s.schedulingEntry)).toEqual([]);
  });

  it("no longer counts as a member, even with their name kept", async () => {
    const zeb = await insertMember(f.community.id, NAME);
    const task = await insertTask(f.community.id, f.branch.id, f.bob.id, { title: "Bake" });
    await leaveCommunity(zeb, { keepName: true });
    const { listCommunityMembers } = await import("@/lib/sensitive-data");
    expect((await listCommunityMembers(f.community.id)).map((m) => m.id)).not.toContain(zeb.id);
    await holdGrantTask(f.bob, f.branch.id, "community_coordination");
    await expect(nominateForTask(f.bob, task.id, { memberId: zeb.id })).rejects.toThrow(/not found/i);
  });

  it("can leave while shadowing a task nobody holds", async () => {
    const task = await insertTask(f.community.id, f.branch.id, f.bob.id, { title: "Well" });
    await db.insert(s.taskAssignment).values({ taskId: task.id, memberId: f.bob.id, isShadow: true });
    await leaveCommunity(f.bob, { keepName: false });
    expect(await db.select().from(s.taskAssignment)).toEqual([]);
  });

  it("isn't the founder any more: the next member is", async () => {
    const first = (await getFounderId(f.community.id))!;
    const [row] = await db.select().from(s.member).where(eq(s.member.id, first));
    await leaveCommunity(row, { keepName: false });
    expect(await getFounderId(f.community.id)).not.toBe(first);
  });

  it("is told when nobody else can run the settings", async () => {
    await holdAdminsTask(f.alice, f.branch.id);
    expect((await describeLeaving(f.alice)).lastAdmin).toBe(true);
    expect((await describeLeaving(f.bob)).lastAdmin).toBe(false);
  });
});

describe("somebody who leaves, and other people's things", () => {
  const leaver = () => insertMember(f.community.id, NAME);
  const applicant = async (name: string, email: string, over: Partial<typeof s.admission.$inferInsert> = {}) => {
    const [lane] = await db.insert(s.admissionLane).values({ communityId: f.community.id, name: `Lane ${name}`, kind: "public" }).returning();
    return (await db.insert(s.admission).values({ communityId: f.community.id, name, email, laneId: lane.id, route: "application", token: `t ${name}`, supportToken: `s ${name}`, ...over }).returning())[0];
  };

  it("keeps the finished tasks they did, and nothing those granted", async () => {
    const zeb = await leaver();
    await holdAdminsTask(zeb, f.branch.id);
    await holdAdminsTask(f.alice, f.branch.id);
    await db.insert(s.permissionHolding).values({ communityId: f.community.id, memberId: zeb.id, taskId: f.branch.id, taskTitle: "Admins", moduleKeys: ["admin"] });
    await db.update(s.task).set({ status: "done" }).where(inArray(s.task.id, db.select({ id: s.taskAssignment.taskId }).from(s.taskAssignment).where(eq(s.taskAssignment.memberId, zeb.id))));
    await leaveCommunity(zeb, { keepName: true });
    expect(await db.select().from(s.taskAssignment).where(eq(s.taskAssignment.memberId, zeb.id))).toHaveLength(1);
    expect(await db.select().from(s.taskAssignment).where(and(eq(s.taskAssignment.memberId, zeb.id), holdsGrants))).toEqual([]);
    expect((await db.select().from(s.permissionHolding))[0].releasedAt).not.toBeNull();
    expect((await describeLeaving(f.alice)).lastAdmin).toBe(true);
  });

  it("can leave after sending the application form signed in, and a friend's application stays", async () => {
    const zeb = await leaver();
    const [form] = await db.insert(s.form).values({
      communityId: f.community.id, title: "Join", createdBy: f.bob.id, audience: "public",
      fields: [{ key: "n", label: "Name", responseType: "text", isNameField: true }, { key: "e", label: "Email", responseType: "text", isEmailField: true }],
    }).returning();
    await db.update(s.community).set({ recruitmentApplicationFormId: form.id }).where(eq(s.community.id, f.community.id));
    const send = async (n: string, e: string) => (await db.insert(s.formResponse).values({ formId: form.id, submittedBy: zeb.id, values: { n, e } }).returning())[0];
    const [own, friend, unseen] = [await send(NAME, EMAIL), await send("Fay", "fay@example.org"), await send("Gus", "gus@example.org")];
    await applicant(NAME, EMAIL, { formResponseId: own.id });
    await applicant("Fay", "fay@example.org", { formResponseId: friend.id });
    await leaveCommunity(zeb, { keepName: false });
    expect((await db.select().from(s.admission)).map((a) => a.name)).toEqual(["Fay"]);
    expect((await db.select().from(s.formResponse)).map((x) => [x.id, x.submittedBy]).sort()).toEqual([[friend.id, null], [unseen.id, null]].sort());
  });

  it("leaves two people they linked as they were", async () => {
    const zeb = await leaver();
    const [a, b] = [await applicant("Ann", "ann@example.org"), await applicant("Ben", "ben@example.org")];
    await db.insert(s.recruitmentPair).values([
      { communityId: f.community.id, token: "1", requestedById: zeb.id, firstArrivalId: a.id, secondArrivalId: b.id, linkedByTeam: true, status: "accepted" },
      { communityId: f.community.id, token: "2", requestedById: f.bob.id, firstArrivalId: a.id, secondMemberId: zeb.id, status: "accepted" },
    ]);
    await leaveCommunity(zeb, { keepName: false });
    expect(await db.select().from(s.recruitmentPair)).toMatchObject([{ token: "1", requestedById: null, status: "accepted" }]);
  });

  it("changes only their own lines in the settings history", async () => {
    const zeb = await leaver();
    const other = await insertMember(f.community.id, NAME);
    await db.insert(s.memberIdentity).values({ memberId: zeb.id, provider: "magic_link", loginEmail: EMAIL });
    const line = { communityId: f.community.id, actorId: f.bob.id, entity: "member_sign_in" as const, action: "linked_sign_in" as const, field: "x" };
    await db.insert(s.settingsChange).values([
      { ...line, entityId: other.id, entityLabel: NAME, newValue: `jo${EMAIL}` },
      { ...line, entityId: zeb.id, entityLabel: NAME, newValue: EMAIL },
      { ...line, entity: "agent_access", action: "revoked", entityId: f.branch.id, entityLabel: `Laptop (${NAME})`, newValue: true },
    ]);
    await leaveCommunity(zeb, { keepName: false });
    const rows = await db.select().from(s.settingsChange);
    expect(rows.find((x) => x.entityId === other.id)).toMatchObject({ entityLabel: NAME, newValue: `jo${EMAIL}` });
    expect(rows.find((x) => x.entityId === f.branch.id)!.entityLabel).toBe(`Laptop (${NAME})`);
    expect(JSON.stringify(rows.find((x) => x.entityId === zeb.id))).not.toMatch(/Zebulon|example/);
  });

  it("takes back what they pledged for an event to come, and lets a coordinator settle their poll", async () => {
    const zeb = await leaver();
    const event = async (d: Date) => (await db.insert(s.cycle).values({ communityId: f.community.id, name: day(d), status: "active", startDate: day(d) }).returning())[0];
    const budget = async (d: Date) => (await db.insert(s.budgetCycle).values({ communityId: f.community.id, cycleId: (await event(d)).id, title: "B", createdBy: f.bob.id }).returning())[0];
    const [under, ahead] = [await budget(past), await budget(soon)];
    await db.insert(s.budgetPledge).values([under, ahead].map((b) => ({ budgetCycleId: b.id, memberId: zeb.id, amount: 500 })));
    const [poll] = await db.insert(s.schedulingPoll).values({ communityId: f.community.id, branchId: f.branch.id, title: "Call", organizedBy: zeb.id, resolutionMode: "max_attendance", rangeStart: day(soon), rangeEnd: day(soon) }).returning();
    await holdGrantTask(f.bob, f.branch.id, "community_coordination");
    expect(await organizes(f.bob, poll)).toBe(false);
    await leaveCommunity(zeb, { keepName: false });
    expect((await db.select().from(s.budgetPledge)).map((x) => x.budgetCycleId)).toEqual([under.id]);
    expect([await organizes(f.bob, poll), await organizes(f.alice, poll)]).toEqual([true, false]);
  });
});

describe("erasing on request", () => {
  it("is only for whoever holds the Admins task", async () => {
    await expect(findPerson(f.bob, { email: EMAIL })).rejects.toThrow(/Admins/);
    await holdAdminsTask(f.alice, f.branch.id);
    await expect(erasePerson(f.bob, { memberId: f.alice.id }, [`member:${f.alice.id}`])).rejects.toThrow(/Admins/);
  });

  describe("by an administrator", () => {
    beforeEach(async () => void (await holdAdminsTask(f.alice, f.branch.id)));

    const everythingFor = async (email: string, key: string) => {
      const c = f.community.id;
      const [form] = await db.insert(s.form).values({ communityId: c, title: "Newsletter", createdBy: f.bob.id, audience: "public", fields: [] }).returning();
      const [lane] = await db.insert(s.admissionLane).values({ communityId: c, name: `Lane ${key}`, kind: "public" }).returning();
      await db.insert(s.admission).values({ communityId: c, name: "Applicant", email, laneId: lane.id, route: "application", token: `t${key}`, supportToken: `s${key}` });
      await db.insert(s.formResponse).values({ formId: form.id, values: { q: email } });
      await db.insert(s.existingMemberInvite).values({ communityId: c, createdBy: f.bob.id, email, name: "Invited", tokenHash: key, expiresAt: soon });
      await db.insert(s.inquiry).values({ communityId: c, message: "Hello", contactInfo: `write to ${email}, thanks` });
      await db.insert(s.unmatchedSignIn).values({ communityId: c, providerSubject: `held ${key}`, loginEmail: email });
      await db.insert(s.unmatchedSignIn).values({ communityId: c, providerSubject: `refused ${key}`, loginEmail: email, givenName: "Refused", resolution: "turned_away" });
    };

    it("finds everything kept under an address, and nothing under a longer one", async () => {
      await everythingFor(EMAIL, "theirs");
      await everythingFor(`x${EMAIL}`, "longer");
      await everythingFor(`${EMAIL}.au`, "abroad");
      const zeb = await insertMember(f.community.id, NAME);
      await db.insert(s.contactMethod).values({ memberId: zeb.id, type: "email", value: EMAIL });
      const found = await findPerson(f.alice, { email: ` ${EMAIL.toUpperCase()} ` });
      expect(found.map((x) => x.kind).sort()).toEqual(["applicant", "application", "inquiry", "invitation", "member", "sign_in", "sign_in"]);
      expect(found.find((x) => x.kind === "member")!.id).toBe(zeb.id);

      await erasePerson(f.alice, { email: EMAIL }, found.map((x) => x.key));
      expect(await findPerson(f.alice, { email: EMAIL })).toEqual([]);
      expect(await whereSaid(["Quackenbush", `(^|[^x])${EMAIL}($|[^.])`])).toEqual([]);
      // The others are untouched, and a refusal still stands.
      expect(await findPerson(f.alice, { email: `x${EMAIL}` })).toHaveLength(6);
      expect(await findPerson(f.alice, { email: `${EMAIL}.au` })).toHaveLength(6);
      expect((await db.select().from(s.unmatchedSignIn).where(eq(s.unmatchedSignIn.providerSubject, "refused theirs")))[0]).toMatchObject({ resolution: "turned_away", givenName: null });
    });

    it("erases only what was ticked, and nothing that wasn't found", async () => {
      await everythingFor(EMAIL, "theirs");
      const found = await findPerson(f.alice, { email: EMAIL });
      const message = found.find((x) => x.kind === "inquiry")!;
      await erasePerson(f.alice, { email: EMAIL }, [message.key, `member:${f.bob.id}`]);
      expect(await findPerson(f.alice, { email: EMAIL })).toHaveLength(5);
      expect((await db.select().from(s.member).where(eq(s.member.id, f.bob.id)))[0].leftAt).toBeNull();
      await expect(erasePerson(f.alice, { email: EMAIL }, [`member:${f.bob.id}`])).rejects.toThrow(/Choose/);
    });

    it("doesn't tick what may be somebody else's", async () => {
      const zeb = await insertMember(f.community.id, NAME);
      await db.insert(s.memberIdentity).values({ memberId: zeb.id, provider: "magic_link", loginEmail: EMAIL });
      await db.insert(s.contactMethod).values({ memberId: f.bob.id, type: "email", value: EMAIL });
      await db.insert(s.inquiry).values({ communityId: f.community.id, message: `${EMAIL} told me about you`, contactInfo: "bo@example.org" });
      const ticked = (await findPerson(f.alice, { email: EMAIL })).map((x) => [x.kind, x.id === zeb.id, x.theirs]);
      expect(ticked.sort()).toEqual([["inquiry", false, false], ["member", false, false], ["member", true, true]]);
    });

    it("finds what else is kept when a member is chosen, but no other member", async () => {
      await everythingFor(EMAIL, "theirs");
      const zeb = await insertMember(f.community.id, NAME);
      await db.insert(s.memberIdentity).values({ memberId: zeb.id, provider: "magic_link", loginEmail: EMAIL });
      await db.insert(s.contactMethod).values({ memberId: f.bob.id, type: "email", value: EMAIL });
      const found = await findPerson(f.alice, { memberId: zeb.id });
      expect(found.map((x) => x.kind).sort()).toEqual(["applicant", "application", "inquiry", "invitation", "member", "sign_in", "sign_in"]);
      // Only some of it, and not the member.
      await erasePerson(f.alice, { memberId: zeb.id }, [found.find((x) => x.kind === "invitation")!.key]);
      expect(await findPerson(f.alice, { memberId: zeb.id })).toHaveLength(6);
    });

    it("erases all of it or nothing", async () => {
      await everythingFor(EMAIL, "theirs");
      const zeb = await insertMember(f.community.id, NAME);
      await db.insert(s.memberIdentity).values({ memberId: zeb.id, provider: "magic_link", loginEmail: EMAIL });
      const found = await findPerson(f.alice, { email: EMAIL });
      await db.execute(sql.raw(`create function stop_it() returns trigger language plpgsql as $$ begin raise exception 'stop'; end $$`));
      await db.execute(sql.raw(`create trigger stop_it before update on member for each row execute function stop_it()`));
      try {
        await expect(erasePerson(f.alice, { email: EMAIL }, found.map((x) => x.key))).rejects.toThrow();
      } finally {
        await db.execute(sql.raw(`drop trigger stop_it on member`));
        await db.execute(sql.raw(`drop function stop_it()`));
      }
      expect(await findPerson(f.alice, { email: EMAIL })).toHaveLength(found.length);
    });

    it("is in the settings history without saying whose data it was", async () => {
      const { zeb } = await somebodyWithALife();
      await db.delete(s.settingsChange);
      await erasePerson(f.alice, { memberId: zeb.id }, [`member:${zeb.id}`]);
      const [row, ...more] = await db.select().from(s.settingsChange);
      expect(more).toEqual([]);
      expect(row).toMatchObject({ actorId: f.alice.id, entity: "member_data", action: "erased", entityId: null, entityLabel: null });
    });

    it("takes the name of somebody who left and kept it, and isn't for oneself or another community", async () => {
      const zeb = await insertMember(f.community.id, NAME);
      await leaveCommunity(zeb, { keepName: true });
      expect((await listErasableMembers(f.alice)).map((m) => m.id)).toContain(zeb.id);
      await erasePerson(f.alice, { memberId: zeb.id }, [`member:${zeb.id}`]);
      expect(await whereSaid(["Quackenbush"])).toEqual([]);
      expect((await listErasableMembers(f.alice)).map((m) => m.id)).not.toContain(zeb.id);
      await expect(erasePerson(f.alice, { memberId: f.alice.id }, [`member:${f.alice.id}`])).rejects.toThrow(/own profile/);
      const other = await createFixtures();
      expect(await findPerson(f.alice, { memberId: other.bob.id })).toEqual([]);
    });
  });
});

describe("a conflict report", () => {
  it("can be deleted by the team once it is resolved, and not by others", async () => {
    await holdGrantTask(f.bob, f.branch.id, "conflict_team");
    const [report] = await db.insert(s.conflictReport).values({ communityId: f.community.id, reportedBy: f.alice.id, description: "Shouting", escalated: true }).returning();
    await expect(deleteConflictReport(f.bob, report.id)).rejects.toThrow(/Resolve/);
    await db.update(s.conflictReport).set({ acknowledgedBy: f.bob.id, acknowledgedAt: past, resolvedAt: past, resolutionNote: "Talked" });
    await expect(deleteConflictReport(f.alice, report.id)).rejects.toThrow(/team/);
    await deleteConflictReport(f.bob, report.id);
    expect(await db.select().from(s.conflictReport)).toEqual([]);
  });
});
