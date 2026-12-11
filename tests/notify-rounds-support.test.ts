import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { generateVAPIDKeys } from "web-push";
import { db } from "@/db";
import { community, member, memberIdentity, notificationPreference } from "@/db/schema";
import { registerPushSubscription } from "@/lib/notifications";
import { setPushTransportForTests } from "@/lib/notifications/push-send";
import { createQuestion, getCurrentRound, remindInputRoundClosing, resolveInputRounds, submitQuestionResponse } from "@/lib/input-rounds";
import { updateCommunity } from "@/lib/settings";
import { createForm } from "@/lib/forms";
import {
  createCommunityInvite,
  getArrivalByToken,
  pokeForSupport,
  redeemCommunityInvite,
} from "@/lib/recruitment";
import { createFixtures, insertTask, resetDatabase, setLanes } from "./helpers";

// Two more things that can reach a phone: an input round opening and about to close
// (both opt-in, since a round is for everyone), and a member being asked to vouch
// for someone (which could already be emailed). docs/plans/push-notifications-plan.md §14.

type MemberRow = typeof member.$inferSelect;
const keys = generateVAPIDKeys();
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const saved = { pub: process.env.VAPID_PUBLIC_KEY, priv: process.env.VAPID_PRIVATE_KEY, subject: process.env.VAPID_SUBJECT };
const HOUR = 60 * 60 * 1000;

type Pushed = { endpoint: string; payload: { title: string; body: string; url: string; tag?: string } };
let sent: Pushed[];
const devices = new Map<string, string>();

beforeEach(async () => {
  await resetDatabase();
  process.env.VAPID_PUBLIC_KEY = keys.publicKey;
  process.env.VAPID_PRIVATE_KEY = keys.privateKey;
  process.env.VAPID_SUBJECT = "mailto:admin@orchard.test";
  sent = [];
  devices.clear();
  setPushTransportForTests(async (subscription, payload) => {
    sent.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload) });
  });
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  setPushTransportForTests(null);
  vi.restoreAllMocks();
  for (const [name, value] of [
    ["VAPID_PUBLIC_KEY", saved.pub],
    ["VAPID_PRIVATE_KEY", saved.priv],
    ["VAPID_SUBJECT", saved.subject],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

async function addDevice(who: MemberRow) {
  const endpoint = `https://fcm.googleapis.com/fcm/send/${randomBytes(12).toString("hex")}`;
  await registerPushSubscription(
    who,
    { endpoint, keys: { p256dh: generateVAPIDKeys().publicKey, auth: randomBytes(16).toString("base64url") } },
    UA,
  );
  devices.set(who.id, endpoint);
}

const recipients = () => sent.map((s) => [...devices].find(([, ep]) => ep === s.endpoint)?.[0]).sort();

async function optIn(who: MemberRow, category: string) {
  await db.insert(notificationPreference).values({ memberId: who.id, category, channel: "push", enabled: true });
}

async function newMember(communityId: string, name: string) {
  const [row] = await db.insert(member).values({ communityId, name }).returning();
  return row;
}

describe("input rounds", () => {
  // Alice asks one question, a cutoff passes and it becomes the current round; Bob,
  // Carol and Dave are the other members, each with a device.
  async function setUp() {
    const fx = await createFixtures();
    const carol = await newMember(fx.community.id, "Carol");
    const dave = await newMember(fx.community.id, "Dave");
    const t = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, {});
    const people = [fx.alice, fx.bob, carol, dave];
    for (const m of people) await addDevice(m);
    return { ...fx, carol, dave, people, t };
  }

  const setCutoff = (communityId: string, at: Date) =>
    db.update(community).set({ nextInputRoundCutoffAt: at }).where(eq(community.id, communityId));

  // Cuts the round holding whatever is queued now.
  async function cutRound(communityId: string) {
    await setCutoff(communityId, new Date(Date.now() - HOUR));
    await resolveInputRounds();
    return (await getCurrentRound(communityId))!;
  }

  it("tells opted-in members when a round opens, once, and says how many questions there are", async () => {
    const s = await setUp();
    for (const m of [s.bob, s.carol]) await optIn(m, "input_round_open");
    await createQuestion(s.alice, s.t.id, { text: "Pancakes or eggs?" });
    await createQuestion(s.alice, s.t.id, { text: "Early or late?" });

    const round = await cutRound(s.community.id);

    expect(recipients()).toEqual([s.bob.id, s.carol.id].sort());
    expect(sent[0].payload).toMatchObject({ title: "A new round of questions is open", url: "/input-rounds", tag: `round:${round.id}` });
    expect(sent[0].payload.body).toContain("2 questions");
    sent.length = 0;
    await resolveInputRounds();
    expect(sent).toEqual([]);
  });

  it("rings nobody who hasn't asked to be rung: both are off until chosen", async () => {
    const s = await setUp();
    await createQuestion(s.alice, s.t.id, { text: "Pancakes or eggs?" });
    await cutRound(s.community.id);
    await createQuestion(s.alice, s.t.id, { text: "Early or late?" });
    await setCutoff(s.community.id, new Date(Date.now() + 6 * HOUR));
    await remindInputRoundClosing();
    expect(sent).toEqual([]);
  });

  it("says nothing when a cutoff passes with nothing queued, since no round is made", async () => {
    const s = await setUp();
    for (const m of s.people) await optIn(m, "input_round_open");
    await setCutoff(s.community.id, new Date(Date.now() - HOUR));
    await resolveInputRounds();
    expect(sent).toEqual([]);
  });

  describe("the closing reminder", () => {
    // The round holds Alice's first question. Carol has answered it; Bob and Dave
    // haven't. Alice has queued another, so the next cutoff will replace this round.
    async function withRoundAboutToClose(hoursLeft = 12) {
      const s = await setUp();
      for (const m of s.people) await optIn(m, "input_round_closing");
      const q = await createQuestion(s.alice, s.t.id, { text: "Pancakes or eggs?" });
      const round = await cutRound(s.community.id);
      await submitQuestionResponse(s.carol, q.id, { value: "Eggs" });
      await createQuestion(s.alice, s.t.id, { text: "Early or late?" });
      await setCutoff(s.community.id, new Date(Date.now() + hoursLeft * HOUR));
      sent.length = 0;
      return { ...s, round };
    }

    it("nudges, once, those who haven't answered any of it, and not its asker or anyone who has", async () => {
      const s = await withRoundAboutToClose();

      await remindInputRoundClosing();
      expect(recipients()).toEqual([s.bob.id, s.dave.id].sort());
      expect(sent[0].payload).toMatchObject({ url: "/input-rounds", tag: `round:${s.round.id}` });
      expect(sent[0].payload.title).toMatch(/closes within a day/);

      sent.length = 0;
      await remindInputRoundClosing();
      expect(sent).toEqual([]);
    });

    it("is not sent when nothing is queued to replace the round, because then it doesn't close", async () => {
      const s = await setUp();
      for (const m of s.people) await optIn(m, "input_round_closing");
      await createQuestion(s.alice, s.t.id, { text: "Pancakes or eggs?" });
      await cutRound(s.community.id);
      await setCutoff(s.community.id, new Date(Date.now() + 6 * HOUR));
      sent.length = 0;
      await remindInputRoundClosing();
      expect(sent).toEqual([]);
    });

    it("waits until the cutoff is under a day away, and stops once it has passed", async () => {
      const early = await withRoundAboutToClose(30);
      await remindInputRoundClosing();
      expect(sent).toEqual([]);

      await setCutoff(early.community.id, new Date(Date.now() - HOUR));
      await remindInputRoundClosing();
      expect(sent).toEqual([]);
    });

    it("follows each member's own choice", async () => {
      const s = await withRoundAboutToClose();
      await db
        .update(notificationPreference)
        .set({ enabled: false })
        .where(eq(notificationPreference.memberId, s.bob.id));
      await remindInputRoundClosing();
      expect(recipients()).toEqual([s.dave.id]);
    });
  });
});

describe("asking members to vouch for someone", () => {
  async function setUp() {
    const fx = await createFixtures();
    await db.update(community).set({ modulesEnabled: ["recruitment"], cyclesEnabled: true }).where(eq(community.id, fx.community.id));
    const carol = await newMember(fx.community.id, "Carol");
    const dave = await newMember(fx.community.id, "Dave");
    const form = await createForm(fx.alice, {
      title: "Application",
      fields: [
        { key: "name", label: "Name", responseType: "text", required: true, isNameField: true },
        { key: "email", label: "Email", responseType: "text", required: true, isEmailField: true },
      ],
    });
    await updateCommunity(fx.alice, { recruitmentApplicationFormId: form.id });
    await setLanes(fx.community.id, [
      { name: "Invited", kind: "invite", handlesKnowsPersonally: true, handlesGoodFitOnly: true, handlesNeither: true, applicationRequired: false, interviewRequired: true, supportShortcutCount: 2 },
      { name: "Open", kind: "public", supportShortcutCount: 2 },
    ] as Parameters<typeof setLanes>[1]);
    const invite = await createCommunityInvite(fx.alice, {});
    const outcome = await redeemCommunityInvite(invite.token, { email: "dana@example.com" });
    if (outcome.kind !== "waiting") throw new Error("expected waiting");
    const arrival = (await getArrivalByToken(outcome.token))!;
    return { ...fx, carol, dave, arrival };
  }

  it("reaches a member by push alone, by email alone, and reports the one it couldn't reach", async () => {
    const s = await setUp();
    await addDevice(s.bob); // a device, no email
    await db.insert(memberIdentity).values({ memberId: s.carol.id, provider: "magic_link", loginEmail: "carol@example.com" }); // an email, no device
    // Dave has neither.

    const result = await pokeForSupport(s.alice, s.arrival.id, [s.bob.id, s.carol.id, s.dave.id, s.alice.id]);

    expect(result.poked.sort()).toEqual([s.bob.id, s.carol.id].sort());
    expect(result.undeliverable).toEqual([s.dave.id]);
    expect(recipients()).toEqual([s.bob.id]);
  });

  it("says who asked, links to the page, and never says who the person is", async () => {
    const s = await setUp();
    await addDevice(s.bob);
    await pokeForSupport(s.alice, s.arrival.id, [s.bob.id]);
    expect(sent[0].payload).toMatchObject({ title: `${s.alice.name} asked you to vouch for someone`, url: `/support/${s.arrival.supportToken}` });
    const text = JSON.stringify(sent[0].payload);
    expect(text).not.toContain("Dana");
    expect(text).not.toContain("example.com");
  });

  it("still emails a member who has turned push off: the ask itself is always emailed, as it always was", async () => {
    const s = await setUp();
    await addDevice(s.bob);
    await db.insert(memberIdentity).values({ memberId: s.bob.id, provider: "magic_link", loginEmail: "bob@example.com" });
    await db.insert(notificationPreference).values({ memberId: s.bob.id, category: "support_request", channel: "push", enabled: false });
    const result = await pokeForSupport(s.alice, s.arrival.id, [s.bob.id]);
    expect(sent).toEqual([]);
    expect(result.poked).toEqual([s.bob.id]);
  });
});
