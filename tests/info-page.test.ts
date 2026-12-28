import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { community } from "@/db/schema";
import { publishDocument } from "@/lib/content-documents";
import { sendInterviewInviteEmail } from "@/lib/mailer";
import { deleteSitePage, getSiteDocument, saveSitePage, SITE_DOCUMENT } from "@/lib/public-site";
import { describeInfoLink, getInterviewInfo, listInfoPageChoices } from "@/lib/public-site/info-page";
import { setSiteLive } from "@/lib/public-site/live";
import { setSitePrefix } from "@/lib/public-site/prefix";
import { getVoiceDocument, saveVoiceSettings, VOICE_DOCUMENT } from "@/lib/voice";
import { chosenPageId, pageChoice } from "@/lib/voice/document";
import { createFixtures, holdAdminsTask, holdGrantTask, resetDatabase } from "./helpers";

// docs/plans/community-voice-plan.md §6, step I1: the page for people about
// to be interviewed is one of the site's extra pages, or a pasted address.

let fx: Awaited<ReturnType<typeof createFixtures>>;
const info = () => getInterviewInfo(fx.community.id);

beforeEach(async () => {
  await resetDatabase();
  fx = await createFixtures();
  await db.update(community).set({ modulesEnabled: ["public_site"] }).where(eq(community.id, fx.community.id));
  await holdAdminsTask(fx.alice, fx.branch.id);
  await holdGrantTask(fx.alice, fx.branch.id, "public_site");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const addPage = async (title = "Before you talk with {community}", slug = "before") =>
  (await saveSitePage(fx.alice, { original: null, page: { slug, title, text: "Bring tea." } })).pageId;
const publishSite = async () =>
  publishDocument(fx.alice, SITE_DOCUMENT, { revision: (await getSiteDocument(fx.alice)).revision });
const page = async (id: string) => (await getSiteDocument(fx.alice)).draft.pages.find((p) => p.id === id)!;

async function choose(link: string, note = "") {
  const { revision } = await getVoiceDocument(fx.alice);
  await saveVoiceSettings(fx.alice, { interviewInfoLink: link, interviewInfoNote: note }, revision);
  await publishDocument(fx.alice, VOICE_DOCUMENT, { revision: (await getVoiceDocument(fx.alice)).revision });
}

describe("a chosen page", () => {
  it("is linked to only once it can be opened, and says why until then", async () => {
    const id = await addPage();
    await choose(pageChoice(id));
    const problem = async () => (await describeInfoLink(fx.alice, pageChoice(id))).problem;

    expect(await info()).toBeNull();
    expect(await problem()).toBe("the public site isn't live");

    await publishSite();
    expect(await info()).toBeNull();
    await setSiteLive(fx.alice, true);
    const title = `Before you talk with ${fx.community.name}`;
    expect(await info()).toEqual({ href: "/info/before", title, note: "Before your interview, this may help:" });
    expect(await describeInfoLink(fx.alice, pageChoice(id))).toEqual({ text: `“${title}”`, problem: null });

    const second = await addPage("Another", "another");
    expect((await listInfoPageChoices(fx.alice)).map((c) => c.problem)).toEqual([null, "the page hasn't been published yet"]);
    expect((await listInfoPageChoices(fx.alice))[1].value).toBe(pageChoice(second));

    await setSiteLive(fx.alice, false);
    expect(await info()).toBeNull();
  });

  it("keeps working when the page or the prefix gets a new address", async () => {
    const id = await addPage();
    await publishSite();
    await setSiteLive(fx.alice, true);
    await choose(pageChoice(id), "Have a look:");

    const original = await page(id);
    await saveSitePage(fx.alice, { original, page: { ...original, slug: "your-visit" } });
    expect((await info())?.href).toBe("/info/before"); // not published yet
    await publishSite();
    await setSitePrefix(fx.alice, "about");
    expect(await info()).toMatchObject({ href: "/about/your-visit", note: "Have a look:" });
  });

  it("goes when the page is deleted, without blocking the other settings", async () => {
    const id = await addPage();
    await publishSite();
    await setSiteLive(fx.alice, true);
    await choose(pageChoice(id));

    await deleteSitePage(fx.alice, await page(id));
    expect(await info()).not.toBeNull(); // still on the site
    await publishSite();
    expect(await info()).toBeNull();
    expect(await listInfoPageChoices(fx.alice, pageChoice(id))).toEqual([
      { value: pageChoice(id), title: "A page that has been deleted", problem: "the page has been deleted", deleted: true },
    ]);

    const { revision } = await getVoiceDocument(fx.alice);
    await saveVoiceSettings(fx.alice, { interviewInfoLink: pageChoice(id), signature: "Love, us" }, revision);
    expect((await getVoiceDocument(fx.alice)).draft.signature).toBe("Love, us");
  });

  it("must be one of the site's pages", async () => {
    const stranger = pageChoice("11111111-1111-4111-8111-111111111111");
    const { revision } = await getVoiceDocument(fx.alice);
    await expect(saveVoiceSettings(fx.alice, { interviewInfoLink: stranger }, revision)).rejects.toThrow(/isn't one of the site's pages/);
    expect(chosenPageId("page:../../x")).toBeNull();
    await expect(saveVoiceSettings(fx.alice, { interviewInfoLink: "page:nope" }, revision)).rejects.toThrow();
  });

  it("isn't offered, or linked to, with the module off", async () => {
    const id = await addPage();
    await publishSite();
    await setSiteLive(fx.alice, true);
    await choose(pageChoice(id));
    await db.update(community).set({ modulesEnabled: [] }).where(eq(community.id, fx.community.id));
    expect(await info()).toBeNull();
    expect(await listInfoPageChoices(fx.alice)).toEqual([]);
    expect(await listInfoPageChoices(fx.alice, pageChoice(id))).toMatchObject([{ problem: "the Public site module is off" }]);
  });
});

it("still takes an address of the community's own, whatever the site is doing", async () => {
  await db.update(community).set({ modulesEnabled: [] }).where(eq(community.id, fx.community.id));
  await choose("https://example.org/tips");
  expect(await info()).toMatchObject({ href: "https://example.org/tips", title: null });
  await choose("");
  expect(await info()).toBeNull();
});

it("puts the page in the invitation, and leaves the section out when it can't be opened", async () => {
  const sent: { textContent: string }[] = [];
  vi.stubEnv("BREVO_API_KEY", "test-key");
  vi.stubEnv("APP_URL", "https://peach.example");
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body));
    return new Response("{}", { status: 201 });
  });
  const invite = () =>
    sendInterviewInviteEmail("dana@example.org", { name: "Dana", communityName: "Peach", statusUrl: "https://peach.example/admission/t" });

  const id = await addPage();
  await publishSite();
  await choose(pageChoice(id));
  await invite();
  expect(sent[0].textContent).not.toMatch(/this may help|page:/);

  await setSiteLive(fx.alice, true);
  await invite();
  expect(sent[1].textContent).toContain("Before your interview, this may help:");
  expect(sent[1].textContent).toContain("https://peach.example/info/before");
});
