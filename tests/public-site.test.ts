import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { community, contentVersion, settingsChange, storedFile } from "@/db/schema";
import {
  DocumentProblemsError,
  DraftConflictError,
  getPublishedContent,
  listContentDocumentNeedsAction,
  listVersions,
  mayPublishDocument,
  publishDocument,
  saveDraft,
} from "@/lib/content-documents";
import { FIELDS, fieldDeclarationProblems } from "@/lib/content/fields";
import { changedParts, emptySite, LIMITS, siteFileIds, withoutFile, type ExtraPage } from "@/lib/public-site/document";
import {
  deleteSitePage,
  getSiteDocument,
  purgeSiteImage,
  referencedSiteFileIds,
  saveSitePage,
  saveSiteSection,
  SITE_DOCUMENT,
} from "@/lib/public-site";
import { PURPOSE_RULES } from "@/lib/storage/purposes";
import { setModuleOpen } from "@/lib/permissions";
import { describeChange } from "@/lib/settings/history";
import { createFixtures, holdAdminsTask, holdGrantTask, resetDatabase } from "./helpers";

// docs/plans/public-site-plan.md slice B: the site as the content document
// `site`, on the shared mechanism (tests/content-documents.test.ts covers
// that); these are the site's own rules.

let fx: Awaited<ReturnType<typeof createFixtures>>;

beforeEach(async () => {
  await resetDatabase();
  fx = await createFixtures();
  await db.update(community).set({ modulesEnabled: ["public_site"] }).where(eq(community.id, fx.community.id));
});

async function image(communityId = fx.community.id, by = fx.alice.id) {
  const [row] = await db
    .insert(storedFile)
    .values({
      communityId,
      purpose: "public_site",
      contentType: "image/jpeg",
      byteSize: 1,
      variants: [],
      sha256: "x",
      createdBy: by,
    })
    .returning();
  return row.id;
}

async function holder() {
  await holdAdminsTask(fx.alice, fx.branch.id);
  await holdGrantTask(fx.alice, fx.branch.id, "public_site");
  return fx.alice;
}

describe("the site's fields", () => {
  it("offer only public placeholders, like every field declaration", () => {
    for (const key of ["site.line", "site.section", "site.page"] as const) {
      expect(fieldDeclarationProblems(FIELDS[key])).toEqual([]);
    }
  });

  it("refuse a private placeholder, a heading on the home page, and an unsafe link", async () => {
    const cases: [string, Record<string, unknown>, RegExp][] = [
      ["about", { hidden: false, text: "Hello {name}", imageId: null }, /\{name\}/],
      ["about", { hidden: false, text: "## Who we are", imageId: null }, /[Hh]eading/],
      ["about", { hidden: false, text: "[x](javascript:alert(1))", imageId: null }, /javascript/],
      ["intro", { hidden: false, title: "Two\nlines", tagline: "", coverImageId: null }, /one line|line/],
    ];
    for (const [section, value, message] of cases) {
      const err = await saveDraft(fx.bob, SITE_DOCUMENT, { baseRevision: 0, changes: { [section]: value } }).catch((e) => e);
      expect(err).toBeInstanceOf(DocumentProblemsError);
      expect((err as Error).message).toMatch(message);
    }
  });

  it("check each list item, and say which one", async () => {
    const photos = { hidden: false, items: [{ fileId: await image(), alt: "", caption: "" }] };
    await expect(saveSiteSection(fx.bob, "photos", photos, 0)).rejects.toThrow(/Photo 1's description is empty/);

    const tooMany = { hidden: false, items: Array.from({ length: LIMITS.photos + 1 }, () => ({ fileId: photos.items[0].fileId, alt: "x", caption: "" })) };
    await expect(saveSiteSection(fx.bob, "photos", tooMany, 0)).rejects.toThrow(/at most 12 photos/);

    const faq = { hidden: false, items: [{ question: "Can I visit?", answer: "" }] };
    await expect(saveSiteSection(fx.bob, "faq", faq, 0)).rejects.toThrow(/Question 1's answer is empty/);

    const contact = { hidden: false, text: "", links: [{ label: "Us", url: "/apply" }, { label: "", url: "https://example.org" }] };
    const err = (await saveSiteSection(fx.bob, "contact", contact, 0).catch((e) => e)) as DocumentProblemsError;
    expect(err.problems.map((p) => p.message)).toEqual([
      "Link 1 needs a web address starting https://, or a mailto: address",
      "Link 2 has no name",
    ]);
  });

  it("refuse an image that isn't one of this community's site images", async () => {
    const other = await createFixtures();
    const theirs = await image(other.community.id, other.alice.id);
    await expect(
      saveSiteSection(fx.bob, "about", { hidden: false, text: "", imageId: theirs }, 0),
    ).rejects.toThrow(/isn't an image uploaded for this site/);
    const ours = await image();
    await saveSiteSection(fx.bob, "about", { hidden: false, text: "Hi", imageId: ours }, 0);
    expect((await getSiteDocument(fx.bob)).draft.about.imageId).toBe(ours);
  });

  it("keep a hidden section's content", async () => {
    await saveSiteSection(fx.bob, "about", { hidden: true, text: "Kept while hidden.", imageId: null }, 0);
    expect((await getSiteDocument(fx.alice)).draft.about).toEqual({ hidden: true, text: "Kept while hidden.", imageId: null });
  });
});

describe("drafting", () => {
  it("is for any member while the module is on, and nobody while it is off", async () => {
    await saveSiteSection(fx.bob, "intro", { hidden: false, title: "", tagline: "Fruit for all", coverImageId: null }, 0);
    await db.update(community).set({ modulesEnabled: [] }).where(eq(community.id, fx.community.id));
    await expect(saveSiteSection(fx.bob, "intro", emptySite().intro, 1)).rejects.toThrow(/can't change the public site/);
    expect((await getSiteDocument(fx.bob)).mayDraft).toBe(false);
  });

  it("merges two people's edits to different sections", async () => {
    await saveSiteSection(fx.alice, "about", { hidden: false, text: "About.", imageId: null }, 0);
    await saveSiteSection(fx.bob, "faq", { hidden: false, items: [{ question: "Q?", answer: "A." }] }, 0);
    const draft = (await getSiteDocument(fx.bob)).draft;
    expect(draft.about.text).toBe("About.");
    expect(draft.faq.items).toHaveLength(1);
  });
});

describe("extra pages", () => {
  const page = (over: Partial<ExtraPage> = {}) => ({ slug: "how-we-work", title: "How we work", text: "## Meetings\n\nMondays.", ...over });

  it("are added, changed and deleted one at a time", async () => {
    const { pageId } = await saveSitePage(fx.bob, { original: null, page: page() });
    let draft = (await getSiteDocument(fx.bob)).draft;
    expect(draft.pages).toEqual([{ id: pageId, ...page() }]);

    await saveSitePage(fx.bob, { original: draft.pages[0], page: page({ title: "How we work together" }) });
    draft = (await getSiteDocument(fx.bob)).draft;
    expect(draft.pages[0].title).toBe("How we work together");

    await deleteSitePage(fx.bob, draft.pages[0]);
    expect((await getSiteDocument(fx.bob)).draft.pages).toEqual([]);
  });

  it("let two people edit different pages at once, but not the same one", async () => {
    await saveSitePage(fx.alice, { original: null, page: page({ slug: "one", title: "One" }) });
    await saveSitePage(fx.alice, { original: null, page: page({ slug: "two", title: "Two" }) });
    const opened = (await getSiteDocument(fx.bob)).draft.pages;

    await saveSitePage(fx.alice, { original: opened[0], page: page({ slug: "one", title: "One, by Alice" }) });
    // Bob opened both pages before Alice saved; his edit to the other page goes through.
    await saveSitePage(fx.bob, { original: opened[1], page: page({ slug: "two", title: "Two, by Bob" }) });
    expect((await getSiteDocument(fx.bob)).draft.pages.map((p) => p.title)).toEqual(["One, by Alice", "Two, by Bob"]);

    // His edit to the page Alice changed is refused, with hers to compare.
    const err = await saveSitePage(fx.bob, { original: opened[0], page: page({ slug: "one", title: "One, by Bob" }) }).catch((e) => e);
    expect(err).toBeInstanceOf(DraftConflictError);
    expect((err as DraftConflictError).conflicts[0].theirs).toMatchObject({ title: "One, by Alice" });
  });

  it("refuse a bad or repeated address, and an eleventh page", async () => {
    await expect(saveSitePage(fx.bob, { original: null, page: page({ slug: "How We Work" }) })).rejects.toThrow(/lowercase letters/);
    await saveSitePage(fx.bob, { original: null, page: page() });
    await expect(saveSitePage(fx.bob, { original: null, page: page() })).rejects.toThrow(/Two pages have the address/);
    for (let i = 1; i < LIMITS.pages; i++) await saveSitePage(fx.bob, { original: null, page: page({ slug: `p${i}` }) });
    await expect(saveSitePage(fx.bob, { original: null, page: page({ slug: "p99" }) })).rejects.toThrow(/at most 10 extra pages/);
  });

  it("may use headings, which the home sections may not", async () => {
    await saveSitePage(fx.bob, { original: null, page: page({ text: "## Who\n\n### When\n\nText." }) });
    expect((await getSiteDocument(fx.bob)).problems).toEqual([]);
  });
});

describe("publishing the site", () => {
  it("is for holders of the public_site permission, or everyone once it is open", async () => {
    await holder();
    expect(await mayPublishDocument(fx.alice, SITE_DOCUMENT)).toBe(true);
    expect(await mayPublishDocument(fx.bob, SITE_DOCUMENT)).toBe(false);
    await setModuleOpen(fx.alice, "public_site", true);
    expect(await mayPublishDocument(fx.bob, SITE_DOCUMENT)).toBe(true);
  });

  it("puts a waiting item on the holder's dashboard, linking to the editor", async () => {
    await holder();
    await saveSiteSection(fx.bob, "about", { hidden: false, text: "Hi.", imageId: null }, 0);
    expect((await listContentDocumentNeedsAction(fx.alice)).personal).toEqual([
      { key: "site", label: "The public site", href: "/settings?tab=voice" },
    ]);
  });

  it("publishes what the draft says, and nothing becomes public by itself", async () => {
    const alice = await holder();
    await saveSiteSection(fx.bob, "about", { hidden: false, text: "Hi.", imageId: null }, 0);
    expect(await getPublishedContent(fx.community.id, SITE_DOCUMENT)).toBeNull();
    await publishDocument(alice, SITE_DOCUMENT, { revision: 1, note: "First" });
    expect((await getPublishedContent(fx.community.id, SITE_DOCUMENT))!.about).toMatchObject({ text: "Hi." });
  });

  it("names only the sections that changed, whatever order the database keeps keys in", async () => {
    await saveSiteSection(fx.bob, "about", { hidden: false, text: "Hi.", imageId: null }, 0);
    // Read back through Postgres: jsonb reorders the keys, which a plain
    // string comparison would take for a change to every section.
    const draft = (await getSiteDocument(fx.bob)).draft;
    expect(changedParts(draft, null)).toEqual(["About"]);
    expect(changedParts(draft, draft)).toEqual([]);
  });
});

describe("images", () => {
  it("are in use while the draft or any version names them", async () => {
    const alice = await holder();
    const cover = await image();
    const photo = await image();
    const unused = await image();
    await saveSiteSection(fx.bob, "intro", { hidden: false, title: "", tagline: "", coverImageId: cover }, 0);
    await saveSiteSection(fx.bob, "photos", { hidden: false, items: [{ fileId: photo, alt: "A tree", caption: "" }] }, 1);
    await publishDocument(alice, SITE_DOCUMENT, { revision: 2 });
    // Taken out of the draft, the photo is still in version 1.
    await saveSiteSection(fx.bob, "photos", { hidden: false, items: [] }, 2);

    const used = await PURPOSE_RULES.public_site.referencedFileIds(fx.community.id);
    expect(used).toEqual(new Set([cover, photo]));
    expect(used.has(unused)).toBe(false);
    expect(await referencedSiteFileIds((await createFixtures()).community.id)).toEqual(new Set());
  });

  it("can be removed for consent from the draft and every version, by a holder", async () => {
    const alice = await holder();
    const photo = await image();
    const kept = await image();
    const items = [
      { fileId: photo, alt: "Dana at the market", caption: "" },
      { fileId: kept, alt: "Apples", caption: "" },
    ];
    await saveSiteSection(fx.bob, "photos", { hidden: false, items }, 0);
    await saveSiteSection(fx.bob, "about", { hidden: false, text: "", imageId: photo }, 1);
    await publishDocument(alice, SITE_DOCUMENT, { revision: 2 });

    await expect(purgeSiteImage(fx.bob, photo)).rejects.toThrow(/Only somebody who can publish/);
    expect(await purgeSiteImage(alice, photo)).toEqual({ draftChanged: true, versionsChanged: 1 });

    const draft = (await getSiteDocument(fx.bob)).draft;
    expect(draft.photos.items.map((p) => p.fileId)).toEqual([kept]);
    expect(draft.about.imageId).toBeNull();
    const [v1] = await db.select().from(contentVersion);
    expect(siteFileIds(v1.content)).toEqual([kept]);
    expect(await db.select().from(storedFile).where(eq(storedFile.id, photo))).toEqual([]);
    expect((await listVersions(fx.bob, SITE_DOCUMENT))[0].number).toBe(1);

    const [row] = await db.select().from(settingsChange).where(eq(settingsChange.action, "redacted"));
    expect(describeChange(row)).toBe("a photo removed from the draft and every version, and deleted");
  });

  it("removes a file wherever it appears, and leaves the rest alone", () => {
    const site = emptySite();
    site.intro.coverImageId = "a";
    site.about.imageId = "b";
    site.photos.items = [{ fileId: "a", alt: "x", caption: "" }, { fileId: "c", alt: "y", caption: "" }];
    const out = withoutFile(site, "a") as typeof site;
    expect(out.intro.coverImageId).toBeNull();
    expect(out.about.imageId).toBe("b");
    expect(out.photos.items.map((p) => p.fileId)).toEqual(["c"]);
    expect(site.intro.coverImageId).toBe("a");
  });
});
