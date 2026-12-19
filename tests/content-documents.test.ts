import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { contentDocument, contentVersion, settingsChange } from "@/db/schema";
import {
  defineDocument,
  DocumentProblemsError,
  DraftConflictError,
  getDocument,
  getPublishedContent,
  listContentDocumentNeedsAction,
  listVersions,
  mayPublishDocument,
  publishDocument,
  resetToDefault,
  restoreVersion,
  saveDraft,
  textField,
  type DocumentSpec,
} from "@/lib/content-documents";
import { sameContent } from "@/lib/content-documents/spec";
import { setModuleOpen } from "@/lib/permissions";
import { describeChange } from "@/lib/settings/history";
import { createFixtures, holdAdminsTask, holdGrantTask, insertMember, resetDatabase } from "./helpers";

// docs/plans/community-voice-plan.md §3.10: the mechanism the public site, an
// email's wording and the voice share. None of those exists yet, so these
// tests define documents of their own, shaped like them: a site-like one that
// is never reset, and an email-like one with a default that goes out.

const SECTION = { key: "test_site.section", label: "the section", profile: "site_section", placeholders: [] } as const;
const SUBJECT = { key: "test_email.subject", label: "the subject", profile: "line", placeholders: [{ key: "community" }] } as const;
const BODY = {
  key: "test_email.body",
  label: "the message",
  profile: "email",
  placeholders: [{ key: "name" }, { key: "community" }, { key: "link" }],
  required: [{ key: "link", why: "or nobody gets their link" }],
} as const;

// The kitchen permission stands in for public_site / email_wording / voice,
// which arrive with the steps that use them: any openable permission will do.
const SITE: DocumentSpec = defineDocument({
  key: "test_site",
  label: "The test site",
  permission: "kitchen",
  fields: {
    intro: textField(SECTION, { label: "Introduction" }),
    about: textField(SECTION, { label: "About" }),
    hidden: {
      label: "Hidden sections",
      validate: (v) => (Array.isArray(v) && v.every((x) => typeof x === "string") ? [] : [{ line: 0, message: "A list of section names" }]),
    },
  },
  defaultContent: () => ({ intro: "", about: "", hidden: [] }),
  resettable: false,
  href: "/settings?tab=voice&part=site",
});

const EMAIL: DocumentSpec = defineDocument({
  key: "email.test_kind",
  label: "The test email",
  permission: "kitchen",
  adminsMayPublish: true,
  fields: { subject: textField(SUBJECT), body: textField(BODY) },
  defaultContent: () => ({ subject: "Welcome to {community}", body: "Hello {name},\n\n[button: Come in]({link})" }),
  resettable: true,
  href: "/settings?tab=voice&part=emails",
});

const LOCKED: DocumentSpec = defineDocument({
  key: "test_locked",
  label: "The locked document",
  permission: "kitchen",
  fields: { text: textField(SECTION) },
  defaultContent: () => ({ text: "" }),
  resettable: false,
  href: "/",
  mayDraft: async () => false,
});

let fx: Awaited<ReturnType<typeof createFixtures>>;

beforeEach(async () => {
  await resetDatabase();
  fx = await createFixtures();
});

async function publisher() {
  // Alice holds the permission and the Admins task, which ends the bootstrap
  // where every member is an administrator; Bob is an ordinary member.
  await holdAdminsTask(fx.alice, fx.branch.id);
  await holdGrantTask(fx.alice, fx.branch.id, "kitchen");
  return fx.alice;
}

async function historyFor(documentKey: string) {
  const [doc] = await db
    .select({ id: contentDocument.id })
    .from(contentDocument)
    .where(and(eq(contentDocument.communityId, fx.community.id), eq(contentDocument.key, documentKey)));
  return db.select().from(settingsChange).where(eq(settingsChange.entityId, doc.id)).orderBy(settingsChange.changedAt);
}

describe("defining a document", () => {
  it("refuses a bad key, a second definition, and defaults that don't match the fields", () => {
    const base = { label: "x", permission: "kitchen" as const, resettable: false, href: "/" };
    expect(() => defineDocument({ ...base, key: "Site", fields: { a: textField(SECTION) }, defaultContent: () => ({ a: "" }) })).toThrow(/not a key/);
    expect(() => defineDocument({ ...EMAIL })).toThrow(/defined twice/);
    expect(() => defineDocument({ ...base, key: "t_a", fields: { a: textField(SECTION) }, defaultContent: () => ({}) })).toThrow(/no default/);
    expect(() =>
      defineDocument({ ...base, key: "t_b", fields: { a: textField(SECTION) }, defaultContent: () => ({ a: "", b: "" }) }),
    ).toThrow(/unknown field/);
    expect(() => defineDocument({ ...base, key: "t_c", fields: {}, defaultContent: () => ({}) })).toThrow(/no fields/);
    expect(() =>
      defineDocument({ ...base, key: "t_d", fields: { a: textField(SUBJECT) }, defaultContent: () => ({ a: "Hi {name}" }) }),
    ).toThrow(/default that fails: a: \{name\} can.t be used in the subject/);
  });

  it("compares contents regardless of key order", () => {
    expect(sameContent({ a: 1, b: [1, { c: 2, d: 3 }] }, { b: [1, { d: 3, c: 2 }], a: 1 })).toBe(true);
    expect(sameContent({ a: 1 }, { a: 1, b: undefined })).toBe(true);
    expect(sameContent({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
  });
});

describe("drafting", () => {
  it("is the default, unchanged and unsaved, until somebody saves", async () => {
    const view = await getDocument(fx.bob, EMAIL);
    expect(view.draft).toEqual(EMAIL.defaultContent());
    expect(view.revision).toBe(0);
    expect(view.changesWaiting).toBe(false);
    expect(view.live).toBeNull();
    expect(view.updatedBy).toBeNull();
    expect(await db.select().from(contentDocument)).toHaveLength(0);
  });

  it("changes the draft only: nothing is published by a save", async () => {
    const r = await saveDraft(fx.bob, SITE, { baseRevision: 0, changes: { about: "We grow *apples*." } });
    expect(r).toEqual({ revision: 1, changed: ["about"] });
    const view = await getDocument(fx.alice, SITE);
    expect(view.draft.about).toBe("We grow *apples*.");
    expect(view.updatedBy).toBe("Bob");
    expect(view.changesWaiting).toBe(true);
    expect(view.live).toBeNull();
    expect(await getPublishedContent(fx.community.id, SITE)).toBeNull();
    expect(await db.select().from(contentVersion)).toHaveLength(0);
    // Drafting is not in the settings history; publishing is.
    expect(await db.select().from(settingsChange).where(eq(settingsChange.entity, "content_document"))).toHaveLength(0);
  });

  it("refuses a field that doesn't validate, or doesn't exist, and saves nothing", async () => {
    for (const changes of [
      { about: "Read [this](javascript:alert(1))" },
      { about: "Hello {nobody}" },
      { subject: "Two\nlines" },
      { hidden: "intro" },
      { colour: "red" },
    ]) {
      const spec = "subject" in changes ? EMAIL : SITE;
      const err = await saveDraft(fx.bob, spec, { baseRevision: 0, changes }).catch((e) => e);
      expect(err).toBeInstanceOf(DocumentProblemsError);
      expect((err as DocumentProblemsError).problems.length).toBeGreaterThan(0);
    }
    const missingLink = await saveDraft(fx.bob, EMAIL, { baseRevision: 0, changes: { body: "Hello {name}" } }).catch((e) => e);
    expect(missingLink).toBeInstanceOf(DocumentProblemsError);
    expect((missingLink as DocumentProblemsError).message).toMatch(/needs \{link\}/);
    expect(await db.select().from(contentDocument)).toHaveLength(0);
  });

  it("merges by field: two people editing different fields don't clash", async () => {
    await saveDraft(fx.alice, SITE, { baseRevision: 0, changes: { intro: "Hello." } });
    // Bob opened the editor before Alice saved, and changes another field.
    const r = await saveDraft(fx.bob, SITE, { baseRevision: 0, changes: { about: "About us." } });
    expect(r.revision).toBe(2);
    const view = await getDocument(fx.alice, SITE);
    expect(view.draft).toMatchObject({ intro: "Hello.", about: "About us." });
    expect(view.fieldRevisions).toEqual({ intro: 1, about: 2 });
  });

  it("refuses a field somebody changed meanwhile, with their version, and saves nothing", async () => {
    await saveDraft(fx.alice, SITE, { baseRevision: 0, changes: { intro: "Alice's intro." } });
    const err = await saveDraft(fx.bob, SITE, {
      baseRevision: 0,
      changes: { intro: "Bob's intro.", about: "Bob's about." },
    }).catch((e) => e);
    expect(err).toBeInstanceOf(DraftConflictError);
    expect((err as DraftConflictError).conflicts).toEqual([{ field: "intro", label: "Introduction", theirs: "Alice's intro." }]);
    expect((err as DraftConflictError).message).toMatch(/^Alice changed Introduction while you were editing/);
    const view = await getDocument(fx.bob, SITE);
    expect(view.draft).toMatchObject({ intro: "Alice's intro.", about: "" });
    expect(view.revision).toBe(1);

    // Having seen theirs, Bob saves from the new revision and it goes through.
    await saveDraft(fx.bob, SITE, { baseRevision: 1, changes: { intro: "Both of ours." } });
    expect((await getDocument(fx.bob, SITE)).draft.intro).toBe("Both of ours.");
  });

  it("is no conflict when both wrote the same thing, and no change when nothing differs", async () => {
    await saveDraft(fx.alice, SITE, { baseRevision: 0, changes: { intro: "Same." } });
    expect(await saveDraft(fx.bob, SITE, { baseRevision: 0, changes: { intro: "Same." } })).toEqual({ revision: 1, changed: [] });
  });

  it("refuses a revision from the future", async () => {
    await expect(saveDraft(fx.bob, SITE, { baseRevision: 3, changes: { intro: "x" } })).rejects.toThrow(/isn't a draft revision/);
  });

  it("makes one document when two people save first at the same moment", async () => {
    await Promise.all([
      saveDraft(fx.alice, SITE, { baseRevision: 0, changes: { intro: "A" } }),
      saveDraft(fx.bob, SITE, { baseRevision: 0, changes: { about: "B" } }),
    ]);
    const rows = await db.select().from(contentDocument);
    expect(rows).toHaveLength(1);
    expect(rows[0].draft).toMatchObject({ intro: "A", about: "B" });
    expect(rows[0].draftRevision).toBe(2);
  });

  it("follows the spec's rule for who may draft", async () => {
    await expect(saveDraft(fx.bob, LOCKED, { baseRevision: 0, changes: { text: "x" } })).rejects.toThrow(/can't change the locked document/);
    expect((await getDocument(fx.bob, LOCKED)).mayDraft).toBe(false);
  });

  it("reads a stored draft through the spec: unknown fields dropped, new fields from the default", async () => {
    await db.insert(contentDocument).values({
      communityId: fx.community.id,
      key: SITE.key,
      draft: { intro: "Kept.", retired: "Gone." },
      draftRevision: 4,
    });
    const view = await getDocument(fx.bob, SITE);
    expect(view.draft).toEqual({ intro: "Kept.", about: "", hidden: [] });
  });
});

describe("publishing", () => {
  it("is only for whoever holds the permission", async () => {
    await publisher();
    await saveDraft(fx.bob, SITE, { baseRevision: 0, changes: { about: "Hi." } });
    expect(await mayPublishDocument(fx.bob, SITE)).toBe(false);
    await expect(publishDocument(fx.bob, SITE, { revision: 1 })).rejects.toThrow(/can't publish the test site/);
    expect(await getPublishedContent(fx.community.id, SITE)).toBeNull();
  });

  it("makes the draft what goes out, as a numbered version with a name and a note, in the history", async () => {
    const alice = await publisher();
    await saveDraft(fx.bob, SITE, { baseRevision: 0, changes: { about: "Hi." } });
    const v1 = await publishDocument(alice, SITE, { revision: 1, note: "  First go  " });
    expect(v1).toMatchObject({ number: 1, kind: "published", publishedBy: "Alice", note: "First go" });

    expect(await getPublishedContent(fx.community.id, SITE)).toEqual({ intro: "", about: "Hi.", hidden: [] });
    const view = await getDocument(fx.bob, SITE);
    expect(view.changesWaiting).toBe(false);
    expect(view.live).toMatchObject({ number: 1, publishedBy: "Alice" });

    await saveDraft(fx.bob, SITE, { baseRevision: 1, changes: { about: "Hello." } });
    expect((await getDocument(fx.bob, SITE)).changesWaiting).toBe(true);
    // A draft change doesn't touch what goes out.
    expect((await getPublishedContent(fx.community.id, SITE))!.about).toBe("Hi.");
    await publishDocument(alice, SITE, { revision: 2 });
    expect((await getPublishedContent(fx.community.id, SITE))!.about).toBe("Hello.");

    const versions = await listVersions(fx.bob, SITE);
    expect(versions.map((v) => [v.number, v.isLive, v.note])).toEqual([
      [2, true, null],
      [1, false, "First go"],
    ]);

    const history = await historyFor(SITE.key);
    expect(history.map((h) => [h.action, h.entityLabel, describeChange(h)])).toEqual([
      ["published", "The test site", "version 1 published"],
      ["published", "The test site", "with the note “First go”"],
      ["published", "The test site", "version 2 published"],
    ]);
  });

  it("refuses a publish of a draft that changed since the publisher looked", async () => {
    const alice = await publisher();
    await saveDraft(fx.alice, SITE, { baseRevision: 0, changes: { intro: "Mine." } });
    await saveDraft(fx.bob, SITE, { baseRevision: 1, changes: { about: "Bob's, unseen." } });
    await expect(publishDocument(alice, SITE, { revision: 1 })).rejects.toThrow(/Bob changed the draft since you looked/);
    expect(await getPublishedContent(fx.community.id, SITE)).toBeNull();
  });

  it("refuses to publish what is already published", async () => {
    const alice = await publisher();
    await saveDraft(fx.alice, SITE, { baseRevision: 0, changes: { intro: "x" } });
    await publishDocument(alice, SITE, { revision: 1 });
    await expect(publishDocument(alice, SITE, { revision: 1 })).rejects.toThrow(/Nothing has changed since version 1/);
  });

  it("checks the whole draft again, so a draft that no longer passes isn't published", async () => {
    const alice = await publisher();
    // As if a placeholder had been retired since this was saved.
    await db.insert(contentDocument).values({
      communityId: fx.community.id,
      key: EMAIL.key,
      draft: { subject: "Hi {sender}", body: "{link}" },
      draftRevision: 1,
    });
    const err = await publishDocument(alice, EMAIL, { revision: 1 }).catch((e) => e);
    expect(err).toBeInstanceOf(DocumentProblemsError);
    expect((await getDocument(alice, EMAIL)).problems.map((p) => p.field)).toEqual(["subject"]);
  });

  it("lets a document's default be published as it is, the first time", async () => {
    const alice = await publisher();
    const v = await publishDocument(alice, SITE, { revision: 0 });
    expect(v.number).toBe(1);
    expect(await getPublishedContent(fx.community.id, SITE)).toEqual(SITE.defaultContent());
  });

  it("refuses an overlong note", async () => {
    const alice = await publisher();
    await saveDraft(fx.alice, SITE, { baseRevision: 0, changes: { intro: "x" } });
    await expect(publishDocument(alice, SITE, { revision: 1, note: "n".repeat(501) })).rejects.toThrow(/under 500/);
  });

  it("is anyone's when the permission is open to everyone", async () => {
    await holdAdminsTask(fx.alice, fx.branch.id);
    await setModuleOpen(fx.alice, "kitchen", true);
    await saveDraft(fx.bob, SITE, { baseRevision: 0, changes: { intro: "x" } });
    await publishDocument(fx.bob, SITE, { revision: 1 });
    expect((await getPublishedContent(fx.community.id, SITE))!.intro).toBe("x");
  });

  it("is an administrator's too when the spec says so, and only then", async () => {
    await holdAdminsTask(fx.alice, fx.branch.id);
    // Alice is an administrator but doesn't hold the permission.
    expect(await mayPublishDocument(fx.alice, EMAIL)).toBe(true);
    expect(await mayPublishDocument(fx.alice, SITE)).toBe(false);
    expect(await mayPublishDocument(fx.bob, EMAIL)).toBe(false);
  });

  it("is never what another community publishes", async () => {
    const alice = await publisher();
    await saveDraft(fx.alice, SITE, { baseRevision: 0, changes: { intro: "Ours." } });
    await publishDocument(alice, SITE, { revision: 1 });
    const other = await createFixtures();
    expect(await getPublishedContent(other.community.id, SITE)).toBeNull();
    expect((await getDocument(other.alice, SITE)).draft.intro).toBe("");
  });
});

describe("restoring and resetting", () => {
  it("restores a version into the draft only; it goes out when published", async () => {
    const alice = await publisher();
    await saveDraft(fx.alice, SITE, { baseRevision: 0, changes: { intro: "One." } });
    const v1 = await publishDocument(alice, SITE, { revision: 1 });
    await saveDraft(fx.alice, SITE, { baseRevision: 1, changes: { intro: "Two.", about: "Added." } });
    await publishDocument(alice, SITE, { revision: 2 });

    const { revision } = await restoreVersion(alice, SITE, v1.id);
    expect(revision).toBe(3);
    const view = await getDocument(fx.bob, SITE);
    expect(view.draft).toMatchObject({ intro: "One.", about: "" });
    expect(view.changesWaiting).toBe(true);
    expect((await getPublishedContent(fx.community.id, SITE))!.intro).toBe("Two.");

    await publishDocument(alice, SITE, { revision: 3 });
    expect((await getPublishedContent(fx.community.id, SITE))!.intro).toBe("One.");
    expect((await historyFor(SITE.key)).map(describeChange)).toContain("version 1 copied into the draft, to be published");
  });

  it("turns an editor still open on a restored field into a conflict", async () => {
    const alice = await publisher();
    await saveDraft(fx.alice, SITE, { baseRevision: 0, changes: { intro: "One." } });
    const v1 = await publishDocument(alice, SITE, { revision: 1 });
    await saveDraft(fx.alice, SITE, { baseRevision: 1, changes: { intro: "Two." } });
    // Bob opens the editor at revision 2, then Alice restores version 1.
    await restoreVersion(alice, SITE, v1.id);
    await expect(saveDraft(fx.bob, SITE, { baseRevision: 2, changes: { intro: "Bob's." } })).rejects.toBeInstanceOf(DraftConflictError);
    // A field the restore didn't change is still his to edit.
    await saveDraft(fx.bob, SITE, { baseRevision: 2, changes: { about: "Bob's." } });
  });

  it("refuses to restore another document's version, or for a non-holder", async () => {
    const alice = await publisher();
    await saveDraft(fx.alice, EMAIL, { baseRevision: 0, changes: { subject: "Hi from {community}" } });
    const emailVersion = await publishDocument(alice, EMAIL, { revision: 1 });
    await expect(restoreVersion(alice, SITE, emailVersion.id)).rejects.toThrow(/no such version/);
    await expect(restoreVersion(fx.bob, EMAIL, emailVersion.id)).rejects.toThrow(/can't publish/);
  });

  it("resets an email to its default: published as a version, and made the draft", async () => {
    const alice = await publisher();
    await saveDraft(fx.alice, EMAIL, { baseRevision: 0, changes: { subject: "Our own subject" } });
    await publishDocument(alice, EMAIL, { revision: 1 });
    await saveDraft(fx.bob, EMAIL, { baseRevision: 1, changes: { body: "Unpublished {link}" } });

    const v = await resetToDefault(alice, EMAIL, { note: "Back to Orchard's wording" });
    expect(v).toMatchObject({ number: 2, kind: "reset" });
    expect(await getPublishedContent(fx.community.id, EMAIL)).toEqual(EMAIL.defaultContent());
    const view = await getDocument(fx.bob, EMAIL);
    expect(view.draft).toEqual(EMAIL.defaultContent());
    expect(view.changesWaiting).toBe(false);
    expect((await historyFor(EMAIL.key)).map((h) => describeChange(h))).toContain("reset to the default, as version 2");
    await expect(resetToDefault(alice, EMAIL)).rejects.toThrow(/already goes out as the default/);
  });

  it("has no reset for a document whose default isn't meant to go out", async () => {
    const alice = await publisher();
    await expect(resetToDefault(alice, SITE)).rejects.toThrow(/no default to go back to/);
  });

  it("has nothing to reset when nothing was ever published", async () => {
    const alice = await publisher();
    await expect(resetToDefault(alice, EMAIL)).rejects.toThrow(/already goes out as the default/);
  });
});

describe("changes waiting", () => {
  it("is an item for whoever may publish, while the draft differs from what goes out", async () => {
    const alice = await publisher();
    expect(await listContentDocumentNeedsAction(alice)).toEqual({ personal: [], shared: [] });

    await saveDraft(fx.bob, SITE, { baseRevision: 0, changes: { about: "Hi." } });
    expect(await listContentDocumentNeedsAction(alice)).toEqual({
      personal: [{ key: "test_site", label: "The test site", href: "/settings?tab=voice&part=site" }],
      shared: [],
    });
    // Bob may draft but not publish: it isn't his to act on.
    expect(await listContentDocumentNeedsAction(fx.bob)).toEqual({ personal: [], shared: [] });

    await publishDocument(alice, SITE, { revision: 1 });
    expect((await listContentDocumentNeedsAction(alice)).personal).toEqual([]);
  });

  it("isn't waiting when an email's draft is back to the default it goes out as", async () => {
    const alice = await publisher();
    await saveDraft(fx.bob, EMAIL, { baseRevision: 0, changes: { subject: "Changed" } });
    expect((await listContentDocumentNeedsAction(alice)).personal.map((i) => i.key)).toEqual(["email.test_kind"]);
    await saveDraft(fx.bob, EMAIL, { baseRevision: 1, changes: { subject: "Welcome to {community}" } });
    expect((await listContentDocumentNeedsAction(alice)).personal).toEqual([]);
  });

  it("is shared, not anyone's own, when the permission is only open to everyone", async () => {
    await holdAdminsTask(fx.alice, fx.branch.id);
    await setModuleOpen(fx.alice, "kitchen", true);
    const carol = await insertMember(fx.community.id, "Carol");
    await holdGrantTask(carol, fx.branch.id, "kitchen");
    await saveDraft(fx.bob, SITE, { baseRevision: 0, changes: { about: "Hi." } });

    expect((await listContentDocumentNeedsAction(fx.bob)).shared.map((i) => i.key)).toEqual(["test_site"]);
    expect((await listContentDocumentNeedsAction(carol)).personal.map((i) => i.key)).toEqual(["test_site"]);
  });

  it("ignores a stored document whose key the code no longer knows", async () => {
    const alice = await publisher();
    await db.insert(contentDocument).values({ communityId: fx.community.id, key: "retired_thing", draft: { x: 1 } });
    expect(await listContentDocumentNeedsAction(alice)).toEqual({ personal: [], shared: [] });
  });
});
