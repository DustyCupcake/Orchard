import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { admission, admissionLane, community, memberIdentity } from "@/db/schema";
import { updateCommunity } from "@/lib/settings";
import { claimTask } from "@/lib/tasks";
import { createFixtures, grantPermission, insertTask, resetDatabase, withApplicationOnlyLanes } from "./helpers";

// docs/plans/community-voice-plan.md §5.2, step C1: a declined person is owed a
// word from the community. Most declines settle by themselves, so nothing is
// sent then; the decline sits on the joining holders' to-do list until one of
// them sends the message (starting from the rejection template) or says they
// told the person another way. The mailer is substituted to see what goes out.

vi.mock("@/lib/mailer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/mailer")>();
  return { ...actual, sendEmailOfKind: vi.fn(async () => "sent" as const) };
});
import { sendEmailOfKind } from "@/lib/mailer";
import {
  DEFAULT_DECLINE_BODY,
  getDeclineView,
  listDeclined,
  listDeclinesToTell,
  markDeclineHandled,
  sendDeclineMessage,
  sendTestDeclineMessage,
} from "@/lib/recruitment/decline-message";

type Fixtures = Awaited<ReturnType<typeof createFixtures>>;
const mailed = vi.mocked(sendEmailOfKind);

let fx: Fixtures;
let declined: typeof admission.$inferSelect;
let inFlight: typeof admission.$inferSelect;

async function arrival(name: string, email: string, declinedAt: Date | null) {
  const [lane] = await db.select().from(admissionLane).where(eq(admissionLane.communityId, fx.community.id)).limit(1);
  const [row] = await db
    .insert(admission)
    .values({
      communityId: fx.community.id,
      laneId: lane.id,
      route: "application",
      name,
      email,
      token: `token-${name}`,
      supportToken: `support-${name}`,
      declinedAt,
    })
    .returning();
  return row;
}

beforeEach(async () => {
  await resetDatabase();
  mailed.mockReset();
  mailed.mockImplementation(async () => "sent");
  fx = await createFixtures();
  const [row] = await db.select().from(community).where(eq(community.id, fx.community.id));
  await db
    .update(community)
    .set({ modulesEnabled: [...row.modulesEnabled, "recruitment"] })
    .where(eq(community.id, fx.community.id));
  await withApplicationOnlyLanes(fx.community.id);
  // Alice looks after joining; Bob doesn't.
  const joining = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, { title: "Joining" });
  await grantPermission(fx.community.id, "recruitment", joining.id);
  await claimTask(fx.alice, joining.id);
  declined = await arrival("Dana", "dana@example.org", new Date("2026-12-20T10:00:00Z"));
  inFlight = await arrival("Eli", "eli@example.org", null);
});

describe("the to-do list", () => {
  it("lists a declined person nobody has told, only to the people looking after joining", async () => {
    const todo = await listDeclinesToTell(fx.alice);
    expect(todo.personal.map((d) => d.name)).toEqual(["Dana"]);
    await expect(listDeclinesToTell(fx.bob)).rejects.toThrow();
  });

  it("starts from the community's template, or a plain one when there is none", async () => {
    expect((await getDeclineView(fx.alice, declined.id)).bodyDefault).toBe(DEFAULT_DECLINE_BODY);
    await updateCommunity(fx.alice, { recruitmentRejectionTemplate: "Dear {name},\n\nNot this time.\n\n{page_link}" });
    expect((await getDeclineView(fx.alice, declined.id)).bodyDefault).toBe("Dear {name},\n\nNot this time.\n\n{page_link}");
  });

  it("refuses a template that couldn't be sent as it stands", async () => {
    await expect(updateCommunity(fx.alice, { recruitmentRejectionTemplate: "Dear {nobody}" })).rejects.toThrow(/nobody/);
  });

  it("has nothing to tell someone who wasn't declined", async () => {
    await expect(getDeclineView(fx.alice, inFlight.id)).rejects.toMatchObject({ status: 409 });
    await expect(sendDeclineMessage(fx.alice, inFlight.id, { subject: "Hi", body: "Hi" })).rejects.toMatchObject({ status: 409 });
  });
});

describe("telling them", () => {
  it("sends it as the community with their own name and page, keeps it as written, and clears the to-do", async () => {
    await sendDeclineMessage(fx.alice, declined.id, {
      subject: "About joining {community}",
      body: "Hello {name},\n\nNot this time.\n\n{page_link}",
    });
    expect(mailed).toHaveBeenCalledTimes(1);
    const [to, kind, values] = mailed.mock.calls[0];
    expect(to).toBe("dana@example.org");
    expect(kind).toBe("admission_declined");
    expect(values.subject).toBe(`About joining ${fx.community.name}`);
    expect(values.message).toMatch(/^Hello Dana,/);
    expect(values.message).toContain("/admission/token-Dana");

    const [row] = await db.select().from(admission).where(eq(admission.id, declined.id));
    expect(row).toMatchObject({ declineTold: "sent", declineToldBy: fx.alice.id, declineBody: "Hello {name},\n\nNot this time.\n\n{page_link}" });
    expect((await listDeclinesToTell(fx.alice)).personal).toEqual([]);
    expect((await getDeclineView(fx.alice, declined.id)).told).toMatchObject({ how: "sent", by: fx.alice.name });
  });

  it("tells them once: a second send is refused and nothing more goes out", async () => {
    await sendDeclineMessage(fx.alice, declined.id, { subject: "Hi", body: "Hi {name}" });
    await expect(sendDeclineMessage(fx.alice, declined.id, { subject: "Hi", body: "Hi again" })).rejects.toMatchObject({ status: 409 });
    expect(mailed).toHaveBeenCalledTimes(1);
  });

  it("refuses text that couldn't be sent, and sends nothing", async () => {
    await expect(sendDeclineMessage(fx.alice, declined.id, { subject: "Hi", body: "Hi {nobody}" })).rejects.toThrow();
    expect(mailed).not.toHaveBeenCalled();
    expect((await listDeclinesToTell(fx.alice)).personal).toHaveLength(1);
  });

  it("leaves it on the to-do list when the mail didn't go", async () => {
    mailed.mockImplementationOnce(async () => "logged");
    await expect(sendDeclineMessage(fx.alice, declined.id, { subject: "Hi", body: "Hi" })).rejects.toThrow(/Mail isn't set up/);
    mailed.mockImplementationOnce(async () => {
      throw new Error("relay down");
    });
    await expect(sendDeclineMessage(fx.alice, declined.id, { subject: "Hi", body: "Hi" })).rejects.toThrow("relay down");
    const [row] = await db.select().from(admission).where(eq(admission.id, declined.id));
    expect(row.declineToldAt).toBeNull();
    expect((await listDeclinesToTell(fx.alice)).personal).toHaveLength(1);
  });

  it("can be marked as told another way, which sends nothing", async () => {
    await markDeclineHandled(fx.alice, declined.id);
    expect(mailed).not.toHaveBeenCalled();
    expect((await listDeclinesToTell(fx.alice)).personal).toEqual([]);
    expect((await getDeclineView(fx.alice, declined.id)).told).toMatchObject({ how: "handled", subject: null });
    await expect(markDeclineHandled(fx.alice, declined.id)).rejects.toMatchObject({ status: 409 });
  });

  it("is not for someone who doesn't look after joining", async () => {
    await expect(sendDeclineMessage(fx.bob, declined.id, { subject: "Hi", body: "Hi" })).rejects.toThrow();
    await expect(markDeclineHandled(fx.bob, declined.id)).rejects.toThrow();
    expect(mailed).not.toHaveBeenCalled();
  });

  it("lists the untold first on the Recruitment page", async () => {
    const other = await arrival("Fay", "fay@example.org", new Date("2026-12-21T10:00:00Z"));
    await markDeclineHandled(fx.alice, other.id);
    expect((await listDeclined(fx.alice)).map((d) => d.name)).toEqual(["Dana", "Fay"]);
  });
});

describe("a test to oneself", () => {
  it("goes to the holder with a sample page link, and leaves the decline untold", async () => {
    await db.insert(memberIdentity).values({ memberId: fx.alice.id, provider: "magic_link", loginEmail: "alice@example.org" });
    const { to } = await sendTestDeclineMessage(fx.alice, declined.id, { subject: "Hi", body: "Hello {name}\n\n{page_link}" });
    expect(to).toBe("alice@example.org");
    const [mailTo, , values] = mailed.mock.calls[0];
    expect(mailTo).toBe("alice@example.org");
    expect(values.message).toContain("Hello Dana");
    expect(values.message).toContain("/admission/test-only");
    expect(values.message).not.toContain("token-Dana");
    expect((await listDeclinesToTell(fx.alice)).personal).toHaveLength(1);
  });
});
