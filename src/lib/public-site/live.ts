import { eq } from "drizzle-orm";
import { db } from "@/db";
import { community, member, publicSite } from "@/db/schema";
import { getPublishedContent } from "../content-documents";
import { AppError, ForbiddenError } from "../errors";
import { isModuleEnabled } from "../modules";
import { entryRefusal, listPublicLanes } from "../recruitment";
import { recordSettingChanges } from "../settings/history";
import { getLiveVoice } from "../voice";
import { makeSiteFilesPublic, SITE_DOCUMENT, siteFileIds, type SiteContent } from "./document";
import { siteImageSources } from "./images";
import { getSiteDocument } from "./index";
import { getSitePrefix } from "./prefix";

type Member = typeof member.$inferSelect;

// docs/plans/public-site-plan.md slice C: putting the published site on the
// internet, and what the public pages read. The pages read nothing else
// (§7.2): the published version, the look and voice, and the open ways to
// apply.

export type SiteLiveState = { isLive: boolean; changedAt: Date | null; changedBy: string | null };

/** Whether the site is on the internet, and who last switched it. */
export async function getSiteLiveState(communityId: string): Promise<SiteLiveState> {
  const [row] = await db
    .select({ isLive: publicSite.isLive, changedAt: publicSite.liveChangedAt, changedBy: member.name })
    .from(publicSite)
    .leftJoin(member, eq(member.id, publicSite.liveChangedBy))
    .where(eq(publicSite.communityId, communityId));
  return row ?? { isLive: false, changedAt: null, changedBy: null };
}

/**
 * Takes the site live or offline (§6): for whoever may publish it. Going live
 * needs a published version, and is its own step, confirmed in the editor,
 * apart from publishing. Taking it offline is always allowed, even with the
 * module since turned off.
 */
export async function setSiteLive(actor: Member, live: boolean): Promise<void> {
  const view = await getSiteDocument(actor);
  if (!view.mayPublish) throw new ForbiddenError("Only somebody who can publish the site can take it live or offline.");
  const [row] = await db.select({ modulesEnabled: community.modulesEnabled }).from(community).where(eq(community.id, actor.communityId));
  const published = await getPublishedContent(actor.communityId, SITE_DOCUMENT);
  if (live) {
    if (!row || !isModuleEnabled(row, "public_site")) throw new AppError("The Public site module is off.", 409);
    if (!published) throw new AppError("Publish the site first: there is nothing to put on the internet yet.", 409);
  }
  const before = await getSiteLiveState(actor.communityId);
  if (before.isLive === live) return;

  await db.transaction(async (tx) => {
    const now = new Date();
    await tx
      .insert(publicSite)
      .values({ communityId: actor.communityId, isLive: live, liveChangedBy: actor.id, liveChangedAt: now, updatedAt: now })
      .onConflictDoUpdate({
        target: publicSite.communityId,
        set: { isLive: live, liveChangedBy: actor.id, liveChangedAt: now, updatedAt: now },
      });
    // A version published before the site could go live (slice B) kept its
    // photos members-only; publishing now makes them public, and going live
    // catches the older ones.
    if (live && published) await makeSiteFilesPublic(tx, actor.communityId, published);
    await recordSettingChanges(tx, {
      actor,
      entity: "public_site",
      action: live ? "went_live" : "went_offline",
      entityLabel: "The public site",
      current: { isLive: before.isLive },
      changes: { isLive: live },
    });
  });
}

export type WayToApply = { name: string; href: string };

/**
 * The open ways to apply, for Get involved (§7.1): each public lane that
 * /apply would take an application through now, asked of the same check the
 * application form uses, so the site never lists a door that is shut. Empty
 * with the Recruitment module off.
 */
export async function listWaysToApply(communityId: string, modulesEnabled: string[]): Promise<WayToApply[]> {
  if (!isModuleEnabled({ modulesEnabled }, "recruitment")) return [];
  const lanes = await listPublicLanes(communityId, null);
  const ways: WayToApply[] = [];
  for (const [i, lane] of lanes.entries()) {
    // /apply takes the first lane; another is reachable only by its address.
    const href = i === 0 ? "/apply" : lane.publicSlug ? `/apply/${lane.publicSlug}` : null;
    if (!href) continue;
    const refusal = await entryRefusal({ communityId, cycleId: null, lane, via: "application" });
    if (refusal) continue;
    ways.push({ name: lane.name, href });
  }
  return ways;
}

export type LiveSite = {
  communityName: string;
  site: SiteContent;
  voice: Awaited<ReturnType<typeof getLiveVoice>>;
  images: Awaited<ReturnType<typeof siteImageSources>>;
  ways: WayToApply[];
  recruitmentOn: boolean;
  /** The extra pages' prefix (slice D), or null while it clashes with the app's own and the pages don't resolve. */
  pagesPrefix: string | null;
};

/** An extra page's address on the live site, or null while it has none. */
export function livePageHref(live: Pick<LiveSite, "pagesPrefix">, page: { slug: string }): string | null {
  return live.pagesPrefix ? `/${live.pagesPrefix}/${page.slug}` : null;
}

/**
 * What the public pages show, or null when there is no site on the internet:
 * the module off, the site not live, or nothing published. With null, `/`
 * stays the app's own front door (§3.1).
 */
export async function getLiveSite(communityId: string): Promise<LiveSite | null> {
  const [row] = await db.select().from(community).where(eq(community.id, communityId));
  if (!row || !isModuleEnabled(row, "public_site")) return null;
  const state = await getSiteLiveState(communityId);
  if (!state.isLive) return null;
  const published = (await getPublishedContent(communityId, SITE_DOCUMENT)) as SiteContent | null;
  if (!published) return null;
  const [voice, images, ways, prefix] = await Promise.all([
    getLiveVoice(communityId),
    siteImageSources(communityId, siteFileIds(published)),
    listWaysToApply(communityId, row.modulesEnabled),
    getSitePrefix(communityId),
  ]);
  return {
    communityName: row.name,
    site: published,
    voice,
    images,
    ways,
    recruitmentOn: isModuleEnabled(row, "recruitment"),
    pagesPrefix: prefix.conflicting ? null : prefix.prefix,
  };
}
