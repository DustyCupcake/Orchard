"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireWriteMember } from "@/lib/api";
import {
  DocumentProblemsError,
  DraftConflictError,
  publishDocument,
  restoreVersion,
} from "@/lib/content-documents";
import { AppError } from "@/lib/errors";
import { getSiteLiveState, setSiteLive } from "@/lib/public-site/live";
import { clearOldPrefixes, setSitePrefix } from "@/lib/public-site/prefix";
import {
  deleteSitePage,
  purgeSiteImage,
  saveSitePage,
  saveSiteSection,
  SITE_DOCUMENT,
} from "@/lib/public-site";
import { SITE_SECTIONS, type ExtraPage, type SiteContent, type SiteSectionKey } from "@/lib/public-site/document";

// docs/plans/public-site-plan.md §6 and §9. A save hands its answer back to the
// form rather than redirecting, because what is being written is too long to
// lose to an error: the form keeps it, shows the problems at their lines, and
// on a conflict shows the other person's version and takes the newer revision,
// so saving again is a decision made having seen theirs.

export type SiteFormResult = {
  error?: string;
  problems?: { label: string; line: number; message: string }[];
  conflict?: { message: string; theirs: { label: string; text: string }[] };
  /** The draft revision to save from next. */
  revision?: number;
  /** For a page: what the page is now, to check the next save against. */
  original?: ExtraPage | null;
  saved?: boolean;
};

// A browser sends a textarea's line breaks as CRLF; the draft keeps plain \n.
const lines = (value: unknown) => String(value ?? "").replace(/\r\n?/g, "\n");
const text = (form: FormData, key: string) => lines(form.get(key));
const all = (form: FormData, key: string) => form.getAll(key).map(lines);
const imageId = (form: FormData, key: string) => text(form, key).trim() || null;

/** A section's value from its form. Each form only sends its own section. */
function readSection(section: SiteSectionKey, form: FormData): SiteContent[SiteSectionKey] {
  const hidden = form.get("shown") !== "on";
  switch (section) {
    case "intro":
      return { hidden, title: text(form, "title"), tagline: text(form, "tagline"), coverImageId: imageId(form, "coverImageId") };
    case "about":
      return { hidden, text: text(form, "text"), imageId: imageId(form, "imageId") };
    case "photos": {
      const alts = all(form, "photo.alt");
      const captions = all(form, "photo.caption");
      return { hidden, items: all(form, "photo.fileId").map((fileId, i) => ({ fileId, alt: alts[i] ?? "", caption: captions[i] ?? "" })) };
    }
    case "faq": {
      const answers = all(form, "faq.answer");
      return { hidden, items: all(form, "faq.question").map((question, i) => ({ question, answer: answers[i] ?? "" })) };
    }
    case "getInvolved":
      return { hidden, text: text(form, "text"), closedText: text(form, "closedText") };
    case "contact": {
      const urls = all(form, "link.url");
      return {
        hidden,
        text: text(form, "text"),
        links: all(form, "link.label")
          .map((label, i) => ({ label: label.trim(), url: (urls[i] ?? "").trim() }))
          .filter((l) => l.label || l.url),
      };
    }
  }
}

/** The other person's version, as lines a member can compare with their own. */
function describeTheirs(value: unknown): { label: string; text: string }[] {
  const out: { label: string; text: string }[] = [];
  const walk = (v: unknown, label: string) => {
    if (typeof v === "string") {
      if (v.trim()) out.push({ label, text: v });
    } else if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, `${label} ${i + 1}`.trim()));
    } else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (k === "id" || k.endsWith("Id") || k === "hidden") continue;
        walk(x, label ? `${label}, ${READABLE[k] ?? k}` : (READABLE[k] ?? k));
      }
    }
  };
  walk(value, "");
  return out;
}

const READABLE: Record<string, string> = {
  title: "title",
  tagline: "line under it",
  text: "text",
  closedText: "text while closed",
  items: "item",
  alt: "description",
  caption: "caption",
  question: "question",
  answer: "answer",
  links: "link",
  label: "name",
  url: "address",
  slug: "address",
};

function failure(err: unknown): SiteFormResult {
  if (err instanceof DocumentProblemsError) {
    return { error: "Nothing was saved. Fix what is listed and save again.", problems: err.problems };
  }
  if (err instanceof DraftConflictError) {
    return {
      error: err.message,
      conflict: { message: err.message, theirs: err.conflicts.flatMap((c) => describeTheirs(c.theirs)) },
    };
  }
  if (err instanceof AppError) return { error: err.message };
  throw err;
}

function changed() {
  revalidatePath("/settings");
  revalidatePath("/public-site", "layout");
}

export async function saveSectionAction(section: SiteSectionKey, form: FormData): Promise<SiteFormResult> {
  if (!SITE_SECTIONS.some((s) => s.key === section)) return { error: "There is no such section" };
  const actor = await requireWriteMember();
  try {
    const { revision } = await saveSiteSection(actor, section, readSection(section, form), Number(text(form, "revision")));
    changed();
    return { saved: true, revision };
  } catch (err) {
    const result = failure(err);
    if (result.conflict) result.revision = await currentRevision(actor);
    return result;
  }
}

export async function savePageAction(form: FormData): Promise<SiteFormResult> {
  const actor = await requireWriteMember();
  const original = parseOriginal(text(form, "original"));
  const page = { slug: text(form, "slug").trim(), title: text(form, "title"), text: text(form, "text") };
  try {
    const { pageId } = await saveSitePage(actor, { original, page });
    changed();
    if (!original) redirect(`/public-site/pages/${pageId}?notice=created`);
    return { saved: true, original: { ...page, id: pageId } };
  } catch (err) {
    const result = failure(err);
    if (err instanceof DraftConflictError) result.original = err.conflicts[0]?.theirs as ExtraPage;
    return result;
  }
}

export async function deletePageAction(form: FormData) {
  const actor = await requireWriteMember();
  const original = parseOriginal(text(form, "original"));
  if (!original) redirect("/settings?tab=voice");
  try {
    await deleteSitePage(actor, original);
  } catch (err) {
    const message = err instanceof AppError ? err.message : "The page couldn't be deleted";
    redirect(`/public-site/pages/${original.id}?error=${encodeURIComponent(message)}`);
  }
  changed();
  redirect("/settings?tab=voice&notice=deleted");
}

export async function publishAction(form: FormData) {
  const actor = await requireWriteMember();
  try {
    await publishDocument(actor, SITE_DOCUMENT, { revision: Number(text(form, "revision")), note: text(form, "note") });
  } catch (err) {
    const message = err instanceof AppError ? err.message : "The site couldn't be published";
    redirect(`/public-site/publish?error=${encodeURIComponent(message)}`);
  }
  changed();
  const { isLive } = await getSiteLiveState(actor.communityId);
  redirect(`/settings?tab=voice&notice=${isLive ? "site_published_live" : "site_published"}`);
}

/** Takes the site live or offline (public-site plan §6), after the editor's confirmation. */
export async function setSiteLiveAction(form: FormData) {
  const actor = await requireWriteMember();
  const live = text(form, "live") === "1";
  try {
    await setSiteLive(actor, live);
  } catch (err) {
    const message = err instanceof AppError ? err.message : "The site couldn't be switched";
    redirect(`/settings?tab=voice&error=${encodeURIComponent(message)}#public-site`);
  }
  changed();
  revalidatePath("/");
  redirect(`/settings?tab=voice&notice=${live ? "site_live" : "site_offline"}`);
}

/** The extra pages' prefix (slice D): for whoever may publish the site. */
export async function setPrefixAction(form: FormData) {
  const actor = await requireWriteMember();
  try {
    await setSitePrefix(actor, text(form, "prefix"));
  } catch (err) {
    const message = err instanceof AppError ? err.message : "The address couldn't be changed";
    redirect(`/public-site/prefix?error=${encodeURIComponent(message)}`);
  }
  changed();
  revalidatePath("/");
  redirect("/settings?tab=voice&notice=site_prefix_changed#public-site");
}

export async function clearOldPrefixesAction() {
  const actor = await requireWriteMember();
  try {
    await clearOldPrefixes(actor);
  } catch (err) {
    const message = err instanceof AppError ? err.message : "The old addresses couldn't be cleared";
    redirect(`/public-site/prefix?error=${encodeURIComponent(message)}`);
  }
  changed();
  redirect("/public-site/prefix?notice=site_prefixes_cleared");
}

export async function restoreAction(form: FormData) {
  const actor = await requireWriteMember();
  try {
    await restoreVersion(actor, SITE_DOCUMENT, text(form, "versionId"));
  } catch (err) {
    const message = err instanceof AppError ? err.message : "That version couldn't be restored";
    redirect(`/public-site/versions?error=${encodeURIComponent(message)}`);
  }
  changed();
  redirect("/settings?tab=voice&notice=site_restored");
}

export async function purgePhotoAction(form: FormData) {
  const actor = await requireWriteMember();
  const back = text(form, "back") === "photos" ? "/public-site/sections/photos" : "/settings?tab=voice";
  const fileId = text(form, "fileId");
  try {
    await purgeSiteImage(actor, fileId);
  } catch (err) {
    const message = err instanceof AppError ? err.message : "The photo couldn't be removed";
    redirect(`${back}${back.includes("?") ? "&" : "?"}error=${encodeURIComponent(message)}`);
  }
  changed();
  // `purged` names the photo so the edit form, which keeps its rows in the
  // browser, is drawn afresh without it rather than offering it back.
  redirect(`${back}${back.includes("?") ? "&" : "?"}notice=site_photo_removed&purged=${fileId}`);
}

function parseOriginal(raw: string): ExtraPage | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ExtraPage;
  } catch {
    return null;
  }
}

async function currentRevision(actor: Awaited<ReturnType<typeof requireWriteMember>>) {
  const { getSiteDocument } = await import("@/lib/public-site");
  return (await getSiteDocument(actor)).revision;
}
