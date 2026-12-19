import { and, eq, inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db } from "@/db";
import { contentDocument, contentVersion, storedFile, task, type member } from "@/db/schema";
import {
  DraftConflictError,
  getDocument,
  mayPublishDocument,
  redactDocument,
  sameContent,
  saveDraft,
  type DocumentView,
} from "../content-documents";
import { AppError, NotFoundError } from "../errors";
import { isModuleOpenToEveryone, listGrantingTaskIdsForScope, listHoldersByTaskId } from "../permissions";
import { deleteStoredFile } from "../storage";
import {
  SITE_DOCUMENT,
  SITE_KEY,
  siteFileIds,
  withoutFile,
  type ExtraPage,
  type SiteContent,
  type SiteSectionKey,
} from "./document";

type Member = typeof member.$inferSelect;

// The public site's editing (docs/plans/public-site-plan.md §4, §6), on the
// shared content-document mechanism (community-voice plan §3.10). What this
// adds to it: files must be this community's own site images, an extra page is
// saved and checked on its own, and a photo can be removed from everything for
// consent. Publishing, versions and restoring are the shared ones, called with
// SITE_DOCUMENT.

export { SITE_DOCUMENT } from "./document";

export type SiteEditorView = DocumentView & { draft: SiteContent };

export async function getSiteDocument(actor: Member): Promise<SiteEditorView> {
  return (await getDocument(actor, SITE_DOCUMENT)) as SiteEditorView;
}

/** Save one home section. `baseRevision` is the draft revision the editor opened. */
export async function saveSiteSection(
  actor: Member,
  section: SiteSectionKey,
  value: SiteContent[SiteSectionKey],
  baseRevision: number,
) {
  await requireOwnImages(actor, siteFileIds({ [section]: value }));
  return saveDraft(actor, SITE_DOCUMENT, { baseRevision, changes: { [section]: value } });
}

/**
 * Save one extra page, new (`original` null) or changed. The pages are one
 * field of the document, so two people editing *different* pages would clash
 * on it; instead this checks the page itself: the edit goes through if that
 * page is still what the editor opened, whatever happened to the others.
 */
export async function saveSitePage(
  actor: Member,
  input: { original: ExtraPage | null; page: Omit<ExtraPage, "id"> & { id?: string } },
): Promise<{ revision: number; pageId: string }> {
  const view = await getSiteDocument(actor);
  const pages = view.draft.pages;
  let next: ExtraPage[];
  let pageId: string;
  if (input.original === null) {
    pageId = randomUUID();
    next = [...pages, { ...input.page, id: pageId }];
  } else {
    pageId = input.original.id;
    const at = pages.findIndex((p) => p.id === pageId);
    if (at < 0) throw new NotFoundError("That page has been deleted since you opened it");
    if (!sameContent(pages[at], input.original)) throw pageConflict(view, pages[at]);
    next = pages.map((p) => (p.id === pageId ? { ...input.page, id: pageId } : p));
  }
  const { revision } = await saveDraft(actor, SITE_DOCUMENT, { baseRevision: view.revision, changes: { pages: next } });
  return { revision, pageId };
}

/** Delete an extra page, if it is still what the editor last saw. */
export async function deleteSitePage(actor: Member, original: ExtraPage) {
  const view = await getSiteDocument(actor);
  const current = view.draft.pages.find((p) => p.id === original.id);
  if (!current) return { revision: view.revision };
  if (!sameContent(current, original)) throw pageConflict(view, current);
  return saveDraft(actor, SITE_DOCUMENT, {
    baseRevision: view.revision,
    changes: { pages: view.draft.pages.filter((p) => p.id !== original.id) },
  });
}

/**
 * Remove a photo from the site for consent (plan §5.4): from the draft, from
 * every version including the live one, and then the file itself. For holders
 * of `public_site`. The history says a photo was removed and from how much,
 * never which.
 */
export async function purgeSiteImage(actor: Member, fileId: string) {
  if (!(await mayPublishDocument(actor, SITE_DOCUMENT))) throw new AppError("Only somebody who can publish the site can remove a photo from it", 403);
  const [file] = await db
    .select()
    .from(storedFile)
    .where(and(eq(storedFile.id, fileId), eq(storedFile.communityId, actor.communityId), eq(storedFile.purpose, "public_site")));
  if (!file) throw new NotFoundError("There is no such photo");
  const result = await redactDocument(actor, SITE_DOCUMENT, {
    transform: (content) => withoutFile(content, fileId),
    reason: "a photo removed from the draft and every version, and deleted",
  });
  await deleteStoredFile(file);
  return result;
}

/**
 * The site images still in use: named by the draft or by any version. The
 * clean-up job deletes the others after their retention period. A version
 * keeps its images, so restoring it never finds them gone.
 */
export async function referencedSiteFileIds(communityId: string): Promise<Set<string>> {
  const [doc] = await db
    .select({ id: contentDocument.id, draft: contentDocument.draft })
    .from(contentDocument)
    .where(and(eq(contentDocument.communityId, communityId), eq(contentDocument.key, SITE_KEY)));
  if (!doc) return new Set();
  const versions = await db.select({ content: contentVersion.content }).from(contentVersion).where(eq(contentVersion.documentId, doc.id));
  return new Set([doc.draft, ...versions.map((v) => v.content)].flatMap((c) => siteFileIds(c)));
}

/** Every file named must be one of this community's site images. */
async function requireOwnImages(actor: Member, ids: string[]) {
  if (ids.length === 0) return;
  const unique = [...new Set(ids)];
  const rows = await db
    .select({ id: storedFile.id })
    .from(storedFile)
    .where(and(inArray(storedFile.id, unique), eq(storedFile.communityId, actor.communityId), eq(storedFile.purpose, "public_site")));
  if (rows.length !== unique.length) throw new AppError("One of the images isn't an image uploaded for this site. Upload it again.");
}

function pageConflict(view: SiteEditorView, theirs: ExtraPage) {
  return new DraftConflictError(
    SITE_DOCUMENT,
    [{ field: "pages", theirs }],
    view.updatedBy,
  );
}

/**
 * Who can publish the site, for the editor to say (plan §6): everyone, or the
 * tasks carrying the permission and who holds each. With no task and the
 * permission not open, nobody can, and the editor says that plainly.
 */
export async function describeSitePublishers(communityId: string) {
  if (await isModuleOpenToEveryone(communityId, "public_site")) return { open: true as const, tasks: [] };
  const taskIds = await listGrantingTaskIdsForScope(communityId, "public_site", null);
  if (taskIds.length === 0) return { open: false as const, tasks: [] };
  const [rows, holders] = await Promise.all([
    db.select({ id: task.id, title: task.title }).from(task).where(inArray(task.id, taskIds)),
    listHoldersByTaskId(taskIds),
  ]);
  return {
    open: false as const,
    tasks: rows.map((t) => ({ id: t.id, title: t.title, holders: (holders.get(t.id) ?? []).map((h) => h.name) })),
  };
}

