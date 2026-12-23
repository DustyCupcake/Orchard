import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { community, storedFile } from "@/db/schema";
import {
  getPublishedContent,
  listContentDocumentNeedsAction,
  publishDocument,
  validateFields,
} from "@/lib/content-documents";
import { renderMemberInviteMessage } from "@/lib/member-invites";
import { emailSender } from "@/lib/mailer";
import { PURPOSE_RULES } from "@/lib/storage/purposes";
import {
  getCommunityTerms,
  getLiveVoice,
  getVoiceDocument,
  referencedVoiceFileIds,
  saveVoiceSettings,
  VOICE_DOCUMENT,
} from "@/lib/voice";
import { emptyVoice, logoSrc } from "@/lib/voice/document";
import { contrastRatio, readableTextOn, resolveTheme } from "@/lib/voice/theme";
import { createFixtures, holdAdminsTask, holdGrantTask, resetDatabase } from "./helpers";

// docs/plans/community-voice-plan.md step F3: the look and voice as the
// content document `voice`. The shared mechanism is tested in
// tests/content-documents.test.ts; these are the voice's own rules and what
// reads it.

let fx: Awaited<ReturnType<typeof createFixtures>>;

beforeEach(async () => {
  await resetDatabase();
  fx = await createFixtures();
  // Alice is an admin, so the founding "everyone may" no longer applies to Bob.
  await holdAdminsTask(fx.alice, fx.branch.id);
});

async function logo(purpose: "voice" | "public_site" = "voice", communityId = fx.community.id) {
  const [row] = await db
    .insert(storedFile)
    .values({ communityId, purpose, contentType: "image/png", byteSize: 1, variants: [], sha256: "x", createdBy: fx.alice.id })
    .returning();
  return row.id;
}

const problemsFor = (changes: Record<string, unknown>) => validateFields(VOICE_DOCUMENT, changes).map((p) => p.message);

describe("the voice's fields", () => {
  it("accepts the empty voice", () => {
    expect(validateFields(VOICE_DOCUMENT, emptyVoice() as unknown as Record<string, unknown>)).toEqual([]);
  });

  it("refuses what would break an email or a page", () => {
    expect(problemsFor({ colours: { primary: "blue", secondary: null } })).toEqual(["The main colour must be a colour like #3a6cd9"]);
    expect(problemsFor({ senderName: 'Peach "Please"' })).toEqual(['The sender name can\'t contain < > or "']);
    expect(problemsFor({ senderName: "Peach\nPlease" })).toEqual(["The sender name must be one line"]);
    expect(problemsFor({ contactAddress: "not an address" })).toEqual(["The contact address isn't an email address"]);
    expect(problemsFor({ replyTo: "a@b.org" })).toEqual([]);
    expect(problemsFor({ logos: { light: "javascript:alert(1)", dark: null } })).toEqual([
      "The light logo must be uploaded, or a web address",
    ]);
    expect(problemsFor({ font: "comic" })).toEqual(["Choose one of the fonts"]);
    expect(problemsFor({ words: { ...emptyVoice().words, interview: " " } })[0]).toMatch(/is empty/);
    expect(problemsFor({ words: { ...emptyVoice().words, interview: "{chat}" } })[0]).toMatch(/can't contain/);
    expect(problemsFor({ interviewInfoLink: "/info/before-your-interview" })).toEqual([]);
    expect(problemsFor({ interviewInfoLink: "https://example.org/x" })).toEqual([]);
    expect(problemsFor({ interviewInfoLink: "javascript:alert(1)" })[0]).toMatch(/web address, or a path/);
    expect(problemsFor({ interviewInfoLink: "//evil.example" })[0]).toMatch(/web address, or a path/);
  });
});

describe("who changes it", () => {
  it("is admins and holders of the voice permission, and nobody else, even to draft", async () => {
    expect((await getVoiceDocument(fx.alice)).mayDraft).toBe(true);
    expect((await getVoiceDocument(fx.bob)).mayDraft).toBe(false);
    await expect(saveVoiceSettings(fx.bob, { senderName: "Bob's club" }, 0)).rejects.toMatchObject({ status: 403 });

    await holdGrantTask(fx.bob, fx.branch.id, "voice");
    const view = await getVoiceDocument(fx.bob);
    expect(view.mayDraft && view.mayPublish).toBe(true);
  });

  it("lets only those people upload a logo", async () => {
    const [row] = await db.select().from(community).where(eq(community.id, fx.community.id));
    expect(await PURPOSE_RULES.voice.canUpload(fx.alice, row)).toBe(true);
    expect(await PURPOSE_RULES.voice.canUpload(fx.bob, row)).toBe(false);
    expect(PURPOSE_RULES.voice.requiresConsent).toBe(false);
  });
});

describe("before the first publish", () => {
  it("starts from the colours and logos set under General, with nothing waiting", async () => {
    await db
      .update(community)
      .set({ accentPrimary: "#112233", accentSecondary: null, logoUrl: "https://example.org/logo.png" })
      .where(eq(community.id, fx.community.id));
    const view = await getVoiceDocument(fx.alice);
    expect(view.draft.colours).toEqual({ primary: "#112233", secondary: null });
    expect(view.draft.logos).toEqual({ light: "https://example.org/logo.png", dark: null });
    expect(view.changesWaiting).toBe(false);
    expect((await getLiveVoice(fx.community.id)).colours.primary).toBe("#112233");
  });

  it("keeps those settings when something else is saved and published", async () => {
    await db.update(community).set({ accentPrimary: "#112233" }).where(eq(community.id, fx.community.id));
    await saveVoiceSettings(fx.alice, { senderName: "Peach Please" }, 0);
    const view = await getVoiceDocument(fx.alice);
    expect(view.changesWaiting).toBe(true);
    expect((await listContentDocumentNeedsAction(fx.alice)).personal.map((i) => i.key)).toEqual(["voice"]);
    await publishDocument(fx.alice, VOICE_DOCUMENT, { revision: view.revision });
    const [row] = await db.select().from(community).where(eq(community.id, fx.community.id));
    expect(row.accentPrimary).toBe("#112233");
  });
});

describe("publishing", () => {
  it("puts the look on the community row the app reads, and makes the logo public", async () => {
    const id = await logo();
    await saveVoiceSettings(fx.alice, { colours: { primary: "#ffcc00", secondary: "#004400" }, logos: { light: id, dark: null } }, 0);
    // Saved, not published: nothing the app shows has changed.
    let [row] = await db.select().from(community).where(eq(community.id, fx.community.id));
    expect(row.accentPrimary).toBeNull();

    await publishDocument(fx.alice, VOICE_DOCUMENT, { revision: (await getVoiceDocument(fx.alice)).revision });
    [row] = await db.select().from(community).where(eq(community.id, fx.community.id));
    expect(row).toMatchObject({ accentPrimary: "#ffcc00", accentSecondary: "#004400", logoUrl: `/api/files/${id}/full`, logoUrlDark: null });
    const [file] = await db.select().from(storedFile).where(eq(storedFile.id, id));
    expect(file.visibility).toBe("public");
    // And reading it back gives the upload's id, not its address.
    expect((await getLiveVoice(fx.community.id)).logos.light).toBe(id);
  });

  it("refuses a logo that isn't this community's own logo upload", async () => {
    await expect(saveVoiceSettings(fx.alice, { logos: { light: await logo("public_site"), dark: null } }, 0)).rejects.toThrow(
      /isn't an image uploaded here/,
    );
  });

  it("keeps every logo the draft or a version names", async () => {
    const first = await logo();
    const second = await logo();
    await saveVoiceSettings(fx.alice, { logos: { light: first, dark: null } }, 0);
    await publishDocument(fx.alice, VOICE_DOCUMENT, { revision: 1 });
    await saveVoiceSettings(fx.alice, { logos: { light: second, dark: null } }, 1);
    expect(await referencedVoiceFileIds(fx.community.id)).toEqual(new Set([first, second]));
  });
});

describe("the community as the sender", () => {
  it("sends every email under the community's name at the operator's address", async () => {
    const before = process.env.SMTP_FROM;
    process.env.SMTP_FROM = "Orchard <no-reply@example.org>";
    try {
      expect(await emailSender()).toEqual({ name: "Test Community", email: "no-reply@example.org" });
      await saveVoiceSettings(fx.alice, { senderName: "Peach Please" }, 0);
      // A draft is not in effect.
      expect((await emailSender()).name).toBe("Test Community");
      await publishDocument(fx.alice, VOICE_DOCUMENT, { revision: 1 });
      expect(await emailSender()).toEqual({ name: "Peach Please", email: "no-reply@example.org" });
    } finally {
      process.env.SMTP_FROM = before;
    }
  });

  it("uses the community's own words once they are published", async () => {
    expect((await getCommunityTerms(fx.community.id)).interview).toBe("interview");
    await saveVoiceSettings(fx.alice, { words: { ...emptyVoice().words, interview: "intro call" } }, 0);
    await publishDocument(fx.alice, VOICE_DOCUMENT, { revision: 1 });
    const terms = await getCommunityTerms(fx.community.id);
    expect(terms.interview).toBe("intro call");
    const rendered = renderMemberInviteMessage(
      { subject: "Hi", body: "Book your {term.interview}: {link}" },
      { name: "Dana", writer: "Sam", community: "Test Community", link: "https://example.org/x", terms },
    );
    expect(rendered.text).toBe("Book your intro call: https://example.org/x");
    expect(await getPublishedContent(fx.community.id, VOICE_DOCUMENT)).toMatchObject({ words: { interview: "intro call" } });
  });
});

describe("the theme", () => {
  it("chooses a button's text colour so any accent stays readable", () => {
    for (const accent of ["#3a6cd9", "#ffcc00", "#000000", "#ffffff", "#808080", "#8a3fa8", "#00ff00"]) {
      expect(contrastRatio(accent, readableTextOn(accent))).toBeGreaterThanOrEqual(3.9);
    }
    expect(readableTextOn("#ffcc00")).toBe("#1a1a1a");
    expect(readableTextOn("#3a6cd9")).toBe("#ffffff");
  });

  it("falls back to the standard colours, font and shape", () => {
    expect(resolveTheme(emptyVoice())).toMatchObject({ primary: "#3a6cd9", secondary: "#8a3fa8", buttonRadius: "6px" });
  });

  it("serves an upload from its own address and an older logo from where it was", () => {
    expect(logoSrc("0b8c3c55-0d4e-4f55-9a7b-6c1d2e3f4a5b")).toBe("/api/files/0b8c3c55-0d4e-4f55-9a7b-6c1d2e3f4a5b/full");
    expect(logoSrc("https://example.org/l.png")).toBe("https://example.org/l.png");
    expect(logoSrc(null)).toBeNull();
  });
});
