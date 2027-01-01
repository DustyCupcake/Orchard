import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { community, consentPurpose, inquiry, member, taskAssignment } from "@/db/schema";
import {
  describePublishers,
  DocumentProblemsError,
  listContentDocumentNeedsAction,
  publishDocument,
  saveDraft,
  validateFields,
} from "@/lib/content-documents";
import { parseContent } from "@/lib/content/parse";
import { getField } from "@/lib/content/fields";
import { ForbiddenError } from "@/lib/errors";
import { MODULE_DEFINITIONS } from "@/lib/modules";
import { getPrivacyDocument, getPublicNotice, listPrivacyNeedsAction, missingFromDraft, noticeChangesSincePublished, NOTICE_SECTIONS, PRIVACY_DOCUMENT, suggestedNoticeFor } from "@/lib/privacy";
import { blanksIn, type PrivacyNotice } from "@/lib/privacy/document";
import { NO_FACTS, suggestedNotice, type PrivacyFacts } from "@/lib/privacy/template";
import { createFixtures, holdAdminsTask, insertMember, resetDatabase } from "./helpers";

// docs/plans/data-privacy-plan.md §4: the community's privacy notice.

const EVERYTHING: PrivacyFacts = {
  contactAddress: "hello@example.org",
  modules: MODULE_DEFINITIONS.map((m) => m.key),
  sensitiveQuestions: true,
  consentPurposes: [{ label: "Photos_of {you}", notice: "For the [site](javascript:x)\n# and [fill in: nothing]" }],
  emailProvider: "Brevo",
  signInHost: "login.example.org",
  signInAccounts: true,
  open: { support: true, conflicts: true, recruitment: true },
  push: true,
  agents: true,
  feedback: true,
};

const filled = (notice: PrivacyNotice) =>
  Object.fromEntries(Object.entries(notice).map(([k, v]) => [k, v.replace(/(?<!\\)\[fill in:[^\]]*\]/g, "Willow House")]));

describe("the suggested text", () => {
  it.each([["nothing set up", NO_FACTS], ["everything on", EVERYTHING]])("is valid with %s, and always leaves something to fill in", (_name, facts) => {
    const notice = suggestedNotice(facts);
    expect(validateFields(PRIVACY_DOCUMENT, notice)).toEqual([]);
    expect(PRIVACY_DOCUMENT.publishProblems!(notice).length).toBeGreaterThan(0);
    expect(PRIVACY_DOCUMENT.publishProblems!(filled(notice))).toEqual([]);
  });

  it("describes only what the install does", () => {
    const bare = Object.values(suggestedNotice(NO_FACTS)).join("\n");
    const full = Object.values(suggestedNotice(EVERYTHING)).join("\n");
    for (const words of ["### Applying to join", "### Food", "### Money", "### Photos", "Brevo", "login.example.org", "turn on notifications", "AI assistant", "report a problem"]) {
      expect(bare).not.toContain(words);
      expect(full).toContain(words);
    }
  });

  it("keeps an admin's own words as words, never as formatting or a blank", () => {
    const { what } = suggestedNotice(EVERYTHING);
    const { blocks, problems } = parseContent(what, getField("privacy.section"));
    expect(problems).toEqual([]);
    expect(JSON.stringify(blocks)).toContain("Photos_of {you}");
    expect(JSON.stringify(blocks)).toContain("[site](javascript:x) # and [fill in: nothing]");
    expect(blanksIn(what)).toEqual([]);
  });

  it("copes with an address that can't be a link, and with very long consent texts", () => {
    const facts = { ...EVERYTHING, contactAddress: "o'brien@example.org", consentPurposes: Array.from({ length: 10 }, (_, i) => ({ label: `P${i}`, notice: "word ".repeat(2000) })) };
    const notice = suggestedNotice(facts);
    expect(validateFields(PRIVACY_DOCUMENT, notice)).toEqual([]);
    expect(notice.who).toContain("write to o'brien@example.org.");
  });

  it("says who really can read things when a permission is open to everyone", () => {
    const closed = suggestedNotice({ ...EVERYTHING, open: { support: false, conflicts: false, recruitment: false } }).what;
    const open = suggestedNotice(EVERYTHING).what;
    expect(closed).toContain("A member who gives support can look at the app as you see it");
    expect(closed).toContain("It goes to the members who look after conflicts");
    expect(open).toContain("Any member can look at the app as you see it");
    expect(open).toContain("Any member can read it, except those kept out of it");
  });

  it("finds a blank however it is typed, even left open", () => {
    expect(blanksIn("a\n[ Fill in: x] and [fill in").map((b) => b.line)).toEqual([2, 2]);
  });
});

describe("the notice", () => {
  let fx: Awaited<ReturnType<typeof createFixtures>>;

  beforeEach(async () => {
    vi.stubEnv("BREVO_API_KEY", "");
    vi.stubEnv("SMTP_HOST", "");
    await resetDatabase();
    fx = await createFixtures();
    await holdAdminsTask(fx.alice, fx.branch.id);
  });
  afterEach(() => vi.unstubAllEnvs());

  async function publishFilled() {
    const draft = filled(await suggestedNoticeFor(fx.community.id));
    const { revision } = await saveDraft(fx.bob, PRIVACY_DOCUMENT, { baseRevision: (await getPrivacyDocument(fx.bob)).revision, changes: draft });
    return publishDocument(fx.alice, PRIVACY_DOCUMENT, { revision });
  }

  it("is drafted by any member and published only by an admin", async () => {
    const { revision } = await saveDraft(fx.bob, PRIVACY_DOCUMENT, { baseRevision: 0, changes: filled(await suggestedNoticeFor(fx.community.id)) });
    await expect(publishDocument(fx.bob, PRIVACY_DOCUMENT, { revision })).rejects.toBeInstanceOf(ForbiddenError);
    expect(await describePublishers(fx.community.id, PRIVACY_DOCUMENT)).toEqual({ open: false, tasks: [] });
    expect((await publishDocument(fx.alice, PRIVACY_DOCUMENT, { revision })).number).toBe(1);
  });

  it("can be saved with blanks but not published, and says which are left", async () => {
    const { revision } = await saveDraft(fx.alice, PRIVACY_DOCUMENT, { baseRevision: 0, changes: { who: "We are [fill in: a name]" } });
    const problems = (await getPrivacyDocument(fx.alice)).problems;
    expect(problems.find((p) => p.field === "who")!.message).toBe("Still to fill in: a name");
    await expect(publishDocument(fx.alice, PRIVACY_DOCUMENT, { revision })).rejects.toBeInstanceOf(DocumentProblemsError);
  });

  it("shows the public Orchard's text until one is published, never the draft", async () => {
    await saveDraft(fx.bob, PRIVACY_DOCUMENT, { baseRevision: 0, changes: { who: "Send Bob your passwords" } });
    const before = await getPublicNotice(fx.community.id);
    expect(before.published).toBeNull();
    expect(before.notice).toEqual(await suggestedNoticeFor(fx.community.id));
    await publishFilled();
    await saveDraft(fx.bob, PRIVACY_DOCUMENT, { baseRevision: 2, changes: { who: "Send Bob your passwords" } });
    const after = await getPublicNotice(fx.community.id);
    expect(after.published!.number).toBe(1);
    expect(after.notice.who).toContain("Willow House");
    expect(Object.keys(after.notice).sort()).toEqual(NOTICE_SECTIONS.map((s) => s.key).sort());
  });

  it("is written from the install's settings", async () => {
    await db.update(community).set({ modulesEnabled: ["kitchen"], agentAccess: "read" }).where(eq(community.id, fx.community.id));
    await db.insert(consentPurpose).values({ communityId: fx.community.id, key: "photos", label: "Photos", noticeText: "Pictures of you on our site" });
    vi.stubEnv("SMTP_HOST", "smtp-relay.brevo.com");
    const notice = await suggestedNoticeFor(fx.community.id);
    expect(notice.what).toContain("### Food");
    expect(notice.what).toContain("**Photos**: Pictures of you on our site");
    expect(notice.what).not.toContain("### Applying to join");
    expect(notice.sharing).toContain("Brevo delivers our emails");
    expect(notice.sharing).toContain("AI assistant");
  });

  it("keeps the mail server's address and the consent texts off the public page until someone publishes", async () => {
    vi.stubEnv("SMTP_HOST", "postfix.internal.lan");
    await db.insert(consentPurpose).values({ communityId: fx.community.id, key: "photos", label: "Photos", noticeText: "Members only so far" });
    const shown = JSON.stringify((await getPublicNotice(fx.community.id)).notice);
    expect(shown).not.toContain("internal.lan");
    expect(shown).not.toContain("Members only so far");
    expect(shown).toContain("[fill in: the company that delivers our emails]");
    expect(JSON.stringify(await suggestedNoticeFor(fx.community.id))).toContain("Members only so far");
  });

  it("asks the admins for one as soon as somebody else's data is here", async () => {
    expect((await listPrivacyNeedsAction(fx.alice)).map((i) => i.tag)).toEqual(["none published"]);
    expect(await listPrivacyNeedsAction(fx.bob)).toEqual([]);
    await publishFilled();
    expect(await listPrivacyNeedsAction(fx.alice)).toEqual([]);
  });

  it("leaves a founder alone until somebody writes in", async () => {
    await db.delete(taskAssignment).where(eq(taskAssignment.memberId, fx.bob.id));
    await db.delete(member).where(eq(member.id, fx.bob.id));
    expect(await listPrivacyNeedsAction(fx.alice)).toEqual([]);
    await db.insert(inquiry).values({ communityId: fx.community.id, message: "Hello", contactInfo: "x@example.org" });
    expect(await listPrivacyNeedsAction(fx.alice)).toHaveLength(1);
  });

  it("tells the admins when the setup changed under it, until one confirms or changes it", async () => {
    await publishFilled();
    expect(await noticeChangesSincePublished(fx.community.id)).toEqual([]);
    await db.update(community).set({ modulesEnabled: ["budget"] }).where(eq(community.id, fx.community.id));

    expect((await noticeChangesSincePublished(fx.community.id)).map((c) => c.field)).toEqual(["what"]);
    expect((await listPrivacyNeedsAction(fx.alice)).map((i) => i.tag)).toEqual(["check it"]);
    expect((await listContentDocumentNeedsAction(fx.alice)).personal).toEqual([]);

    // Still right as it is: published again, unchanged.
    const { revision } = await getPrivacyDocument(fx.alice);
    expect((await publishDocument(fx.alice, PRIVACY_DOCUMENT, { revision })).number).toBe(2);
    expect(await listPrivacyNeedsAction(fx.alice)).toEqual([]);
    await expect(publishDocument(fx.alice, PRIVACY_DOCUMENT, { revision })).rejects.toThrow(/Nothing has changed/);
  });

  it("says what a first draft leaves out of Orchard's text now", async () => {
    const early = filled(await suggestedNoticeFor(fx.community.id));
    await saveDraft(fx.bob, PRIVACY_DOCUMENT, { baseRevision: 0, changes: early });
    const missing = async () => missingFromDraft((await getPrivacyDocument(fx.alice)).draft, await suggestedNoticeFor(fx.community.id));
    expect(await missing()).toEqual([]);
    await db.update(community).set({ modulesEnabled: ["kitchen"] }).where(eq(community.id, fx.community.id));
    expect((await missing()).map((m) => [m.label, m.lines[0]])).toEqual([["What we keep, and why", "### Food"]]);
  });

  it("doesn't change for a new member joining", async () => {
    await publishFilled();
    await insertMember(fx.community.id, "Carol");
    expect(await listPrivacyNeedsAction(fx.alice)).toEqual([]);
  });
});
