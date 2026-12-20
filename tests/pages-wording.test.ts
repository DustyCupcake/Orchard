import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { settingsChange } from "@/db/schema";
import { eq } from "drizzle-orm";
import {
  DocumentProblemsError,
  getDocument,
  mayPublishDocument,
  publishDocument,
  resetToDefault,
  saveDraft,
  validateFields,
} from "@/lib/content-documents";
import { PERMISSION_MODULE_KEYS, PERMISSION_MODULE_LABELS, setModuleOpen } from "@/lib/permissions";
import { defaultWording, getPagesWording, PAGES_DOCUMENT, WORDING_PAGES } from "@/lib/voice/pages";
import { createFixtures, holdAdminsTask, holdGrantTask, resetDatabase } from "./helpers";

// docs/plans/community-voice-plan.md §3.12, step O2: the community's own words
// on the pages people see before they join.

let fx: Awaited<ReturnType<typeof createFixtures>>;

beforeEach(async () => {
  await resetDatabase();
  fx = await createFixtures();
  await holdAdminsTask(fx.alice, fx.branch.id);
});

describe("the joining pages' wording", () => {
  it("has a valid default for every piece the editor lists", () => {
    const pieces = WORDING_PAGES.flatMap((p) => p.pieces.map((x) => x.key)).sort();
    expect(pieces).toEqual(Object.keys(defaultWording()).sort());
    expect(validateFields(PAGES_DOCUMENT, defaultWording() as unknown as Record<string, unknown>)).toEqual([]);
  });

  it("is published under the Wording permission", () => {
    expect(PERMISSION_MODULE_KEYS).toContain("email_wording");
    expect(PERMISSION_MODULE_LABELS.email_wording).toBe("Wording");
    expect(PAGES_DOCUMENT.permission).toBe("email_wording");
  });

  it("offers only the community's name, never a person's", async () => {
    await expect(saveDraft(fx.bob, PAGES_DOCUMENT, { baseRevision: 0, changes: { applyIntro: "Hi {name}" } })).rejects.toBeInstanceOf(
      DocumentProblemsError,
    );
  });

  it("is drafted by any member and published by a Wording holder, not an admin as such", async () => {
    await saveDraft(fx.bob, PAGES_DOCUMENT, { baseRevision: 0, changes: { applyIntro: "We are **{community}**." } });
    expect(await mayPublishDocument(fx.bob, PAGES_DOCUMENT)).toBe(false);
    expect(await mayPublishDocument(fx.alice, PAGES_DOCUMENT)).toBe(false);
    await holdGrantTask(fx.alice, fx.branch.id, "email_wording");
    expect(await mayPublishDocument(fx.alice, PAGES_DOCUMENT)).toBe(true);
    await setModuleOpen(fx.alice, "email_wording", true);
    expect(await mayPublishDocument(fx.bob, PAGES_DOCUMENT)).toBe(true);
  });

  it("shows the standard wording until something is published, then the community's", async () => {
    await holdGrantTask(fx.alice, fx.branch.id, "email_wording");
    expect((await getPagesWording(fx.community.id)).inquiryIntro).toBe(defaultWording().inquiryIntro);
    await saveDraft(fx.bob, PAGES_DOCUMENT, { baseRevision: 0, changes: { inquiryIntro: "Say hello." } });
    expect((await getPagesWording(fx.community.id)).inquiryIntro).toBe(defaultWording().inquiryIntro);
    await publishDocument(fx.alice, PAGES_DOCUMENT, { revision: 1 });
    // getPagesWording is cached per request; a fresh call outside React reads again.
    expect((await getPagesWording(fx.community.id)).inquiryIntro).toBe("Say hello.");
  });

  it("falls back to the standard closed and thanks text when those are left empty", async () => {
    await holdGrantTask(fx.alice, fx.branch.id, "email_wording");
    await saveDraft(fx.bob, PAGES_DOCUMENT, { baseRevision: 0, changes: { applyClosed: "", applyIntro: "", inviteIntro: "" } });
    await publishDocument(fx.alice, PAGES_DOCUMENT, { revision: 1 });
    const w = await getPagesWording(fx.community.id);
    expect(w.applyClosed).toBe(defaultWording().applyClosed);
    expect(w.applyIntro).toBe("");
    expect(w.inviteIntro).toBe("");
  });

  it("can go back to the standard wording, recorded in the history", async () => {
    await holdGrantTask(fx.alice, fx.branch.id, "email_wording");
    await saveDraft(fx.bob, PAGES_DOCUMENT, { baseRevision: 0, changes: { pairIntro: "Welcome, both." } });
    await publishDocument(fx.alice, PAGES_DOCUMENT, { revision: 1 });
    await resetToDefault(fx.alice, PAGES_DOCUMENT);
    expect((await getPagesWording(fx.community.id)).pairIntro).toBe("");
    expect((await getDocument(fx.alice, PAGES_DOCUMENT)).live?.number).toBe(2);
    const rows = await db.select().from(settingsChange).where(eq(settingsChange.entity, "content_document"));
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(["published", "reset"]));
  });
});
