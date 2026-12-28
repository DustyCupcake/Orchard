import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { actionToken, admission, community, contactMethod, emailDelivery, member, memberIdentity, notificationPreference, taskNomination } from "@/db/schema";
import { getPersonalFeed } from "@/lib/dashboard";
import { MAX_ATTEMPTS, purgeOldDeliveries, retryOwedEmails, sendOwedEmail } from "@/lib/email/delivery";
import { dealWithFailedEmails, listFailedArrivalEmails, listMyFailedEmails, mayDealWithArrivalEmails, sendFailedEmailAgain } from "@/lib/email/failures";
import { EMAIL_KINDS } from "@/lib/email/kinds";
import { NEVER_OWED, OWED_KINDS } from "@/lib/email/rebuild";
import { sendOutboundMessage } from "@/lib/messages";
import { closeArrival, createAdmissionArrival } from "@/lib/recruitment";
import { claimTask, nominateForTask } from "@/lib/tasks";
import { respondToNominationByToken } from "@/lib/tasks/nominations";
import { createFixtures, grantPermission, holdAdminsTask, holdGrantTask, insertTask, resetDatabase, setLanes } from "./helpers";

// docs/plans/community-voice-plan.md §4.4, step E4: an email that is owed is
// tried again, and when it never goes the right person hears that, and only that.

type Sent = { to: { email: string }[]; subject: string; textContent: string; replyTo?: { email: string } };
let fx: Awaited<ReturnType<typeof createFixtures>>;
let sent: Sent[];
let tried: Sent[];
// What the provider does with the next ones: accept (null) or throw this.
let provider: Error | null;

const MIN = 60_000;
const later = (minutes: number) => new Date(Date.now() + minutes * MIN);
const rows = () => db.select().from(emailDelivery).orderBy(emailDelivery.createdAt);
const linksIn = (mail: Sent) => [...mail.textContent.matchAll(/token=([\w-]+)/g)].map((m) => m[1]);

beforeEach(async () => {
  await resetDatabase();
  // Not reached by the reset, which follows the community's foreign keys.
  await db.delete(actionToken);
  fx = await createFixtures();
  await db.insert(memberIdentity).values([
    { memberId: fx.alice.id, provider: "magic_link", loginEmail: "alice@example.org" },
    { memberId: fx.bob.id, provider: "magic_link", loginEmail: "bob@example.org" },
  ]);
  sent = [];
  tried = [];
  provider = null;
  vi.stubEnv("BREVO_API_KEY", "test-key");
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    tried.push(JSON.parse(init.body));
    if (provider) throw provider;
    sent.push(JSON.parse(init.body));
    return new Response("{}", { status: 201 });
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const down = () => (provider = new Error("connect ETIMEDOUT"));
const up = () => (provider = null);

async function nominate(message = "You'd be great at this") {
  const coord = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, { title: "Coordination" });
  await grantPermission(fx.community.id, "branch_coordination", coord.id);
  await claimTask(fx.alice, coord.id);
  const t = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, { title: "Fix the water line" });
  return (await nominateForTask(fx.alice, t.id, { memberId: fx.bob.id, message })).nomination;
}

async function arrive(email = "dana@example.org") {
  await db.update(community).set({ modulesEnabled: ["recruitment"] }).where(eq(community.id, fx.community.id));
  const [lane] = await setLanes(fx.community.id, [{ name: "Apply", kind: "public", verification: "none", application: true, interview: true, evaluation: true }] as never);
  return (await createAdmissionArrival({ communityId: fx.community.id, cycleId: null, email, name: "Dana", lane, route: "application" })).arrival;
}

async function owe(arrivalId: string) {
  return sendOwedEmail({ communityId: fx.community.id, kind: "admission_received", arrivalId, params: {} });
}

/** Fail until it gives up. */
async function giveUp() {
  down();
  for (let i = 0; i < MAX_ATTEMPTS; i++) await retryOwedEmails(later(60 * 24 * (i + 1)));
  up();
}

describe("which emails are owed", () => {
  it("is decided for every kind, and never a credential", () => {
    expect([...OWED_KINDS, ...Object.keys(NEVER_OWED)].sort()).toEqual(EMAIL_KINDS.map((k) => k.id).sort());
    expect(Object.keys(NEVER_OWED)).toEqual(expect.arrayContaining(["login_link", "email_verification"]));
  });

  it("holds ids, never what it says or a link in it", async () => {
    const nomination = await nominate("A private note");
    const [row] = await rows();
    expect(row).toMatchObject({ kind: "task_nomination", memberId: fx.bob.id, status: "sent", attempts: 1, params: { nominationId: nomination.id } });
    const stored = JSON.stringify(row);
    for (const secret of ["A private note", "Fix the water line", "bob@example.org", ...linksIn(sent[0])]) expect(stored).not.toContain(secret);
  });
});

describe("trying again", () => {
  it("sends the same email once the provider is back, and not before its time", async () => {
    down();
    await nominate();
    expect((await rows())[0]).toMatchObject({ status: "pending", attempts: 1 });
    up();
    expect(await retryOwedEmails(later(4))).toMatchObject({ due: 0 });
    expect(await retryOwedEmails(later(6))).toMatchObject({ due: 1, sent: 1 });
    expect((await rows())[0]).toMatchObject({ status: "sent", attempts: 2 });
    const plain = (m: Sent) => ({ ...m, textContent: m.textContent.replace(/token=[\w-]+/g, ""), htmlContent: null });
    expect(plain(sent[0])).toEqual(plain(tried[0]));
    expect(await retryOwedEmails(later(600))).toMatchObject({ due: 0 });
  });

  it("waits longer each time, then gives up", async () => {
    down();
    await nominate();
    let now = Date.now();
    const pauses: number[] = [];
    for (;;) {
      const [row] = await rows();
      if (row.status !== "pending") break;
      pauses.push(Math.round((row.nextAttemptAt.getTime() - now) / MIN));
      now = row.nextAttemptAt.getTime();
      await retryOwedEmails(new Date(now));
    }
    expect(pauses).toEqual([5, 30, 120, 360]);
    expect(tried).toHaveLength(MAX_ATTEMPTS);
    expect((await rows())[0].status).toBe("failed");
  });

  it("gives up at once when the mail server refuses the address", async () => {
    provider = Object.assign(new Error("550 no such user"), { command: "RCPT TO", responseCode: 550 });
    await nominate();
    expect((await rows())[0]).toMatchObject({ status: "failed", attempts: 1 });
  });

  it("sends it once when two runs meet", async () => {
    down();
    await nominate();
    up();
    await Promise.all([retryOwedEmails(later(6)), retryOwedEmails(later(6)), retryOwedEmails(later(6))]);
    expect(sent).toHaveLength(1);
  });

  it("picks up one the process stopped in the middle of, but not for ever", async () => {
    await nominate();
    const [row] = await rows();
    // As if it had stopped while sending: claimed, never settled.
    await db.update(emailDelivery).set({ status: "pending", settledAt: null, nextAttemptAt: later(10) }).where(eq(emailDelivery.id, row.id));
    expect(await retryOwedEmails()).toMatchObject({ due: 0 });
    expect(await retryOwedEmails(later(11))).toMatchObject({ sent: 1 });
    await db.update(emailDelivery).set({ status: "pending", attempts: MAX_ATTEMPTS }).where(eq(emailDelivery.id, row.id));
    expect(await retryOwedEmails(later(30))).toMatchObject({ failed: 1 });
    expect(sent).toHaveLength(2);
  });

  it("uses an address corrected in the meantime", async () => {
    down();
    await nominate();
    await db.insert(contactMethod).values({ memberId: fx.bob.id, type: "email", value: "bob@new.example.org", verifiedAt: new Date(), isPrimary: true } as never);
    up();
    await retryOwedEmails(later(6));
    expect(sent.map((s) => s.to[0].email)).toEqual(["bob@new.example.org"]);
  });

  it("sends a member's message as written, to each by name, with replies where the writer asked", async () => {
    const held = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, { title: "Kitchen", capacity: 2 });
    await claimTask(fx.alice, held.id);
    await claimTask(fx.bob, held.id);
    down();
    await sendOutboundMessage(fx.alice, { scope: "task_holders", taskId: held.id, subject: "Hello", body: "Dear {name}, **please** come.", repliesToWriter: true } as never);
    up();
    await retryOwedEmails(later(6));
    expect(sent).toHaveLength(1);
    expect(sent[0].textContent).toContain(`Dear ${fx.bob.name}, *please* come.`);
    expect(sent[0].replyTo?.email).toBe("alice@example.org");
  });
});

describe("the nomination's answer links", () => {
  it("are fresh in a retry; the earlier ones work until it goes, and not after", async () => {
    down();
    const nomination = await nominate();
    const first = linksIn(tried[0]);
    await retryOwedEmails(later(6));
    // Two failed: the first might still have arrived, so its links are kept.
    expect(await db.select().from(actionToken)).toHaveLength(6);
    up();
    await retryOwedEmails(later(60));
    const last = linksIn(sent[0]);
    expect(last).toHaveLength(3);
    expect(last.some((t) => first.includes(t))).toBe(false);
    expect(await db.select().from(actionToken)).toHaveLength(3);
    expect(await respondToNominationByToken(first[0])).toBeNull();
    await respondToNominationByToken(last[0]);
    expect((await db.select().from(taskNomination).where(eq(taskNomination.id, nomination.id)))[0].status).toBe("accepted");
  });
});

describe("what is no longer worth sending", () => {
  it("is dropped: a question already answered, a request already settled", async () => {
    down();
    const nomination = await nominate();
    await db.update(taskNomination).set({ status: "declined" }).where(eq(taskNomination.id, nomination.id));
    const arrival = await arrive();
    await closeArrival(arrival.id, "withdrawn");
    up();
    await retryOwedEmails(later(6));
    expect(sent).toEqual([]);
    expect((await rows()).map((r) => r.status)).not.toContain("pending");
    expect((await rows()).map((r) => r.status)).not.toContain("failed");
  });

  it("is dropped when the member has turned these emails off since", async () => {
    await holdGrantTask(fx.alice, fx.branch.id, "announcements");
    down();
    await sendOutboundMessage(fx.alice, { scope: "community", subject: "Hello", body: "All welcome" } as never);
    await db.insert(notificationPreference).values({ memberId: fx.bob.id, category: "community_announcement", channel: "email", enabled: false });
    up();
    await retryOwedEmails(later(6));
    expect(sent.map((s) => s.to[0].email)).not.toContain("bob@example.org");
    expect((await rows()).filter((r) => r.memberId === fx.bob.id).map((r) => r.status)).toEqual(["dropped"]);
  });

  it("isn't a failure when no mail provider is set up", async () => {
    vi.stubEnv("BREVO_API_KEY", "");
    vi.stubEnv("SMTP_HOST", "");
    vi.spyOn(console, "log").mockImplementation(() => {});
    await nominate();
    expect((await rows())[0].status).toBe("dropped");
    expect(await listMyFailedEmails(fx.bob)).toEqual([]);
  });
});

describe("who hears that it never arrived", () => {
  it("is the member alone for their own, which says which email and not what it said", async () => {
    await holdAdminsTask(fx.alice, fx.branch.id);
    down();
    await nominate("A private note");
    expect(await listMyFailedEmails(fx.bob)).toEqual([]);
    await giveUp();
    const mine = await listMyFailedEmails(fx.bob);
    expect(mine).toMatchObject([{ label: "Asked to take a task" }]);
    expect(JSON.stringify(mine)).not.toContain("private note");
    expect((await getPersonalFeed(fx.bob)).myFailedEmails).toHaveLength(1);
    // An administrator neither sees it nor can act on it.
    expect(await listMyFailedEmails(fx.alice)).toEqual([]);
    expect(await listFailedArrivalEmails(fx.alice)).toEqual({ personal: [], shared: [] });
    await expect(sendFailedEmailAgain(fx.alice, mine[0].id)).rejects.toThrow(/no longer waiting/);
    await dealWithFailedEmails(fx.alice, [mine[0].id, "not-an-id"]);
    expect(await listMyFailedEmails(fx.bob)).toHaveLength(1);
    await dealWithFailedEmails(fx.bob, [mine[0].id]);
    expect(await listMyFailedEmails(fx.bob)).toEqual([]);
  });

  it("is whoever looks after joining for an applicant's, and administrators only while nobody does", async () => {
    await holdAdminsTask(fx.alice, fx.branch.id);
    const arrival = await arrive();
    await db.delete(emailDelivery);
    down();
    await owe(arrival.id);
    await owe(arrival.id);
    await giveUp();
    expect((await listFailedArrivalEmails(fx.alice)).personal).toMatchObject([
      { arrivalId: arrival.id, name: "Dana", email: "dana@example.org", failed: [{ label: "We have your application" }, {}] },
    ]);
    expect(await listFailedArrivalEmails(fx.bob)).toEqual({ personal: [], shared: [] });

    const joining = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, { title: "Joining" });
    await grantPermission(fx.community.id, "recruitment", joining.id);
    await claimTask(fx.bob, joining.id);
    expect(await mayDealWithArrivalEmails(fx.alice)).toBe(false);
    expect(await listFailedArrivalEmails(fx.alice)).toEqual({ personal: [], shared: [] });
    expect((await getPersonalFeed(fx.bob)).arrivalEmailsFailed.personal).toHaveLength(1);
  });

  it("can send it again, to an address put right, and it leaves the list", async () => {
    await holdAdminsTask(fx.alice, fx.branch.id);
    const arrival = await arrive();
    await db.delete(emailDelivery);
    down();
    await owe(arrival.id);
    await giveUp();
    const [{ failed }] = (await listFailedArrivalEmails(fx.alice)).personal;
    down();
    expect(await sendFailedEmailAgain(fx.alice, failed[0].id)).toBe("retrying");
    expect((await listFailedArrivalEmails(fx.alice)).personal).toEqual([]);
    await giveUp();
    await db.update(admission).set({ email: "dana@right.example.org" }).where(eq(admission.id, arrival.id));
    sent = [];
    expect(await sendFailedEmailAgain(fx.alice, failed[0].id)).toBe("sent");
    expect(sent.map((s) => s.to[0].email)).toEqual(["dana@right.example.org"]);
    await expect(sendFailedEmailAgain(fx.alice, failed[0].id)).rejects.toThrow(/no longer waiting/);
  });
});

describe("the record", () => {
  it("is deleted after 30 days, and goes with the member", async () => {
    await nominate();
    expect(await purgeOldDeliveries(later(29 * 24 * 60))).toEqual({ deleted: 0 });
    expect(await purgeOldDeliveries(later(31 * 24 * 60))).toEqual({ deleted: 1 });
    const [gone] = await db.insert(member).values({ communityId: fx.community.id, name: "Eve" } as never).returning();
    await db.insert(emailDelivery).values({ communityId: fx.community.id, kind: "event_opened", memberId: gone.id, nextAttemptAt: new Date() });
    await db.delete(member).where(eq(member.id, gone.id));
    expect(await rows()).toEqual([]);
  });
});
