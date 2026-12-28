import { eq } from "drizzle-orm";
import { db } from "@/db";
import { community, type member } from "@/db/schema";
import { renderContentText } from "../content";
import { getPublishedContent } from "../content-documents";
import { isModuleEnabled } from "../modules";
import { getLiveVoice } from "../voice";
import { chosenPageId, pageChoice } from "../voice/document";
import { SITE_DOCUMENT, type ExtraPage, type SiteContent } from "./document";
import { getSiteDocument } from "./index";
import { getSiteLiveState, livePageHref } from "./live";
import { getSitePrefix } from "./prefix";

type Member = typeof member.$inferSelect;

// The page for people about to be interviewed (community-voice plan §6, step
// I1). The voice names an extra page by its id, or holds a pasted address.
// This turns that into a link, for the invitation and the applicant's own
// page, and says why when there is none: a page that isn't on the internet
// is never linked to.

type Reach = {
  terms: Record<string, string>;
  communityName: string;
  published: ExtraPage[];
  /** Why no extra page can be opened at the moment, or null. */
  closed: string | null;
  prefix: string | null;
};

async function siteReach(communityId: string): Promise<Reach> {
  const [[row], state, published, prefix, voice] = await Promise.all([
    db.select({ name: community.name, modulesEnabled: community.modulesEnabled }).from(community).where(eq(community.id, communityId)),
    getSiteLiveState(communityId),
    getPublishedContent(communityId, SITE_DOCUMENT) as Promise<SiteContent | null>,
    getSitePrefix(communityId),
    getLiveVoice(communityId),
  ]);
  const closed =
    !row || !isModuleEnabled(row, "public_site")
      ? "the Public site module is off"
      : !state.isLive
        ? "the public site isn't live"
        : prefix.conflicting
          ? "the site's extra pages need a new address first"
          : null;
  return {
    terms: voice.words,
    communityName: row?.name ?? "",
    published: published?.pages ?? [],
    closed,
    prefix: prefix.conflicting ? null : prefix.prefix,
  };
}

function plainTitle(page: ExtraPage, reach: Reach): string {
  try {
    const title = renderContentText("site.line", page.title, { community: reach.communityName }, { terms: reach.terms, bare: true }).trim();
    if (title) return title;
  } catch {
    // A draft's title can still have a problem in it: show it as written.
  }
  return page.title.trim() || "Untitled page";
}

export type InterviewInfo = {
  /** A web address, or a path on this site. */
  href: string;
  /** The page's own title, or null for a pasted address. */
  title: string | null;
  /** The community's line before the link, or the plain one. */
  note: string;
};

/** What to show somebody about to be interviewed, or null when nothing is set or the page can't be opened. */
export async function getInterviewInfo(communityId: string): Promise<InterviewInfo | null> {
  const voice = await getLiveVoice(communityId);
  const link = voice.interviewInfoLink.trim();
  if (!link) return null;
  const note = voice.interviewInfoNote.trim() || `Before your ${voice.words.interview || "interview"}, this may help:`;
  const pageId = chosenPageId(link);
  if (!pageId) return { href: link, title: null, note };

  const reach = await siteReach(communityId);
  const page = reach.published.find((p) => p.id === pageId);
  const href = page && !reach.closed ? livePageHref({ pagesPrefix: reach.prefix }, page) : null;
  return page && href ? { href, title: plainTitle(page, reach), note } : null;
}

export type InfoPageChoice = {
  /** What the voice stores for it. */
  value: string;
  title: string;
  /** Why the page can't be linked to yet, or null. */
  problem: string | null;
  /** Gone from the draft and the site: it won't come back by itself. */
  deleted: boolean;
};

/**
 * The extra pages to choose from: the draft's, so a page can be chosen while
 * it is still being written, and `chosen` itself when it has since gone from
 * the draft. None with the module off, but for the chosen one.
 */
export async function listInfoPageChoices(actor: Member, chosen = ""): Promise<InfoPageChoice[]> {
  const [reach, { draft }] = await Promise.all([siteReach(actor.communityId), getSiteDocument(actor)]);
  const published = new Set(reach.published.map((p) => p.id));
  const choices = draft.pages.map((p) => ({
    value: pageChoice(p.id),
    title: plainTitle(p, reach),
    problem: reach.closed ?? (published.has(p.id) ? null : "the page hasn't been published yet"),
    deleted: false,
  }));

  const chosenId = chosenPageId(chosen);
  if (chosenId && !draft.pages.some((p) => p.id === chosenId)) {
    const live = reach.published.find((p) => p.id === chosenId);
    choices.push({
      value: chosen,
      title: live ? plainTitle(live, reach) : "A page that has been deleted",
      problem: live ? reach.closed : "the page has been deleted",
      deleted: !live,
    });
  }
  return reach.closed === "the Public site module is off" ? choices.filter((c) => c.value === chosen) : choices;
}

/** A stored link in words, for the screens that show it: a page by its title, and why it isn't linked to. */
export async function describeInfoLink(actor: Member, link: string): Promise<{ text: string; problem: string | null }> {
  if (!link) return { text: "none", problem: null };
  if (!chosenPageId(link)) return { text: link, problem: null };
  const choice = (await listInfoPageChoices(actor, link)).find((c) => c.value === link);
  return choice ? { text: `“${choice.title}”`, problem: choice.problem } : { text: "none", problem: null };
}
