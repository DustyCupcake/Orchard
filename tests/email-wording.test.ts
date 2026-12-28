import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { contentVersion, memberIdentity } from "@/db/schema";
import {
  defaultChangesSincePublished,
  DocumentProblemsError,
  DraftConflictError,
  getDocument,
  listContentDocumentNeedsAction,
  mayPublishDocument,
  publishDocument,
  resetToDefault,
  saveDraft,
  validateFields,
} from "@/lib/content-documents";
import { defaultEmailWording, EMAIL_KINDS, type EmailKindId } from "@/lib/email/kinds";
import { pushOfKind } from "@/lib/email/push";
import { renderSample } from "@/lib/email/sample";
import { DEFAULT_EMAIL_LOOK } from "@/lib/email/html";
import { defaultTerms } from "@/lib/content/placeholders";
import { sendAdmissionAcceptedEmail, sendEventOpenedEmail, sendMagicLinkEmail } from "@/lib/mailer";
import { EMAIL_GROUPS, emailDocument, getOwnEmailWording, listEmailWordings, sendTestEmailWording } from "@/lib/voice/emails";
import { createFixtures, holdAdminsTask, holdGrantTask, resetDatabase } from "./helpers";

// docs/plans/community-voice-plan.md §4.2, step E3: a community's own wording
// of the emails the platform sends.

let fx: Awaited<ReturnType<typeof createFixtures>>;
type Sent = { to: { email: string }[]; subject: string; textContent: string; htmlContent: string };
let sent: Sent[];

const EVENT = emailDocument("event_opened")!;
const own = {
  subject: "Come to {event}!",
  body: "**{event}** is on.\n\n[button: Tell us]({event_link})",
  pushTitle: "{event}: you in?",
  pushBody: "Tell {community}",
};

beforeEach(async () => {
  await resetDatabase();
  fx = await createFixtures();
  await holdAdminsTask(fx.alice, fx.branch.id);
  sent = [];
  vi.stubEnv("BREVO_API_KEY", "test-key");
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body));
    return new Response("{}", { status: 201 });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function publish(content: Record<string, unknown> = own, spec = EVENT) {
  await holdGrantTask(fx.alice, fx.branch.id, "email_wording");
  const { revision } = await saveDraft(fx.bob, spec, { baseRevision: 0, changes: content });
  return publishDocument(fx.alice, spec, { revision });
}
const sendEvent = () =>
  sendEventOpenedEmail("dana@example.org", { communityName: fx.community.name, eventName: "Camp", dates: null, url: "https://x.test/e/1" });

describe("which emails", () => {
  it("are every rewritable kind, each in one group of the list, and never a credential", () => {
    const rewritable = EMAIL_KINDS.filter((k) => k.rewritable).map((k) => k.id).sort();
    expect(EMAIL_GROUPS.flatMap((g) => g.kinds).slice().sort()).toEqual(rewritable);
    for (const id of rewritable) {
      const spec = emailDocument(id)!;
      expect(validateFields(spec, spec.defaultContent()), id).toEqual([]);
      expect(spec.permission).toBe("email_wording");
    }
    for (const id of ["login_link", "email_verification", "member_message", "member_invite", "admission_declined", "nope"]) {
      expect(emailDocument(id), id).toBeNull();
    }
  });

  it("can each be previewed, with every section, before anyone writes anything", () => {
    const env = { communityName: "Peach Please", sender: "Peach Please", signature: "", contactLine: "", terms: defaultTerms(), look: DEFAULT_EMAIL_LOOK, baseUrl: "https://x.test" };
    for (const k of EMAIL_KINDS.filter((k) => k.rewritable)) {
      const s = renderSample(k.id as EmailKindId, defaultEmailWording(k.id as EmailKindId), env, (k.sections ?? []).map((x) => x.name));
      expect(s.text, k.id).not.toMatch(/undefined|example\.org\/|\{/);
      expect(Boolean(s.push), k.id).toBe(k.push !== "none");
    }
  });
});

describe("what a rewrite may not do", () => {
  const problems = (id: string, changes: Record<string, unknown>) => validateFields(emailDocument(id)!, changes).map((p) => p.message);

  it("lose the person's link, or be empty", async () => {
    expect(problems("admission_accepted", { body: "You're in!" })[0]).toMatch(/needs \{page_link\} in it/);
    expect(problems("event_opened", { subject: "  " })).toEqual(["Subject can't be empty"]);
    await expect(saveDraft(fx.bob, EVENT, { baseRevision: 0, changes: { body: "No link" } })).rejects.toBeInstanceOf(DocumentProblemsError);
  });

  it("lose an optional part, or what that part is there to say", () => {
    const { body } = defaultEmailWording("task_nomination");
    expect(problems("task_nomination", { body: body.replace(/\{#section note\}[\s\S]*\{\/section\}/, "") })[0]).toMatch(/needs the section "note"/);
    expect(problems("task_nomination", { body: body.replace('"{note}"', "They wrote something") })).toEqual(['The section "note" needs {note} in it']);
  });

  it("put a link, or a value that isn't always there, in a subject or a notification", () => {
    expect(problems("event_opened", { subject: "{event_link}" })[0]).toMatch(/can't be used in the subject/);
    expect(problems("task_nomination", { pushBody: "{accept_link}" })[0]).toMatch(/can't be used in the notification’s text/);
    expect(problems("task_nomination", { pushBody: "{note}" })[0]).toMatch(/can't be used/);
  });
});

describe("what goes out", () => {
  it("is the standard until the community's own is published, in the email and the notification", async () => {
    await holdGrantTask(fx.alice, fx.branch.id, "email_wording");
    await saveDraft(fx.bob, EVENT, { baseRevision: 0, changes: own });
    await sendEvent();
    expect(sent[0].subject).toBe(`Camp is open in ${fx.community.name}`);
    await publishDocument(fx.alice, EVENT, { revision: 1 });
    await sendEvent();
    expect(sent[1].subject).toBe("Come to Camp!");
    expect(sent[1].textContent).toContain("*Camp* is on.\n\nTell us: https://x.test/e/1");
    expect(sent[1].htmlContent).toContain("Camp</strong> is on.");
    // The platform's frame is still around it.
    expect(sent[1].textContent).toContain("You get these because:");
    expect(await pushOfKind(fx.community.id, "event_opened", { event: "Camp", event_dates: "" })).toEqual({
      title: "Camp: you in?",
      body: `Tell ${fx.community.name}`,
    });
  });

  it("keeps a push that repeats its email in step with the rewrite", async () => {
    const spec = emailDocument("objection_grants_paused")!;
    await publish({ subject: "A pause on {task}", body: "[button: See it]({task_link})\n\nWe are looking **into** it." }, spec);
    expect(await pushOfKind(fx.community.id, "objection_grants_paused", { task: "Kitchen", task_link: "/tasks/1" })).toEqual({
      title: "A pause on Kitchen",
      body: "We are looking into it.",
    });
  });

  it("still sends optional parts only when they apply", async () => {
    const spec = emailDocument("admission_accepted")!;
    const body = defaultEmailWording("admission_accepted").body.replace("You've been accepted into {community}.", "Hooray!");
    await publish({ body }, spec);
    await sendAdmissionAcceptedEmail("dana@example.org", { name: "Dana", communityName: "PP", statusUrl: "https://x.test/a", loginUrl: "https://x.test/login" });
    expect(sent[0].textContent).toContain("Hooray!");
    expect(sent[0].textContent).toContain("request a login link");
    expect(sent[0].textContent).not.toContain("sign-in service");
    expect(sent[0].textContent).not.toContain("accompany you");
  });

  it("falls back to the standard when the published wording no longer works, and tells the administrators", async () => {
    const version = await publish();
    // As if a later release had made {event_link} required and this predated it.
    await db.update(contentVersion).set({ content: { ...own, body: "No link here" } }).where(eq(contentVersion.id, version.id));
    expect(await getOwnEmailWording(fx.community.id, "event_opened")).toBeNull();
    await sendEvent();
    expect(sent[0].subject).toBe(`Camp is open in ${fx.community.name}`);
    expect((await pushOfKind(fx.community.id, "event_opened", { event: "Camp", event_dates: "" })).title).toBe("Camp is open");
    const [item] = (await listContentDocumentNeedsAction(fx.alice)).personal;
    expect(item).toMatchObject({ key: "email.event_opened", tag: "wording needs fixing", href: "/voice/emails/event_opened" });
    expect((await listContentDocumentNeedsAction(fx.bob)).personal).toEqual([]);
    expect((await listEmailWordings(fx.bob)).get("event_opened")).toMatchObject({ own: true, broken: true });
  });

  it("never touches the login link", async () => {
    await publish();
    await sendMagicLinkEmail("dana@example.org", "https://x.test/l");
    expect(sent[0].subject).toBe(`Your login link for ${fx.community.name}`);
  });
});

describe("drafting and publishing", () => {
  it("is anyone's to draft and a Wording holder's to publish, not an admin's as such", async () => {
    expect((await getDocument(fx.bob, EVENT)).mayDraft).toBe(true);
    expect(await mayPublishDocument(fx.alice, EVENT)).toBe(false);
    await holdGrantTask(fx.alice, fx.branch.id, "email_wording");
    expect(await mayPublishDocument(fx.alice, EVENT)).toBe(true);
    await saveDraft(fx.bob, EVENT, { baseRevision: 0, changes: own });
    await expect(publishDocument(fx.bob, EVENT, { revision: 1 })).rejects.toThrow(/can't publish/);
    expect((await listContentDocumentNeedsAction(fx.alice)).personal.map((i) => i.key)).toEqual(["email.event_opened"]);
    expect((await listEmailWordings(fx.bob)).get("event_opened")).toMatchObject({ own: false, waiting: true });
  });

  it("merges a subject and a body changed by two people, and refuses the same one twice", async () => {
    await saveDraft(fx.bob, EVENT, { baseRevision: 0, changes: { subject: own.subject } });
    await saveDraft(fx.alice, EVENT, { baseRevision: 0, changes: { body: own.body } });
    expect((await getDocument(fx.bob, EVENT)).draft).toMatchObject({ subject: own.subject, body: own.body });
    await expect(saveDraft(fx.alice, EVENT, { baseRevision: 0, changes: { subject: "Mine" } })).rejects.toBeInstanceOf(DraftConflictError);
  });
});

describe("when the standard wording changes in a later release", () => {
  const olderStandard = { ...defaultEmailWording("event_opened"), subject: "The old subject" };

  it("shows a community with its own both, until it answers", async () => {
    const version = await publish();
    expect(await defaultChangesSincePublished(fx.community.id, EVENT)).toEqual([]);
    await db.update(contentVersion).set({ defaultContent: olderStandard }).where(eq(contentVersion.id, version.id));
    expect(await defaultChangesSincePublished(fx.community.id, EVENT)).toEqual([
      { field: "subject", label: "Subject", was: "The old subject", is: defaultEmailWording("event_opened").subject },
    ]);
    expect((await listEmailWordings(fx.bob)).get("event_opened")).toMatchObject({ own: true, standardChanged: true });
    // Keeping its own is a publish of the same words, allowed only for this.
    await publishDocument(fx.alice, EVENT, { revision: 1 });
    expect(await defaultChangesSincePublished(fx.community.id, EVENT)).toEqual([]);
    await expect(publishDocument(fx.alice, EVENT, { revision: 1 })).rejects.toThrow(/Nothing has changed/);
  });

  it("reaches a community that had gone back to the standard, with nothing waiting", async () => {
    await publish();
    const reset = await resetToDefault(fx.alice, EVENT);
    expect(await getOwnEmailWording(fx.community.id, "event_opened")).toEqual(defaultEmailWording("event_opened"));
    // As if the standard had been `olderStandard` when they went back to it.
    await db.update(contentVersion).set({ content: olderStandard, defaultContent: olderStandard }).where(eq(contentVersion.id, reset.id));
    const { contentDocument } = await import("@/db/schema");
    await db.update(contentDocument).set({ draft: olderStandard }).where(eq(contentDocument.key, "email.event_opened"));
    await sendEvent();
    expect(sent[0].subject).toBe(`Camp is open in ${fx.community.name}`);
    expect(await getDocument(fx.bob, EVENT)).toMatchObject({ changesWaiting: false, draft: defaultEmailWording("event_opened") });
    expect((await listEmailWordings(fx.bob)).get("event_opened")).toMatchObject({ own: false, standardChanged: false, waiting: false });
    await expect(resetToDefault(fx.alice, EVENT)).rejects.toThrow(/already goes out as the default/);
  });
});

describe("a test send", () => {
  beforeEach(async () => {
    await db.insert(memberIdentity).values({ memberId: fx.bob.id, provider: "magic_link", loginEmail: "bob@example.org" });
  });

  it("goes only to the person writing, with what is typed, sample details and no private link", async () => {
    const body = `${defaultEmailWording("task_nomination").body}\n\nThanks!`;
    const { to, outcome } = await sendTestEmailWording(fx.bob, "task_nomination", { ...defaultEmailWording("task_nomination"), body }, ["note"]);
    expect([to, outcome]).toEqual(["bob@example.org", "sent"]);
    expect(sent.map((s) => s.to[0].email)).toEqual(["bob@example.org"]);
    expect(sent[0].textContent).toContain("Thanks!");
    expect(sent[0].textContent).toContain("You’d be great at this");
    expect(sent[0].textContent).toMatch(/Accept: \S+\/dashboard/);
  });

  it("is refused for a wording that couldn't be saved, and for a credential", async () => {
    await expect(sendTestEmailWording(fx.bob, "event_opened", { ...own, body: "No link" }, [])).rejects.toBeInstanceOf(DocumentProblemsError);
    await expect(sendTestEmailWording(fx.bob, "login_link", {}, [])).rejects.toThrow(/can't be changed/);
    expect(sent).toEqual([]);
  });
});
