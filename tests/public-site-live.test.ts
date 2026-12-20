import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { community, settingsChange, storedFile } from "@/db/schema";
import { publishDocument } from "@/lib/content-documents";
import { getSiteDocument, saveSiteSection, SITE_DOCUMENT } from "@/lib/public-site";
import { getLiveSite, getSiteLiveState, listWaysToApply, setSiteLive } from "@/lib/public-site/live";
import { siteDescription, siteTitle } from "@/lib/public-site/metadata";
import { capitalised, isSiteLive, withArticle } from "@/lib/public-site/face";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import manifest from "@/app/manifest";
import { createFixtures, holdAdminsTask, holdGrantTask, resetDatabase, setLanes } from "./helpers";

// docs/plans/public-site-plan.md slice C: the published site on the internet.

let fx: Awaited<ReturnType<typeof createFixtures>>;

beforeEach(async () => {
  await resetDatabase();
  fx = await createFixtures();
  await db.update(community).set({ modulesEnabled: ["public_site"] }).where(eq(community.id, fx.community.id));
});

async function holder() {
  await holdAdminsTask(fx.alice, fx.branch.id);
  await holdGrantTask(fx.alice, fx.branch.id, "public_site");
  return fx.alice;
}

async function photo() {
  const [row] = await db
    .insert(storedFile)
    .values({ communityId: fx.community.id, purpose: "public_site", contentType: "image/jpeg", byteSize: 1, variants: [], sha256: "x", createdBy: fx.alice.id })
    .returning();
  return row.id;
}

async function publishIntro(title = "Willow {community}", tagline = "Come **and** see", coverImageId: string | null = null) {
  const alice = await holder();
  const { revision } = await getSiteDocument(alice);
  await saveSiteSection(alice, "intro", { hidden: false, title, tagline, coverImageId }, revision);
  await publishDocument(alice, SITE_DOCUMENT, { revision: revision + 1 });
  return alice;
}

describe("going live", () => {
  it("is a step of its own: publishing doesn't put the site on the internet", async () => {
    await publishIntro();
    expect(await getLiveSite(fx.community.id)).toBeNull();
    expect((await getSiteLiveState(fx.community.id)).isLive).toBe(false);
  });

  it("needs something published, and someone who may publish", async () => {
    const alice = await holder();
    await expect(setSiteLive(alice, true)).rejects.toThrow(/Publish the site first/);
    await expect(setSiteLive(fx.bob, true)).rejects.toMatchObject({ status: 403 });
  });

  it("puts the published version at the address, and records who did it", async () => {
    const alice = await publishIntro();
    await setSiteLive(alice, true);
    const live = await getLiveSite(fx.community.id);
    expect(live?.site.intro.title).toBe("Willow {community}");
    expect(await getSiteLiveState(fx.community.id)).toMatchObject({ isLive: true, changedBy: "Alice" });
    const [change] = await db.select().from(settingsChange).where(eq(settingsChange.entity, "public_site"));
    expect(change).toMatchObject({ action: "went_live", field: "isLive", oldValue: false, newValue: true });

    await setSiteLive(alice, false);
    expect(await getLiveSite(fx.community.id)).toBeNull();
  });

  it("serves nothing while the module is off, even if it was live", async () => {
    const alice = await publishIntro();
    await setSiteLive(alice, true);
    await db.update(community).set({ modulesEnabled: [] }).where(eq(community.id, fx.community.id));
    expect(await getLiveSite(fx.community.id)).toBeNull();
    // Taking it offline still works with the module off.
    await setSiteLive(alice, false);
    await expect(setSiteLive(alice, true)).rejects.toThrow(/module is off/);
  });

  it("makes the published photos public, and only those", async () => {
    const cover = await photo();
    const draftOnly = await photo();
    const alice = await publishIntro("Hi", "", cover);
    const visibility = async (id: string) => (await db.select().from(storedFile).where(eq(storedFile.id, id)))[0].visibility;
    expect(await visibility(cover)).toBe("public");
    const { revision } = await getSiteDocument(alice);
    await saveSiteSection(alice, "about", { hidden: false, text: "Hi.", imageId: draftOnly }, revision);
    expect(await visibility(draftOnly)).toBe("members");

    // A version published before going live had members-only photos (slice B):
    // going live catches up with them.
    await db.update(storedFile).set({ visibility: "members" }).where(eq(storedFile.id, cover));
    await setSiteLive(alice, true);
    expect(await visibility(cover)).toBe("public");
    expect(await visibility(draftOnly)).toBe("members");
  });
});

describe("what the site says about itself", () => {
  it("gives a plain title and description, with the community's name filled in", async () => {
    const alice = await publishIntro();
    await setSiteLive(alice, true);
    const live = (await getLiveSite(fx.community.id))!;
    expect(siteTitle(live)).toBe("Willow Test Community");
    expect(siteDescription(live)).toBe("Come and see");
  });

  it("tells search engines to stay out unless the site is live", async () => {
    expect(await robots()).toEqual({ rules: { userAgent: "*", disallow: "/" } });
    expect(await sitemap()).toEqual([]);
    const alice = await publishIntro();
    await setSiteLive(alice, true);
    const rules = (await robots()).rules as { allow: string[]; disallow: string };
    expect(rules.allow).toContain("/$");
    expect(rules.allow).not.toContain("/dashboard");
    expect(rules.disallow).toBe("/");
    expect((await sitemap()).map((e) => new URL(e.url).pathname)).toEqual(["/"]);
  });

  it("opens the installed app on the dashboard", async () => {
    expect((await manifest()).start_url).toBe("/dashboard");
  });
});

describe("the ways to apply", () => {
  beforeEach(async () => {
    await db
      .update(community)
      .set({ modulesEnabled: ["public_site", "recruitment"], recruitmentApplicationsOpen: true })
      .where(eq(community.id, fx.community.id));
  });

  const modules = ["public_site", "recruitment"];

  it("lists each open public lane at the address /apply takes it", async () => {
    await setLanes(fx.community.id, [
      { name: "Invited", kind: "invite", handlesKnowsPersonally: true },
      { name: "Open application", kind: "public" },
      { name: "Camp crew", kind: "public", publicSlug: "camp" },
    ]);
    expect(await listWaysToApply(fx.community.id, modules)).toEqual([
      { name: "Open application", href: "/apply" },
      { name: "Camp crew", href: "/apply/camp" },
    ]);
  });

  it("lists nothing when applications are closed, or Recruitment is off", async () => {
    await setLanes(fx.community.id, [{ name: "Open application", kind: "public" }]);
    await db.update(community).set({ recruitmentApplicationsOpen: false }).where(eq(community.id, fx.community.id));
    expect(await listWaysToApply(fx.community.id, modules)).toEqual([]);
    await db.update(community).set({ recruitmentApplicationsOpen: true }).where(eq(community.id, fx.community.id));
    expect(await listWaysToApply(fx.community.id, ["public_site"])).toEqual([]);
  });

  it("puts them in the sitemap", async () => {
    await setLanes(fx.community.id, [{ name: "Open application", kind: "public" }]);
    const alice = await publishIntro();
    await setSiteLive(alice, true);
    expect((await sitemap()).map((e) => new URL(e.url).pathname)).toEqual(["/", "/apply"]);
  });
});

describe("the frame on the pages outsiders see (voice plan §3.12)", () => {
  it("leads back to the site only while it is on the internet", async () => {
    expect(await isSiteLive(fx.community.id)).toBe(false);
    const alice = await publishIntro();
    expect(await isSiteLive(fx.community.id)).toBe(false);
    await setSiteLive(alice, true);
    expect(await isSiteLive(fx.community.id)).toBe(true);
    await db.update(community).set({ modulesEnabled: [] }).where(eq(community.id, fx.community.id));
    expect(await isSiteLive(fx.community.id)).toBe(false);
  });

  it("puts the community's word for a step into a sentence", () => {
    expect(withArticle("interview")).toBe("An interview");
    expect(withArticle("intro call")).toBe("An intro call");
    expect(withArticle("conversation")).toBe("A conversation");
    expect(capitalised("intro call")).toBe("Intro call");
  });
});
