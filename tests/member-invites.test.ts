import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  accompaniment,
  admission,
  community,
  contactMethod,
  existingMemberInvite,
  member,
  memberIdentity,
  settingsChange,
  signInSetup,
  taskAssignment,
} from "@/db/schema";
import { createFixtures, grantPermission, insertTask, resetDatabase, setLanes } from "./helpers";
import { startMockZitadel, type MockZitadel } from "./mock-zitadel";
import {
  DEFAULT_MEMBER_INVITE_BODY,
  DEFAULT_MEMBER_INVITE_SUBJECT,
  MAX_MEMBER_INVITES_PER_SEND,
  getMemberInvitePageView,
  getMemberInviteByToken,
  listMemberInvites,
  memberInviteStatus,
  parseInviteRecipients,
  previewMemberInvites,
  redeemMemberInvite,
  renderMemberInviteMessage,
  resendMemberInvite,
  reviewMemberInvites,
  revokeMemberInvite,
  sendMemberInvites,
} from "@/lib/member-invites";
import { ContentError } from "@/lib/content";
import { admitArrival, closeArrival, createAdmissionArrival } from "@/lib/recruitment/admission";
import { publicAppUrl } from "@/lib/public-url";
import { describeChange } from "@/lib/settings/history";
import { resolveOidcSignIn } from "@/lib/sign-in/resolve";
import { listSignInTodos } from "@/lib/sign-in/provision";
import { computeGettingStarted, findStep } from "@/lib/getting-started";
import { ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";

// docs/plans/archive/existing-member-invites-plan.md slice A: the library behind an
// administrator's personal, mailed invitation for an existing member. Nothing
// is made for the person until they use their link, so the tests are split the
// same way the feature is: reading a list, reviewing it, sending, and redeeming.

vi.mock("@/lib/mailer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/mailer")>();
  return { ...actual, sendMemberInviteEmail: vi.fn() };
});
import { sendMemberInviteEmail } from "@/lib/mailer";

const mailer = vi.mocked(sendMemberInviteEmail);

type Sent = { to: string; subject: string; text: string };
function sentMail(): Sent[] {
  return mailer.mock.calls.map(([to, input]) => ({ to, subject: input.subject, text: input.text }));
}
/** The raw token a person was mailed: the last path segment of the link in the text. */
function tokenIn(mail: Sent): string {
  const match = mail.text.match(/\/member-invite\/([A-Za-z0-9_-]+)/);
  if (!match) throw new Error(`no link in: ${mail.text}`);
  return match[1];
}
function lastTokenFor(email: string): string {
  const mails = sentMail().filter((m) => m.to === email);
  if (mails.length === 0) throw new Error(`nothing was mailed to ${email}`);
  return tokenIn(mails[mails.length - 1]);
}

let zitadel: MockZitadel;
beforeAll(async () => {
  zitadel = await startMockZitadel();
  process.env.ZITADEL_TOKEN = "test-token";
  process.env.ZITADEL_PROJECT_ID = "project-1";
});
afterAll(async () => {
  await zitadel.close();
  delete process.env.ZITADEL_TOKEN;
  delete process.env.ZITADEL_PROJECT_ID;
});
beforeEach(async () => {
  await resetDatabase();
  mailer.mockReset();
  mailer.mockResolvedValue("sent");
  zitadel.users.length = 0;
  zitadel.grants.length = 0;
  zitadel.calls.length = 0;
  zitadel.failWith = null;
  zitadel.refuseCreate = false;
});

const SEND = { subject: DEFAULT_MEMBER_INVITE_SUBJECT, body: DEFAULT_MEMBER_INVITE_BODY };

// A real Admins grant held by `holder`, so the gate is closed to everyone else
// (with none at all it is open to every member, which proves nothing).
async function closeAdminsTo(holder: typeof member.$inferSelect, branchId: string) {
  const adminsTask = await insertTask(holder.communityId, branchId, holder.id, {
    title: "Admins",
    openness: "community_endorsed",
  });
  await grantPermission(holder.communityId, "admin", adminsTask.id);
  await db.insert(taskAssignment).values({ taskId: adminsTask.id, memberId: holder.id });
  await db.update(community).set({ adminsEverClaimed: true }).where(eq(community.id, holder.communityId));
}

async function memberWithEmail(communityId: string, name: string, email: string, provider: "magic_link" | "oidc" = "magic_link") {
  const [m] = await db.insert(member).values({ communityId, name }).returning();
  await db.insert(memberIdentity).values({
    memberId: m.id,
    provider,
    loginEmail: email,
    ...(provider === "oidc" ? { providerSubject: `sub-${email}` } : {}),
  });
  return m;
}

describe("parseInviteRecipients", () => {
  it("reads commas, semicolons and new lines together, lower-casing addresses", () => {
    const { recipients, malformed, repeated } = parseInviteRecipients(
      "a@example.com, B@Example.com;c@example.com\nd@example.com\r\n\n  e@example.com  ",
    );
    expect(recipients.map((r) => r.email)).toEqual([
      "a@example.com",
      "b@example.com",
      "c@example.com",
      "d@example.com",
      "e@example.com",
    ]);
    expect(recipients.every((r) => r.name === null)).toBe(true);
    expect(malformed).toEqual([]);
    expect(repeated).toEqual([]);
  });

  it("reads `Name <email>`, including a quoted name with a comma in it", () => {
    const { recipients, malformed } = parseInviteRecipients(
      'Alice Smith <alice@example.com>, "Jones, Bob" <bob@example.com>; Carol <carol@example.com>',
    );
    expect(recipients).toEqual([
      { email: "alice@example.com", name: "Alice Smith" },
      { email: "bob@example.com", name: "Jones, Bob" },
      { email: "carol@example.com", name: "Carol" },
    ]);
    expect(malformed).toEqual([]);
  });

  it("still reads the old roster-import line, `Name,email`, with quotes and stray spaces", () => {
    const { recipients, malformed } = parseInviteRecipients('Alice,Alice@Example.com\n"Carol" , "carol@example.com"\n Bob , bob@example.com ');
    expect(recipients).toEqual([
      { email: "alice@example.com", name: "Alice" },
      { email: "carol@example.com", name: "Carol" },
      { email: "bob@example.com", name: "Bob" },
    ]);
    expect(malformed).toEqual([]);
  });

  it("reports what it can't read instead of guessing", () => {
    const { recipients, malformed } = parseInviteRecipients(
      "Dave\nEve,not-an-email\nFrank <frank@nowhere>\nGood,good@example.com\nOne, Two, three@example.com",
    );
    expect(recipients.map((r) => r.email)).toEqual(["good@example.com", "three@example.com"]);
    // A line with no address at all is reported whole; a bad piece on a line that
    // also has a good address is reported alone. "One" and "Two" are two names for
    // one address, which is no way to say who is who.
    expect(malformed).toEqual(["Dave", "Eve,not-an-email", "Frank <frank@nowhere>", "One", "Two"]);
  });

  it("reports a repeated address once and keeps a name from either mention", () => {
    const { recipients, repeated } = parseInviteRecipients("a@example.com\nAlice <A@example.com>, a@example.com");
    expect(recipients).toEqual([{ email: "a@example.com", name: "Alice" }]);
    expect(repeated).toEqual(["a@example.com", "a@example.com"]);
  });

  it("returns nothing for nothing", () => {
    expect(parseInviteRecipients("  \n\n ")).toEqual({ recipients: [], malformed: [], repeated: [] });
  });
});

describe("renderMemberInviteMessage", () => {
  const values = { name: "Alice", writer: "Toby", community: "The Haven", link: "https://x.test/member-invite/abc" };
  const render = (body: string, v = values, subject = "Hi") => renderMemberInviteMessage({ subject, body }, v);

  it("merges the four fields, everywhere they appear", () => {
    expect(render("Hi {name}, {writer} at {community}: {link} {link}").text).toBe(
      "Hi Alice, Toby at The Haven: https://x.test/member-invite/abc https://x.test/member-invite/abc",
    );
    expect(render("{link}", values, "{writer} invites {name} to {community}").subject).toBe(
      "Toby invites Alice to The Haven",
    );
  });

  it("says 'there' when no name was given", () => {
    expect(render("Hello {name}, {link}", { ...values, name: null as unknown as string }).text).toBe("Hello there, https://x.test/member-invite/abc");
    expect(render("Hello {name}, {link}", { ...values, name: "  " }).text).toBe("Hello there, https://x.test/member-invite/abc");
  });

  it("puts values in after reading the text, so a value is never read as a placeholder or markup", () => {
    expect(render("{name} {link}", { ...values, name: "{link} **[x](javascript:y)**" }).text).toBe(
      "{link} **[x](javascript:y)** https://x.test/member-invite/abc",
    );
  });

  it("keeps a subject on one line whatever a name holds", () => {
    expect(render("{link}", { ...values, name: "Al\r\nBcc: x@y" }, "Hi {name}").subject).toBe("Hi Al Bcc: x@y");
  });

  it("refuses an unknown placeholder, names {sender} by its new name, and takes \\{ for a brace", () => {
    expect(() => render("{unknown} {link}")).toThrow(ContentError);
    expect(() => render("{sender} {link}")).toThrow(/\{sender\} is called \{writer\} now/);
    expect(render("\\{name} {link}").text).toBe("{name} https://x.test/member-invite/abc");
  });

  it("has a default text that carries every field it needs, with their link as a button", () => {
    expect(DEFAULT_MEMBER_INVITE_BODY).toContain("{link}");
    expect(DEFAULT_MEMBER_INVITE_SUBJECT).toContain("{community}");
    const rendered = renderMemberInviteMessage(
      { subject: DEFAULT_MEMBER_INVITE_SUBJECT, body: DEFAULT_MEMBER_INVITE_BODY },
      { ...values, name: "Dana" },
    );
    expect(rendered.subject).toBe("Toby is inviting you to The Haven");
    expect(rendered.text).toBe(
      [
        "Hello Dana,",
        "",
        "Toby is inviting you to create your account on The Haven's platform. You're already part of the community, and this link takes you straight to making your account:",
        "",
        "Create your account: https://x.test/member-invite/abc",
        "",
        "It's your own link, made for this email address, so please don't forward it. It works once.",
      ].join("\n"),
    );
  });
});

describe("memberInviteStatus", () => {
  const now = new Date("2026-01-10T00:00:00Z");
  const future = new Date("2026-02-01T00:00:00Z");
  const past = new Date("2026-01-01T00:00:00Z");
  it("puts redeemed before revoked before expired", () => {
    expect(memberInviteStatus({ redeemedAt: null, revokedAt: null, expiresAt: future }, now)).toBe("pending");
    expect(memberInviteStatus({ redeemedAt: null, revokedAt: null, expiresAt: past }, now)).toBe("expired");
    expect(memberInviteStatus({ redeemedAt: null, revokedAt: past, expiresAt: past }, now)).toBe("revoked");
    expect(memberInviteStatus({ redeemedAt: past, revokedAt: past, expiresAt: past }, now)).toBe("redeemed");
  });
});

describe("reviewing a list", () => {
  it("says what would happen to each address, and writes nothing", async () => {
    const { alice, community: c } = await createFixtures();
    await memberWithEmail(c.id, "Existing", "magic@example.com");
    await memberWithEmail(c.id, "Via SSO", "sso@example.com", "oidc");
    const withPrimary = await memberWithEmail(c.id, "Moved", "old-login@example.com");
    await db.insert(contactMethod).values({ memberId: withPrimary.id, type: "email", value: "primary@example.com", isPrimary: true, visibility: "emergency_only" });

    const [lane] = await setLanes(c.id, [{ name: "Open", kind: "public" }]);
    await createAdmissionArrival({ communityId: c.id, cycleId: null, email: "applying@example.com", name: "Applying", lane, route: "application" });
    const closed = await createAdmissionArrival({ communityId: c.id, cycleId: null, email: "closed@example.com", name: "Closed", lane, route: "application" });
    await closeArrival(closed.arrival.id, "declined");

    await sendMemberInvites(alice, { ...SEND, raw: "waiting@example.com" });
    mailer.mockClear();
    const before = await db.select().from(existingMemberInvite);

    const review = await reviewMemberInvites(
      alice,
      [
        "new@example.com",
        "waiting@example.com",
        "magic@example.com",
        "sso@example.com",
        "primary@example.com",
        "applying@example.com",
        "closed@example.com",
        "garbage",
        "new@example.com",
      ].join("\n"),
    );

    const by = Object.fromEntries(review.recipients.map((r) => [r.email, r]));
    expect(by["new@example.com"].status).toBe("new");
    expect(by["waiting@example.com"].status).toBe("resend");
    expect(by["magic@example.com"].status).toBe("member");
    expect(by["sso@example.com"].status).toBe("member");
    expect(by["primary@example.com"].status).toBe("member");
    expect(by["applying@example.com"]).toMatchObject({ status: "in_process", note: "Already has a request to join in progress" });
    expect(by["closed@example.com"]).toMatchObject({ status: "in_process", note: "Has a closed request to join" });
    expect(review.malformed).toEqual(["garbage"]);
    expect(review.repeated).toEqual(["new@example.com"]);

    expect(await db.select().from(existingMemberInvite)).toEqual(before);
    expect(mailer).not.toHaveBeenCalled();
  });

  it("refuses more addresses than one send allows", async () => {
    const { alice } = await createFixtures();
    const raw = Array.from({ length: MAX_MEMBER_INVITES_PER_SEND + 1 }, (_, i) => `p${i}@example.com`).join("\n");
    await expect(reviewMemberInvites(alice, raw)).rejects.toThrow(/at most/);
  });

  it("is for administrators only", async () => {
    const { alice, bob, branch } = await createFixtures();
    await closeAdminsTo(alice, branch.id);
    await expect(reviewMemberInvites(bob, "x@example.com")).rejects.toThrow(ForbiddenError);
    await expect(reviewMemberInvites(alice, "x@example.com")).resolves.toBeDefined();
  });
});

describe("sending", () => {
  it("mails each address its own link, bound to that address, with the message merged for them", async () => {
    const { alice, community: c } = await createFixtures();
    const result = await sendMemberInvites(alice, {
      raw: "Dana <dana@example.com>, erin@example.com",
      subject: "{writer} invites {name} to {community}",
      body: "Hi {name}: {link}",
      expiresInDays: 7,
    });

    expect(result.outcomes).toEqual([
      { email: "dana@example.com", name: "Dana", outcome: "sent", renewed: false },
      { email: "erin@example.com", name: null, outcome: "sent", renewed: false },
    ]);
    const mails = sentMail();
    expect(mails).toHaveLength(2);
    expect(mails[0].subject).toBe("Alice invites Dana to Test Community");
    expect(mails[1].subject).toBe("Alice invites there to Test Community");

    const danaToken = tokenIn(mails[0]);
    const erinToken = tokenIn(mails[1]);
    expect(danaToken).not.toBe(erinToken);
    expect(mails[0].text).toBe(`Hi Dana: ${publicAppUrl()}/member-invite/${danaToken}`);

    const dana = await getMemberInviteByToken(danaToken);
    expect(dana).toMatchObject({ email: "dana@example.com", name: "Dana", communityId: c.id, createdBy: alice.id });
    expect((await getMemberInviteByToken(erinToken))?.email).toBe("erin@example.com");
    // A week, not the default thirty days.
    const days = (dana!.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThan(7.1);
    expect(dana!.lastSentAt).not.toBeNull();
    expect(dana!.sendAttempts).toBe(1);
    expect(dana!.lastSendError).toBeNull();
  });

  it("never stores the raw token", async () => {
    const { alice } = await createFixtures();
    await sendMemberInvites(alice, { ...SEND, raw: "dana@example.com" });
    const token = lastTokenFor("dana@example.com");
    const [row] = await db.select().from(existingMemberInvite);
    expect(Object.values(row).map(String).some((v) => v.includes(token))).toBe(false);
  });

  it("refuses a message with no {link} in it, and mails nothing", async () => {
    const { alice } = await createFixtures();
    await expect(
      sendMemberInvites(alice, { raw: "dana@example.com", subject: "Hello", body: "Come and join us" }),
    ).rejects.toThrow(/\{link\}/);
    expect(mailer).not.toHaveBeenCalled();
    expect(await db.select().from(existingMemberInvite)).toHaveLength(0);
  });

  it("refuses an empty subject, an empty body, an odd expiry and an empty list", async () => {
    const { alice } = await createFixtures();
    await expect(sendMemberInvites(alice, { raw: "a@example.com", subject: " ", body: "{link}" })).rejects.toThrow();
    await expect(sendMemberInvites(alice, { raw: "a@example.com", subject: "s", body: " " })).rejects.toThrow();
    await expect(sendMemberInvites(alice, { ...SEND, raw: "a@example.com", expiresInDays: 365 })).rejects.toThrow();
    await expect(sendMemberInvites(alice, { ...SEND, raw: "not an address" })).rejects.toThrow(/no addresses/);
  });

  it("does not invite somebody who is already a member or already in the application process", async () => {
    const { alice, community: c } = await createFixtures();
    await memberWithEmail(c.id, "Existing", "existing@example.com");
    const [lane] = await setLanes(c.id, [{ name: "Open", kind: "public" }]);
    await createAdmissionArrival({ communityId: c.id, cycleId: null, email: "applying@example.com", name: "Applying", lane, route: "application" });

    const { outcomes } = await sendMemberInvites(alice, { ...SEND, raw: "existing@example.com, applying@example.com, fresh@example.com" });
    expect(outcomes.map((o) => [o.email, o.outcome])).toEqual([
      ["existing@example.com", "already_member"],
      ["applying@example.com", "in_process"],
      ["fresh@example.com", "sent"],
    ]);
    expect(sentMail().map((m) => m.to)).toEqual(["fresh@example.com"]);
    expect(await db.select().from(existingMemberInvite)).toHaveLength(1);
  });

  it("records a failed send, says why, and carries on with the others", async () => {
    const { alice } = await createFixtures();
    mailer.mockImplementation(async (to) => {
      if (to === "bad@example.com") throw new Error("the relay said no");
      return "sent";
    });

    const { outcomes } = await sendMemberInvites(alice, { ...SEND, raw: "ok1@example.com, bad@example.com, ok2@example.com" });
    expect(outcomes.map((o) => o.outcome)).toEqual(["sent", "not_sent", "sent"]);
    expect(outcomes[1]).toMatchObject({ outcome: "not_sent", error: "the relay said no" });

    const rows = await db.select().from(existingMemberInvite);
    const bad = rows.find((r) => r.email === "bad@example.com")!;
    expect(bad).toMatchObject({ lastSentAt: null, sendAttempts: 1, lastSendError: "the relay said no" });
    expect(rows.filter((r) => r.lastSentAt !== null)).toHaveLength(2);
  });

  it("reports mail that was only logged as not sent, rather than as success", async () => {
    const { alice } = await createFixtures();
    mailer.mockResolvedValue("logged");
    const { outcomes } = await sendMemberInvites(alice, { ...SEND, raw: "dana@example.com" });
    expect(outcomes[0]).toMatchObject({ outcome: "not_sent", error: expect.stringMatching(/isn't set up/) });
    const [row] = await db.select().from(existingMemberInvite);
    expect(row.lastSentAt).toBeNull();
    expect(row.lastSendError).toMatch(/isn't set up/);
  });

  it("sends again to an open invitation with a fresh link instead of making a second one", async () => {
    const { alice, bob } = await createFixtures();
    await sendMemberInvites(alice, { ...SEND, raw: "Dana <dana@example.com>", expiresInDays: 7 });
    const first = lastTokenFor("dana@example.com");
    const [before] = await db.select().from(existingMemberInvite);

    const again = await sendMemberInvites(bob, { ...SEND, raw: "dana@example.com", expiresInDays: 90 });
    expect(again.outcomes[0]).toMatchObject({ outcome: "sent", renewed: true });

    const rows = await db.select().from(existingMemberInvite);
    expect(rows).toHaveLength(1);
    // Still the administrator who first sent it, still the name they gave.
    expect(rows[0]).toMatchObject({ id: before.id, createdBy: alice.id, name: "Dana", sendAttempts: 2 });
    expect(rows[0].expiresAt.getTime()).toBeGreaterThan(before.expiresAt.getTime());

    const second = lastTokenFor("dana@example.com");
    expect(second).not.toBe(first);
    expect(await getMemberInviteByToken(first)).toBeUndefined();
    expect((await getMemberInviteByToken(second))?.id).toBe(before.id);
  });

  it("renews an expired invitation rather than adding a second row for the address", async () => {
    const { alice } = await createFixtures();
    await sendMemberInvites(alice, { ...SEND, raw: "dana@example.com" });
    await db.update(existingMemberInvite).set({ expiresAt: new Date(Date.now() - 1000) });
    expect((await listMemberInvites(alice))[0].status).toBe("expired");

    const { outcomes } = await sendMemberInvites(alice, { ...SEND, raw: "dana@example.com" });
    expect(outcomes[0]).toMatchObject({ outcome: "sent", renewed: true });
    expect(await db.select().from(existingMemberInvite)).toHaveLength(1);
    expect((await listMemberInvites(alice))[0].status).toBe("pending");
  });

  it("lets two administrators send to one address at once and still ends with one open invitation", async () => {
    const { alice, bob } = await createFixtures();
    await Promise.all([
      sendMemberInvites(alice, { ...SEND, raw: "dana@example.com" }),
      sendMemberInvites(bob, { ...SEND, raw: "dana@example.com" }),
    ]);
    expect(await db.select().from(existingMemberInvite)).toHaveLength(1);
  });

  it("invites again after a revoke, because a revoked invitation frees the address", async () => {
    const { alice } = await createFixtures();
    await sendMemberInvites(alice, { ...SEND, raw: "dana@example.com" });
    const [first] = await db.select().from(existingMemberInvite);
    await revokeMemberInvite(alice, first.id);

    const { outcomes } = await sendMemberInvites(alice, { ...SEND, raw: "dana@example.com" });
    expect(outcomes[0]).toMatchObject({ outcome: "sent", renewed: false });
    const rows = await db.select().from(existingMemberInvite);
    expect(rows).toHaveLength(2);
    expect(rows.filter((r) => r.revokedAt === null)).toHaveLength(1);
  });

  it("is for administrators only", async () => {
    const { alice, bob, branch } = await createFixtures();
    await closeAdminsTo(alice, branch.id);
    await expect(sendMemberInvites(bob, { ...SEND, raw: "dana@example.com" })).rejects.toThrow(ForbiddenError);
    expect(mailer).not.toHaveBeenCalled();
    expect(await db.select().from(existingMemberInvite)).toHaveLength(0);
  });

  it("writes one history entry carrying counts and never a name or an address", async () => {
    const { alice } = await createFixtures();
    mailer.mockImplementation(async (to) => {
      if (to === "bad@example.com") throw new Error("nope");
      return "sent";
    });
    await sendMemberInvites(alice, { ...SEND, raw: "Dana Secretname <dana@example.com>, erin@example.com, bad@example.com" });

    const rows = await db.select().from(settingsChange).where(eq(settingsChange.entity, "existing_member_invite"));
    // Counts only: two went out, one didn't.
    expect(rows.map((r) => [r.field, r.newValue]).sort()).toEqual([
      ["invitationsSent", 2],
      ["notDelivered", 1],
    ]);
    expect(rows.every((r) => r.entityId === null && r.entityLabel === null)).toBe(true);
    // And the history screen says it as a tally, not as a setting that changed.
    expect(rows.map((r) => describeChange(r)).sort()).toEqual(["1 invitation could not be delivered", "2 invitations sent"]);
    const text = JSON.stringify(rows);
    expect(text).not.toContain("@");
    expect(text).not.toContain("Secretname");
    expect(text).not.toContain("Dana");
  });

  it("writes no history when nothing was invited", async () => {
    const { alice, community: c } = await createFixtures();
    await memberWithEmail(c.id, "Existing", "existing@example.com");
    await sendMemberInvites(alice, { ...SEND, raw: "existing@example.com" });
    expect(await db.select().from(settingsChange).where(eq(settingsChange.entity, "existing_member_invite"))).toHaveLength(0);
  });
});

describe("resending, revoking and listing", () => {
  it("resends with a new link, and the old link stops working", async () => {
    const { alice } = await createFixtures();
    await sendMemberInvites(alice, { ...SEND, raw: "Dana <dana@example.com>" });
    const old = lastTokenFor("dana@example.com");
    const [row] = await db.select().from(existingMemberInvite);
    mailer.mockClear();

    const out = await resendMemberInvite(alice, row.id);
    expect(out).toMatchObject({ outcome: "sent", renewed: true });
    expect(sentMail()).toHaveLength(1);
    expect(sentMail()[0].subject).toBe("Alice is inviting you to Test Community");
    expect(await getMemberInviteByToken(old)).toBeUndefined();
    expect((await getMemberInviteByToken(lastTokenFor("dana@example.com")))?.id).toBe(row.id);
  });

  it("refuses to resend what has been used or revoked, or what has since become a member", async () => {
    const { alice, community: c } = await createFixtures();
    await sendMemberInvites(alice, { ...SEND, raw: "used@example.com, revoked@example.com, since@example.com" });
    const rows = await db.select().from(existingMemberInvite);
    const id = (email: string) => rows.find((r) => r.email === email)!.id;

    await redeemMemberInvite(lastTokenFor("used@example.com"), {});
    await revokeMemberInvite(alice, id("revoked@example.com"));
    await memberWithEmail(c.id, "Since", "since@example.com");

    await expect(resendMemberInvite(alice, id("used@example.com"))).rejects.toThrow(/already joined/);
    await expect(resendMemberInvite(alice, id("revoked@example.com"))).rejects.toThrow(/revoked/);
    await expect(resendMemberInvite(alice, id("since@example.com"))).rejects.toThrow(/already belongs to a member/);
  });

  it("revokes once, and a revoked link can no longer be used", async () => {
    const { alice } = await createFixtures();
    await sendMemberInvites(alice, { ...SEND, raw: "dana@example.com" });
    const token = lastTokenFor("dana@example.com");
    const [row] = await db.select().from(existingMemberInvite);

    await revokeMemberInvite(alice, row.id);
    await expect(revokeMemberInvite(alice, row.id)).rejects.toThrow(/already been revoked/);
    await expect(redeemMemberInvite(token, {})).rejects.toThrow(/revoked/);
    expect(await db.select().from(member).where(eq(member.communityId, alice.communityId))).toHaveLength(2);
  });

  it("does not revoke one that was already redeemed", async () => {
    const { alice } = await createFixtures();
    await sendMemberInvites(alice, { ...SEND, raw: "dana@example.com" });
    const [row] = await db.select().from(existingMemberInvite);
    await redeemMemberInvite(lastTokenFor("dana@example.com"), {});
    await expect(revokeMemberInvite(alice, row.id)).rejects.toThrow(/already joined/);
  });

  it("will not touch another community's invitation, nor an unknown one", async () => {
    const { alice } = await createFixtures();
    const [other] = await db.insert(community).values({ name: "Elsewhere" }).returning();
    const [stranger] = await db.insert(member).values({ communityId: other.id, name: "Stranger" }).returning();
    const [foreign] = await db
      .insert(existingMemberInvite)
      .values({ communityId: other.id, createdBy: stranger.id, email: "x@example.com", tokenHash: "h", expiresAt: new Date(Date.now() + 1e9) })
      .returning();

    await expect(revokeMemberInvite(alice, foreign.id)).rejects.toThrow(NotFoundError);
    await expect(resendMemberInvite(alice, foreign.id)).rejects.toThrow(NotFoundError);
    await expect(revokeMemberInvite(alice, "00000000-0000-0000-0000-000000000000")).rejects.toThrow(NotFoundError);
    expect(await listMemberInvites(alice)).toEqual([]);
  });

  it("lists every invitation with its status, newest first, and never the token", async () => {
    const { alice } = await createFixtures();
    await sendMemberInvites(alice, { ...SEND, raw: "one@example.com" });
    await sendMemberInvites(alice, { ...SEND, raw: "two@example.com" });
    await sendMemberInvites(alice, { ...SEND, raw: "three@example.com" });
    const rows = await db.select().from(existingMemberInvite);
    const id = (email: string) => rows.find((r) => r.email === email)!.id;
    await redeemMemberInvite(lastTokenFor("one@example.com"), {});
    await revokeMemberInvite(alice, id("two@example.com"));

    const list = await listMemberInvites(alice);
    expect(list.map((r) => [r.email, r.status])).toEqual([
      ["three@example.com", "pending"],
      ["two@example.com", "revoked"],
      ["one@example.com", "redeemed"],
    ]);
    expect(Object.keys(list[0])).not.toContain("tokenHash");
    expect(list[2].redeemedByMemberId).not.toBeNull();
    // Who sent each one, and who the joined one became, so the screen needn't look them up.
    expect(list.map((r) => r.createdByName)).toEqual(["Alice", "Alice", "Alice"]);
    expect(list.map((r) => r.joinedName)).toEqual([null, null, "one"]);
  });

  it("is for administrators only", async () => {
    const { alice, bob, branch } = await createFixtures();
    await sendMemberInvites(alice, { ...SEND, raw: "dana@example.com" });
    const [row] = await db.select().from(existingMemberInvite);
    await closeAdminsTo(alice, branch.id);
    await expect(listMemberInvites(bob)).rejects.toThrow(ForbiddenError);
    await expect(resendMemberInvite(bob, row.id)).rejects.toThrow(ForbiddenError);
    await expect(revokeMemberInvite(bob, row.id)).rejects.toThrow(ForbiddenError);
  });
});

describe("the review step", () => {
  it("says how each address will be treated, and shows the first message as its person will read it", async () => {
    const { alice, community: c } = await createFixtures();
    await memberWithEmail(c.id, "Existing", "existing@example.com");
    await sendMemberInvites(alice, { ...SEND, raw: "again@example.com" });
    mailer.mockClear();

    const preview = await previewMemberInvites(alice, {
      ...SEND,
      raw: "existing@example.com\nDana Rivers <dana@example.com>\nagain@example.com\nnot-an-address",
    });

    expect(preview.recipients.map((r) => [r.email, r.status])).toEqual([
      ["existing@example.com", "member"],
      ["dana@example.com", "new"],
      ["again@example.com", "resend"],
    ]);
    expect(preview.malformed).toEqual(["not-an-address"]);
    expect(preview.toSend).toBe(2);
    // The member is skipped, so the example is the first person who will really get one.
    expect(preview.example?.to).toBe("dana@example.com");
    expect(preview.example?.subject).toBe("Alice is inviting you to Test Community");
    expect(preview.example?.text).toContain("Hello Dana Rivers,");
    expect(preview.example?.text).toContain(`${publicAppUrl()}/member-invite/`);
    expect(preview.example?.text).not.toContain("{");
  });

  it("writes and sends nothing", async () => {
    const { alice } = await createFixtures();
    await previewMemberInvites(alice, { ...SEND, raw: "dana@example.com, erin@example.com" });
    expect(mailer).not.toHaveBeenCalled();
    expect(await db.select().from(existingMemberInvite)).toHaveLength(0);
    expect(await db.select().from(settingsChange).where(eq(settingsChange.entity, "existing_member_invite"))).toHaveLength(0);
  });

  it("has no example, and nothing to send, when nobody on the list can be invited", async () => {
    const { alice, community: c } = await createFixtures();
    await memberWithEmail(c.id, "Existing", "existing@example.com");
    const preview = await previewMemberInvites(alice, { ...SEND, raw: "existing@example.com" });
    expect(preview.example).toBeNull();
    expect(preview.toSend).toBe(0);
  });

  it("stops a message without {link} here, as sending would, and checks the same fields", async () => {
    const { alice } = await createFixtures();
    await expect(previewMemberInvites(alice, { ...SEND, body: "Come and join us", raw: "dana@example.com" })).rejects.toThrow(/\{link\}/);
    await expect(previewMemberInvites(alice, { ...SEND, subject: "  ", raw: "dana@example.com" })).rejects.toThrow(/subject/);
    await expect(previewMemberInvites(alice, { ...SEND, expiresInDays: 12, raw: "dana@example.com" })).rejects.toThrow(/7, 30 or 90/);
  });

  it("is for administrators only", async () => {
    const { alice, bob, branch } = await createFixtures();
    await closeAdminsTo(alice, branch.id);
    await expect(previewMemberInvites(bob, { ...SEND, raw: "dana@example.com" })).rejects.toThrow(ForbiddenError);
  });
});

describe("redeeming", () => {
  async function invited(email = "dana@example.com", name = "Dana") {
    const fixtures = await createFixtures();
    await sendMemberInvites(fixtures.alice, { ...SEND, raw: `${name} <${email}>` });
    return { ...fixtures, token: lastTokenFor(email) };
  }

  it("makes nothing until the link is used", async () => {
    const { community: c } = await invited();
    const everyone = await db.select().from(member).where(eq(member.communityId, c.id));
    expect(everyone.map((m) => m.name).sort()).toEqual(["Alice", "Bob"]);
    expect(await db.select().from(memberIdentity).where(eq(memberIdentity.loginEmail, "dana@example.com"))).toHaveLength(0);
  });

  it("makes an existing member: their address, a magic-link identity, a verified contact, and no admission", async () => {
    const { token, community: c } = await invited();
    const result = await redeemMemberInvite(token, { name: "Dana Rivers" });

    const [made] = await db.select().from(member).where(eq(member.id, result.memberId));
    expect(made).toMatchObject({ communityId: c.id, name: "Dana Rivers", joinedViaAdmissionId: null, referredByMemberId: null });

    const [identity] = await db.select().from(memberIdentity).where(eq(memberIdentity.memberId, made.id));
    expect(identity).toMatchObject({ provider: "magic_link", loginEmail: "dana@example.com" });

    const [contact] = await db.select().from(contactMethod).where(eq(contactMethod.memberId, made.id));
    expect(contact).toMatchObject({ value: "dana@example.com", isPrimary: true });
    expect(contact.verifiedAt).not.toBeNull();

    const [row] = await db.select().from(existingMemberInvite);
    expect(row.redeemedAt).not.toBeNull();
    expect(row.redeemedByMemberId).toBe(made.id);

    expect(await db.select().from(admission)).toHaveLength(0);
    expect(await db.select().from(accompaniment)).toHaveLength(0);
    expect(result.redirectTo).toBe("/getting-started");
    expect(result.signInInvited).toBe(false);
  });

  it("takes the name typed, else the one the administrator gave, else the start of the address", async () => {
    const a = await invited("a@example.com", "Given By Admin");
    expect((await db.select().from(member).where(eq(member.id, (await redeemMemberInvite(a.token, { name: "  " })).memberId)))[0].name).toBe("Given By Admin");

    await sendMemberInvites(a.alice, { ...SEND, raw: "nameless.person@example.com" });
    const bare = await redeemMemberInvite(lastTokenFor("nameless.person@example.com"), {});
    expect((await db.select().from(member).where(eq(member.id, bare.memberId)))[0].name).toBe("nameless.person");
  });

  it("counts as an existing member for the getting-started list, unlike somebody the funnel made", async () => {
    const fx = await invited();
    await db.update(community).set({ modulesEnabled: ["recruitment"] }).where(eq(community.id, fx.community.id));

    const result = await redeemMemberInvite(fx.token, {});
    const [made] = await db.select().from(member).where(eq(member.id, result.memberId));
    const gs = await computeGettingStarted(made);
    expect(findStep(gs, "recruitment_mode", null)).not.toBeNull();

    const [lane] = await setLanes(fx.community.id, [{ name: "Open", kind: "public" }]);
    const { arrival } = await createAdmissionArrival({ communityId: fx.community.id, cycleId: null, email: "new@example.com", name: "New", lane, route: "application" });
    const admitted = await admitArrival(arrival.id, { notify: false });
    if (admitted.waitlisted) throw new Error("unexpected waitlist");
    const [newcomer] = await db.select().from(member).where(eq(member.id, admitted.memberId));
    expect(findStep(await computeGettingStarted(newcomer), "recruitment_mode", null)).toBeNull();
  });

  it("lets two simultaneous clicks make exactly one member", async () => {
    const { token } = await invited();
    const results = await Promise.allSettled([redeemMemberInvite(token, {}), redeemMemberInvite(token, {})]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(failed.reason).toBeInstanceOf(ConflictError);
    expect(await db.select().from(memberIdentity).where(eq(memberIdentity.loginEmail, "dana@example.com"))).toHaveLength(1);
  });

  it("refuses an unknown, used, expired or revoked link, each in a sentence", async () => {
    await expect(redeemMemberInvite("not-a-real-token", {})).rejects.toThrow(NotFoundError);

    const { token, alice } = await invited();
    await redeemMemberInvite(token, {});
    await expect(redeemMemberInvite(token, {})).rejects.toThrow(/already been used/);

    await sendMemberInvites(alice, { ...SEND, raw: "late@example.com, gone@example.com" });
    const late = lastTokenFor("late@example.com");
    const gone = lastTokenFor("gone@example.com");
    await db.update(existingMemberInvite).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(existingMemberInvite.email, "late@example.com"));
    const goneRow = (await db.select().from(existingMemberInvite)).find((r) => r.email === "gone@example.com")!;
    await revokeMemberInvite(alice, goneRow.id);

    await expect(redeemMemberInvite(late, {})).rejects.toThrow(/expired/);
    await expect(redeemMemberInvite(gone, {})).rejects.toThrow(/revoked/);
  });

  it("does not spend the link when the address has become a member by another route in the meantime", async () => {
    for (const provider of ["magic_link", "oidc"] as const) {
      await resetDatabase();
      const { token, community: c } = await invited();
      await memberWithEmail(c.id, "Already", "dana@example.com", provider);

      await expect(redeemMemberInvite(token, {})).rejects.toThrow(/already belongs to a member/);
      const [row] = await db.select().from(existingMemberInvite);
      expect(row.redeemedAt).toBeNull();
      expect(row.redeemedByMemberId).toBeNull();
      expect(await db.select().from(member).where(eq(member.name, "Dana"))).toHaveLength(0);
    }
  });
});

describe("what the person's page shows", () => {
  async function invited(raw = "Dana <dana@example.com>") {
    const fixtures = await createFixtures();
    await sendMemberInvites(fixtures.alice, { ...SEND, raw });
    return { ...fixtures, token: lastTokenFor("dana@example.com") };
  }

  it("shows a usable link's community, address and prefilled name, and nothing is made by looking", async () => {
    const { token } = await invited();
    expect(await getMemberInvitePageView(token)).toEqual({
      kind: "ready",
      communityName: "Test Community",
      email: "dana@example.com",
      name: "Dana",
      providerEmailExpected: false,
    });
    expect(await db.select().from(memberIdentity).where(eq(memberIdentity.loginEmail, "dana@example.com"))).toHaveLength(0);
    expect((await db.select().from(existingMemberInvite))[0].redeemedAt).toBeNull();
  });

  it("says nothing about an unknown link, and no address about a refused one", async () => {
    expect(await getMemberInvitePageView("nonsense")).toEqual({ kind: "invalid" });

    const { token, alice } = await invited();
    await redeemMemberInvite(token, {});
    const used = await getMemberInvitePageView(token);
    expect(used).toMatchObject({ kind: "refused", canLogIn: true, message: expect.stringMatching(/already been used/) });
    expect(JSON.stringify(used)).not.toContain("dana@example.com");

    await sendMemberInvites(alice, { ...SEND, raw: "late@example.com, gone@example.com" });
    const late = lastTokenFor("late@example.com");
    const gone = lastTokenFor("gone@example.com");
    await db.update(existingMemberInvite).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(existingMemberInvite.email, "late@example.com"));
    const goneRow = (await db.select().from(existingMemberInvite)).find((r) => r.email === "gone@example.com")!;
    await revokeMemberInvite(alice, goneRow.id);

    expect(await getMemberInvitePageView(late)).toMatchObject({ kind: "refused", canLogIn: false, message: expect.stringMatching(/expired/) });
    expect(await getMemberInvitePageView(gone)).toMatchObject({ kind: "refused", canLogIn: false, message: expect.stringMatching(/revoked/) });
  });

  it("says so up front when the address has become a member by another route since", async () => {
    const { token, community: c } = await invited();
    await memberWithEmail(c.id, "Already", "dana@example.com", "oidc");
    expect(await getMemberInvitePageView(token)).toMatchObject({
      kind: "refused",
      canLogIn: true,
      message: expect.stringMatching(/already belongs to a member/),
    });
  });

  it("warns about the provider's email only when provisioning will actually send one", async () => {
    const { token, community: c } = await invited();
    const sso = { oidcIssuerUrl: "https://idp.example.test", oidcClientId: "client", oidcRequiredRole: "orchard" };

    // Configured, but the community hasn't asked for accounts to be made: no email is coming.
    await db.update(community).set({ ...sso, ssoCreateOnAdmit: false }).where(eq(community.id, c.id));
    expect(await getMemberInvitePageView(token)).toMatchObject({ kind: "ready", providerEmailExpected: false });

    await db.update(community).set({ ssoCreateOnAdmit: true }).where(eq(community.id, c.id));
    expect(await getMemberInvitePageView(token)).toMatchObject({ kind: "ready", providerEmailExpected: true });

    // Asked for accounts but not configured at all: still nothing to promise.
    await db.update(community).set({ oidcIssuerUrl: null }).where(eq(community.id, c.id));
    expect(await getMemberInvitePageView(token)).toMatchObject({ kind: "ready", providerEmailExpected: false });
  });
});

describe("the sign-in provider", () => {
  async function ssoCommunity(provision: boolean) {
    const fixtures = await createFixtures();
    const [c] = await db
      .update(community)
      .set({
        oidcIssuerUrl: zitadel.url,
        oidcClientId: "client",
        oidcRequiredRole: "orchard",
        ssoJoinPolicy: "anyone_with_role",
        ssoCreateOnAdmit: provision,
      })
      .where(eq(community.id, fixtures.community.id))
      .returning();
    await sendMemberInvites(fixtures.alice, { ...SEND, raw: "Dana <dana@example.com>" });
    return { ...fixtures, community: c, token: lastTokenFor("dana@example.com") };
  }

  it("is asked for the account only when the person comes, and invites them to set up their sign-in", async () => {
    const { token, community: c } = await ssoCommunity(true);
    // Sending asked the provider for nothing.
    expect(zitadel.calls).toEqual([]);
    expect(zitadel.users).toHaveLength(0);

    const result = await redeemMemberInvite(token, {});
    expect(result.signInInvited).toBe(true);
    expect(zitadel.users).toHaveLength(1);
    expect(zitadel.users[0]).toMatchObject({ email: "dana@example.com", invited: true });
    expect(zitadel.grants).toHaveLength(1);

    const identities = await db.select().from(memberIdentity).where(eq(memberIdentity.memberId, result.memberId));
    expect(identities.map((i) => i.provider).sort()).toEqual(["magic_link", "oidc"]);
    expect(identities.find((i) => i.provider === "oidc")!.providerSubject).toBe(zitadel.users[0].id);
    const [setup] = await db.select().from(signInSetup).where(eq(signInSetup.memberId, result.memberId));
    expect(setup.status).toBe("done");

    // The whole point: their first sign-in at the provider is this member, not a held one.
    const resolved = await resolveOidcSignIn(c, {
      sub: zitadel.users[0].id,
      email: "dana@example.com",
      emailVerified: true,
      nickname: null,
      givenName: "Dana",
    });
    expect(resolved).toMatchObject({ kind: "member", member: { id: result.memberId } });
  });

  it("still makes the member when the provider is down, and leaves the failure for the administrators' to-do", async () => {
    const { token, alice } = await ssoCommunity(true);
    zitadel.failWith = 500;

    const result = await redeemMemberInvite(token, {});
    expect(result.signInInvited).toBe(false);
    expect((await db.select().from(member).where(eq(member.id, result.memberId))).length).toBe(1);
    const todos = await listSignInTodos(alice);
    expect(todos).toHaveLength(1);
    expect(todos[0].setup.memberId).toBe(result.memberId);
  });

  it("grants the role without a second invitation to somebody who already has an account there", async () => {
    const { token } = await ssoCommunity(true);
    const existing = zitadel.seedUser("dana@example.com");

    const result = await redeemMemberInvite(token, {});
    expect(result.signInInvited).toBe(false);
    expect(zitadel.users).toHaveLength(1);
    expect(zitadel.users[0].invited).toBe(false);
    expect(zitadel.grants[0]).toMatchObject({ userId: existing.id });
    const oidc = (await db.select().from(memberIdentity).where(and(eq(memberIdentity.memberId, result.memberId), eq(memberIdentity.provider, "oidc"))))[0];
    expect(oidc.providerSubject).toBe(existing.id);
  });

  it("does not touch the provider when the community hasn't asked for accounts to be made", async () => {
    const { token } = await ssoCommunity(false);
    const result = await redeemMemberInvite(token, {});
    expect(result.signInInvited).toBe(false);
    expect(zitadel.calls).toEqual([]);
    expect(await db.select().from(signInSetup)).toHaveLength(0);
  });
});

describe("the mailer", () => {
  const saved = { brevo: process.env.BREVO_API_KEY, smtp: process.env.SMTP_HOST };
  afterEach(() => {
    if (saved.brevo === undefined) delete process.env.BREVO_API_KEY;
    else process.env.BREVO_API_KEY = saved.brevo;
    if (saved.smtp === undefined) delete process.env.SMTP_HOST;
    else process.env.SMTP_HOST = saved.smtp;
    vi.restoreAllMocks();
  });

  it("says 'logged', not 'sent', when no provider is configured, and says so to isMailConfigured", async () => {
    const actual = await vi.importActual<typeof import("@/lib/mailer")>("@/lib/mailer");
    delete process.env.BREVO_API_KEY;
    delete process.env.SMTP_HOST;
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    expect(actual.isMailConfigured()).toBe(false);
    await expect(actual.sendMemberInviteEmail("dana@example.com", { subject: "s", text: "t" })).resolves.toBe("logged");
    expect(log).toHaveBeenCalled();

    process.env.SMTP_HOST = "smtp.example.test";
    expect(actual.isMailConfigured()).toBe(true);
  });

  it("says 'sent' once the Brevo API accepted it", async () => {
    const actual = await vi.importActual<typeof import("@/lib/mailer")>("@/lib/mailer");
    process.env.BREVO_API_KEY = "key";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 201 }));

    await expect(actual.sendMemberInviteEmail("dana@example.com", { subject: "s", text: "t" })).resolves.toBe("sent");
    const body = JSON.parse((fetchSpy.mock.calls[0][1] as RequestInit).body as string);
    expect(body).toMatchObject({ to: [{ email: "dana@example.com" }], subject: "s" });
    // The administrator's text, whole, then the platform's footer (community-voice plan §3.6).
    expect(body.textContent).toMatch(/^t\n\n-- \nSent by .+\.$/);
    // And the same as HTML beside it (step E2).
    expect(body.htmlContent).toMatch(/^<!DOCTYPE html>.*<p [^>]*>t<\/p>.*Sent by /);
  });
});
