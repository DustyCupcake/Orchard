import { eq } from "drizzle-orm";
import { db } from "@/db";
import { community, member, publicSite } from "@/db/schema";
import { AppError, ForbiddenError } from "../errors";
import { isModuleEnabled } from "../modules";
import { recordSettingChanges } from "../settings/history";
import { getSiteDocument } from "./index";
import { forgetPrefixState } from "./prefix-lookup";
import { DEFAULT_PAGES_PREFIX, isReservedSegment, prefixProblem, type PrefixState } from "./prefix-rules";

type Member = typeof member.$inferSelect;

// The extra pages' prefix (public-site plan §3.2, slice D): reading it,
// changing it with its old addresses kept as redirects, and what the proxy
// reads on each unknown first segment.

const MAX_PREVIOUS = 10;

export type SitePrefix = PrefixState & {
  /** The prefix became one of the app's own segments in a later release: the pages don't resolve until it changes. */
  conflicting: boolean;
};

export async function getSitePrefix(communityId: string): Promise<SitePrefix> {
  const [row] = await db
    .select({ prefix: publicSite.pagesPrefix, previous: publicSite.previousPrefixes })
    .from(publicSite)
    .where(eq(publicSite.communityId, communityId));
  const prefix = row?.prefix ?? DEFAULT_PAGES_PREFIX;
  return { prefix, previous: row?.previous ?? [], conflicting: isReservedSegment(prefix) };
}

async function requireSitePublisher(actor: Member) {
  const view = await getSiteDocument(actor);
  if (!view.mayPublish) throw new ForbiddenError("Only somebody who can publish the site can change its pages' addresses.");
}

/**
 * Change the prefix. The old one keeps redirecting to the new one; choosing a
 * prefix that is still redirecting switches back to it and takes it off that
 * list.
 */
export async function setSitePrefix(actor: Member, raw: string): Promise<void> {
  await requireSitePublisher(actor);
  const prefix = raw.trim().toLowerCase();
  const problem = prefixProblem(prefix);
  if (problem) throw new AppError(problem);
  const before = await getSitePrefix(actor.communityId);
  if (before.prefix === prefix) return;

  const previous = [before.prefix, ...before.previous]
    // A prefix that is now the app's can't redirect anything.
    .filter((p, i, all) => p !== prefix && !isReservedSegment(p) && all.indexOf(p) === i)
    .slice(0, MAX_PREVIOUS);

  await db.transaction(async (tx) => {
    const now = new Date();
    await tx
      .insert(publicSite)
      .values({ communityId: actor.communityId, pagesPrefix: prefix, previousPrefixes: previous, updatedAt: now })
      .onConflictDoUpdate({ target: publicSite.communityId, set: { pagesPrefix: prefix, previousPrefixes: previous, updatedAt: now } });
    await recordSettingChanges(tx, {
      actor,
      entity: "public_site",
      action: "prefix_changed",
      entityLabel: "The public site",
      current: { pagesPrefix: before.prefix },
      changes: { pagesPrefix: prefix },
    });
  });
  forgetPrefixState();
}

/** Stop redirecting the old prefixes: their addresses become the app's to answer (usually "not found"). */
export async function clearOldPrefixes(actor: Member): Promise<void> {
  await requireSitePublisher(actor);
  const before = await getSitePrefix(actor.communityId);
  if (before.previous.length === 0) return;
  await db.transaction(async (tx) => {
    await tx.update(publicSite).set({ previousPrefixes: [], updatedAt: new Date() }).where(eq(publicSite.communityId, actor.communityId));
    await recordSettingChanges(tx, {
      actor,
      entity: "public_site",
      action: "old_prefixes_cleared",
      entityLabel: "The public site",
      current: { previousPrefixes: before.previous.join(", ") },
      changes: { previousPrefixes: "" },
    });
  });
  forgetPrefixState();
}

/** "The public site's pages need a new address": for whoever may publish the site, while its prefix is one the app now uses. */
export async function listPrefixNeedsAction(actor: Member): Promise<{ key: string; label: string; href: string; title: string; tag: string }[]> {
  const [row] = await db.select({ modulesEnabled: community.modulesEnabled }).from(community).where(eq(community.id, actor.communityId));
  if (!row || !isModuleEnabled(row, "public_site")) return [];
  const { prefix, conflicting } = await getSitePrefix(actor.communityId);
  if (!conflicting) return [];
  if (!(await getSiteDocument(actor)).mayPublish) return [];
  return [
    {
      key: "public-site-prefix",
      label: "The public site's extra pages",
      href: "/public-site/prefix",
      title: `The public site's extra pages need a new address: “/${prefix}/” now belongs to the app`,
      tag: "choose another",
    },
  ];
}
