import { readdirSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { community, publicSite, settingsChange } from "@/db/schema";
import { publishDocument } from "@/lib/content-documents";
import { getSiteDocument, saveSitePage, saveSiteSection, SITE_DOCUMENT } from "@/lib/public-site";
import { getLiveSite, livePageHref, setSiteLive } from "@/lib/public-site/live";
import { clearOldPrefixes, getSitePrefix, listPrefixNeedsAction, setSitePrefix } from "@/lib/public-site/prefix";
import { currentPrefixState, forgetPrefixState } from "@/lib/public-site/prefix-lookup";
import { prefixProblem, RESERVED_TOP_LEVEL_SEGMENTS, routeForPath } from "@/lib/public-site/prefix-rules";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { createFixtures, holdAdminsTask, holdGrantTask, resetDatabase } from "./helpers";

// docs/plans/public-site-plan.md §3.2, slice D: the extra pages' addresses.

describe("the app's own segments", () => {
  const app = path.join(process.cwd(), "src/app");
  const folders = (dir: string) =>
    readdirSync(dir, { withFileTypes: true })
      // Groups and dynamic segments aren't segments; a name with a dot (favicon.ico) can't be a prefix anyway.
      .filter((e) => e.isDirectory() && !e.name.startsWith("(") && !e.name.startsWith("[") && !e.name.includes("."))
      .map((e) => e.name);
  const routes = [...folders(app), ...folders(path.join(app, "(app)"))];

  it("are all reserved, so a prefix can never take a route", () => {
    expect(routes.filter((r) => !RESERVED_TOP_LEVEL_SEGMENTS.includes(r))).toEqual([]);
  });

  it("hold nothing stale beyond the two that aren't folders", () => {
    const extras = RESERVED_TOP_LEVEL_SEGMENTS.filter((s) => !routes.includes(s));
    expect(extras.sort()).toEqual(["_next", "active"]);
  });
});

describe("prefix rules", () => {
  it("takes 2 to 24 lowercase characters starting with a letter, not the app's", () => {
    expect(prefixProblem("about-us")).toBeNull();
    expect(prefixProblem("a")).toMatch(/2 to 24/);
    expect(prefixProblem("1st")).toMatch(/2 to 24/);
    expect(prefixProblem("About")).toMatch(/2 to 24/);
    expect(prefixProblem("robots.txt")).toMatch(/2 to 24/);
    expect(prefixProblem("x".repeat(25))).toMatch(/2 to 24/);
    expect(prefixProblem("apply")).toMatch(/app's own/);
    expect(prefixProblem("active")).toMatch(/app's own/);
  });

  const state = { prefix: "about", previous: ["info", "apply"] };

  it("routes a page under the prefix, and nothing deeper or shallower", () => {
    expect(routeForPath("/about/how-we-work", state)).toEqual({ kind: "page", slug: "how-we-work" });
    expect(routeForPath("/about", state)).toBeNull();
    expect(routeForPath("/about/a/b", state)).toBeNull();
    expect(routeForPath("/about/Bad_Slug", state)).toBeNull();
  });

  it("sends an old prefix on to the current one, and never touches the app's own", () => {
    expect(routeForPath("/info/how-we-work", state)).toEqual({ kind: "redirect", to: "/about/how-we-work" });
    expect(routeForPath("/apply/x", state)).toBeNull();
    expect(routeForPath("/dashboard", state)).toBeNull();
    expect(routeForPath("/0b9f6b1c-0000-4000-8000-000000000000/budget", state)).toBeNull();
    expect(routeForPath("/", state)).toBeNull();
  });

  it("leaves everything to the app while the prefix itself is the app's", () => {
    const clash = { prefix: "budget", previous: ["info"] };
    expect(routeForPath("/budget/x", clash)).toBeNull();
    expect(routeForPath("/info/x", clash)).toBeNull();
  });
});

let fx: Awaited<ReturnType<typeof createFixtures>>;

beforeEach(async () => {
  await resetDatabase();
  forgetPrefixState();
  fx = await createFixtures();
  await db.update(community).set({ modulesEnabled: ["public_site"] }).where(eq(community.id, fx.community.id));
});

async function holder() {
  await holdAdminsTask(fx.alice, fx.branch.id);
  await holdGrantTask(fx.alice, fx.branch.id, "public_site");
  return fx.alice;
}

async function liveWithPage() {
  const alice = await holder();
  await saveSitePage(alice, { original: null, page: { slug: "how-we-work", title: "How we work", text: "We meet on Sundays." } });
  const { revision } = await getSiteDocument(alice);
  await saveSiteSection(alice, "intro", { hidden: false, title: "Willow", tagline: "", coverImageId: null }, revision);
  await publishDocument(alice, SITE_DOCUMENT, { revision: revision + 1 });
  await setSiteLive(alice, true);
  return alice;
}

describe("the community's prefix", () => {
  it("is info until someone chooses another", async () => {
    expect(await getSitePrefix(fx.community.id)).toEqual({ prefix: "info", previous: [], conflicting: false });
    expect(await currentPrefixState()).toEqual({ prefix: "info", previous: [] });
  });

  it("is changed by whoever may publish the site, keeping the old one as a redirect", async () => {
    const alice = await holder();
    await expect(setSitePrefix(fx.bob, "about")).rejects.toMatchObject({ status: 403 });
    await setSitePrefix(alice, " About ");
    await setSitePrefix(alice, "more");
    expect(await getSitePrefix(fx.community.id)).toEqual({ prefix: "more", previous: ["about", "info"], conflicting: false });
    expect(await currentPrefixState()).toEqual({ prefix: "more", previous: ["about", "info"] });

    // Switching back takes it off the redirect list.
    await setSitePrefix(alice, "info");
    expect((await getSitePrefix(fx.community.id)).previous).toEqual(["more", "about"]);

    const rows = await db.select().from(settingsChange).where(eq(settingsChange.entity, "public_site"));
    expect(rows.filter((r) => r.action === "prefix_changed")).toHaveLength(3);
  });

  it("refuses the app's own segments and malformed prefixes", async () => {
    const alice = await holder();
    await expect(setSitePrefix(alice, "settings")).rejects.toThrow(/app's own/);
    await expect(setSitePrefix(alice, "a b")).rejects.toThrow(/2 to 24/);
  });

  it("can stop sending the old addresses on", async () => {
    const alice = await holder();
    await setSitePrefix(alice, "about");
    await clearOldPrefixes(alice);
    expect((await getSitePrefix(fx.community.id)).previous).toEqual([]);
    await expect(clearOldPrefixes(fx.bob)).rejects.toMatchObject({ status: 403 });
  });

  it("gives the live site's pages their addresses, in the sitemap and robots too", async () => {
    const alice = await liveWithPage();
    await setSitePrefix(alice, "about");
    const live = (await getLiveSite(fx.community.id))!;
    expect(livePageHref(live, live.site.pages[0])).toBe("/about/how-we-work");
    expect((await sitemap()).map((e) => new URL(e.url).pathname)).toContain("/about/how-we-work");
    expect(((await robots()).rules as { allow: string[] }).allow).toContain("/about/");
  });

  it("asks for a new one when a release made it the app's, and leaves the pages unlinked meanwhile", async () => {
    const alice = await liveWithPage();
    expect(await listPrefixNeedsAction(alice)).toEqual([]);
    await db.update(publicSite).set({ pagesPrefix: "budget" }).where(eq(publicSite.communityId, fx.community.id));
    expect((await getSitePrefix(fx.community.id)).conflicting).toBe(true);
    expect((await getLiveSite(fx.community.id))!.pagesPrefix).toBeNull();
    expect(await listPrefixNeedsAction(alice)).toHaveLength(1);
    expect(await listPrefixNeedsAction(fx.bob)).toEqual([]);

    // Moving off it doesn't keep the clashing prefix as a redirect.
    await setSitePrefix(alice, "about");
    expect((await getSitePrefix(fx.community.id)).previous).toEqual([]);
  });
});
