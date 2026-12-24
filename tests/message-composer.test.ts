import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/db";
import { member, memberIdentity, outboundMessage } from "@/db/schema";
import { claimTask } from "@/lib/tasks";
import { createFixtures, grantPermission, holdAdminsTask, insertTask, resetDatabase } from "./helpers";

// docs/plans/community-voice-plan.md §5, step C1: one composer for every message a
// person writes. What a member types is the content format, checked when it is
// sent, kept as written in the log, and merged for each person only as it goes
// out. These drive the real send paths with the mailer substituted, to see the
// text each person would get.

vi.mock("@/lib/mailer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/mailer")>();
  return { ...actual, sendOutboundMessageEmail: vi.fn(async () => "sent"), sendMemberInviteEmail: vi.fn(async () => "sent") };
});
import { sendMemberInviteEmail, sendOutboundMessageEmail } from "@/lib/mailer";
import { checkMessageText, listMessagesForReading, loggedMessageText, sendOutboundMessage, sendTestMessage } from "@/lib/messages";
import { sendTestMemberInvite } from "@/lib/member-invites";

type Fixtures = Awaited<ReturnType<typeof createFixtures>>;
const mailed = vi.mocked(sendOutboundMessageEmail);

async function giveEmail(memberId: string, email: string) {
  await db.insert(memberIdentity).values({ memberId, provider: "magic_link", loginEmail: email });
}

// Alice coordinates the branch; Bob holds a task in it, so he is on its roster.
async function branchWithBob(fx: Fixtures) {
  const coordination = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, { title: "Coordination" });
  await grantPermission(fx.community.id, "branch_coordination", coordination.id);
  await claimTask(fx.alice, coordination.id);
  const rostered = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, { title: "Picking" });
  await claimTask(fx.bob, rostered.id);
  await giveEmail(fx.alice.id, "alice@example.org");
  await giveEmail(fx.bob.id, "bob@example.org");
}

let fx: Fixtures;
beforeEach(async () => {
  await resetDatabase();
  mailed.mockClear();
  vi.mocked(sendMemberInviteEmail).mockClear();
  fx = await createFixtures();
});

describe("what a message may say", () => {
  it("offers each person's name to a group, and nobody's to an announcement or a subject", () => {
    expect(() => checkMessageText("branch", { subject: "From {writer}", body: "Hello {name}, from {community}" })).not.toThrow();
    expect(() => checkMessageText("community", { subject: "News", body: "Hello {name}" })).toThrow(/name/);
    expect(() => checkMessageText("branch", { subject: "For {name}", body: "Hi" })).toThrow(/name/);
  });

  it("refuses an unknown placeholder and an unsafe link, naming the line", () => {
    expect(() => checkMessageText("branch", { subject: "Hi", body: "One\n{nope}" })).toThrow(/line 2/i);
    expect(() => checkMessageText("branch", { subject: "Hi", body: "[x](javascript:alert(1))" })).toThrow();
  });

  it("logs nothing when the text is refused", async () => {
    await branchWithBob(fx);
    await expect(
      sendOutboundMessage(fx.alice, { scope: "branch", branchId: fx.branch.id, subject: "Hi", body: "{nope}" }),
    ).rejects.toMatchObject({ status: 400 });
    expect(await db.select().from(outboundMessage)).toEqual([]);
    expect(mailed).not.toHaveBeenCalled();
  });
});

describe("sending", () => {
  it("keeps the text as written and merges each person's own name and full links into their email", async () => {
    await branchWithBob(fx);
    const created = await sendOutboundMessage(fx.alice, {
      scope: "branch",
      branchId: fx.branch.id,
      subject: "Picking from {writer}",
      body: "Hello {name},\n\nThe list is on [the board](/board).",
    });
    expect(created.format).toBe("content");
    expect(created.body).toBe("Hello {name},\n\nThe list is on [the board](/board).");

    const toBob = mailed.mock.calls.find(([address]) => address === "bob@example.org")?.[1];
    expect(toBob?.subject).toBe("Picking from Alice");
    expect(toBob?.body).toMatch(/^Hello Bob,\n\nThe list is on the board \(https?:\/\/[^)]+\/board\)\.$/);
    expect(toBob?.category).toBe("targeted_message");
    expect(toBob?.replyTo).toBeUndefined();
  });

  it("puts the writer's address on it as the reply-to only when they ask", async () => {
    await branchWithBob(fx);
    await sendOutboundMessage(fx.alice, {
      scope: "branch",
      branchId: fx.branch.id,
      subject: "Hi",
      body: "Write back",
      repliesToWriter: true,
    });
    expect(mailed.mock.calls.find(([a]) => a === "bob@example.org")?.[1].replyTo).toBe("alice@example.org");
  });
});

describe("the log", () => {
  it("shows a recipient their own name, the writer where names go, and an older plain message as typed", async () => {
    await branchWithBob(fx);
    await sendOutboundMessage(fx.alice, { scope: "branch", branchId: fx.branch.id, subject: "From {writer}", body: "Hello {name}" });

    const [forBob] = await listMessagesForReading(fx.bob);
    expect(forBob.text).toMatchObject({ format: "content", subject: "From Alice", values: { name: "Bob" } });
    const [forAlice] = await listMessagesForReading(fx.alice);
    expect(forAlice.text).toMatchObject({ values: { name: "(their name)" } });

    const plain = loggedMessageText(
      { scope: "branch", subject: "Old {thing}", body: "*as typed*", format: "plain", sentBy: fx.alice.id },
      { writer: "Alice", community: "C", viewer: fx.bob },
    );
    expect(plain).toEqual({ format: "plain", subject: "Old {thing}", body: "*as typed*" });
  });
});

describe("a test send", () => {
  it("goes to the writer alone, with their own name, and logs nothing", async () => {
    await branchWithBob(fx);
    const result = await sendTestMessage(fx.alice, {
      scope: "branch",
      branchId: fx.branch.id,
      subject: "Hi",
      body: "Hello {name}",
    });
    expect(result).toEqual({ outcome: "sent", to: "alice@example.org" });
    expect(mailed).toHaveBeenCalledTimes(1);
    expect(mailed.mock.calls[0][0]).toBe("alice@example.org");
    expect(mailed.mock.calls[0][1].body).toBe("Hello Alice");
    expect(await db.select().from(outboundMessage)).toEqual([]);
  });

  it("can't be sent to an audience the writer couldn't send to", async () => {
    await branchWithBob(fx);
    await expect(
      sendTestMessage(fx.bob, { scope: "branch", branchId: fx.branch.id, subject: "Hi", body: "Hi" }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("says so when the writer has no address", async () => {
    await branchWithBob(fx);
    const [carol] = await db.insert(member).values({ communityId: fx.community.id, name: "Carol" }).returning();
    const coordination = await insertTask(fx.community.id, fx.branch.id, carol.id, { title: "Co-coordination" });
    await grantPermission(fx.community.id, "branch_coordination", coordination.id);
    await claimTask(carol, coordination.id);
    await expect(
      sendTestMessage(carol, { scope: "branch", branchId: fx.branch.id, subject: "Hi", body: "Hi" }),
    ).rejects.toThrow(/no email address/);
  });

  it("for an invitation, is for administrators, and carries a sample link", async () => {
    await holdAdminsTask(fx.alice, fx.branch.id);
    await giveEmail(fx.bob.id, "bob@example.org");
    await expect(sendTestMemberInvite(fx.bob, { subject: "Hi", body: "{link}" })).rejects.toMatchObject({ status: 403 });
    await giveEmail(fx.alice.id, "alice@example.org");
    const result = await sendTestMemberInvite(fx.alice, { subject: "Join {community}", body: "Hello {name}\n\n{link}" });
    expect(result).toEqual({ to: "alice@example.org", outcome: "sent" });
    const [, rendered] = vi.mocked(sendMemberInviteEmail).mock.calls[0];
    expect(rendered.text).toMatch(/^Hello Alice\n\nhttps?:\/\/\S+\/member-invite\/test-only$/);
  });
});
