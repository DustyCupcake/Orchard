"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireWriteMember } from "@/lib/api";
import {
  DocumentProblemsError,
  DraftConflictError,
  getDocument,
  publishDocument,
  resetToDefault,
  restoreVersion,
  saveDraft,
} from "@/lib/content-documents";
import { AppError } from "@/lib/errors";
import { PAGES_DOCUMENT, WORDING_PAGES } from "@/lib/voice/pages";
import type { SiteFormResult } from "../../public-site/actions";

// The joining pages' wording (community-voice plan §3.12, step O2). Saving a
// page's pieces hands its answer back to the form, as the site's and the
// voice's do; publishing, restoring and resetting redirect.

const text = (form: FormData, key: string) => String(form.get(key) ?? "").replace(/\r\n?/g, "\n").trim();

function changed() {
  revalidatePath("/settings");
  revalidatePath("/voice", "layout");
}

export async function savePageWordingAction(pageKey: string, form: FormData): Promise<SiteFormResult> {
  const page = WORDING_PAGES.find((p) => p.key === pageKey);
  if (!page) return { error: "There is no such page" };
  const actor = await requireWriteMember();
  // Only this page's pieces, so a save never touches another page's.
  const changes = Object.fromEntries(page.pieces.map((p) => [p.key, text(form, p.key)]));
  try {
    const { revision } = await saveDraft(actor, PAGES_DOCUMENT, { baseRevision: Number(text(form, "revision")), changes });
    changed();
    return { saved: true, revision };
  } catch (err) {
    if (err instanceof DocumentProblemsError) {
      return { error: "Nothing was saved. Fix what is listed and save again.", problems: err.problems };
    }
    if (err instanceof DraftConflictError) {
      return {
        error: err.message,
        conflict: {
          message: err.message,
          theirs: err.conflicts.map((c) => ({ label: c.label, text: typeof c.theirs === "string" && c.theirs ? c.theirs : "(left empty)" })),
        },
        revision: (await getDocument(actor, PAGES_DOCUMENT)).revision,
      };
    }
    if (err instanceof AppError) return { error: err.message };
    throw err;
  }
}

export async function publishPagesAction(form: FormData) {
  const actor = await requireWriteMember();
  try {
    await publishDocument(actor, PAGES_DOCUMENT, { revision: Number(text(form, "revision")), note: text(form, "note") });
  } catch (err) {
    const message = err instanceof AppError ? err.message : "The wording couldn't be published";
    redirect(`/voice/pages/publish?error=${encodeURIComponent(message)}`);
  }
  changed();
  redirect("/settings?tab=voice&notice=wording_published#pages");
}

export async function restorePagesAction(form: FormData) {
  const actor = await requireWriteMember();
  try {
    await restoreVersion(actor, PAGES_DOCUMENT, text(form, "versionId"));
  } catch (err) {
    const message = err instanceof AppError ? err.message : "That version couldn't be restored";
    redirect(`/voice/pages/versions?error=${encodeURIComponent(message)}`);
  }
  changed();
  redirect("/settings?tab=voice&notice=wording_restored#pages");
}

export async function resetPagesAction() {
  const actor = await requireWriteMember();
  try {
    await resetToDefault(actor, PAGES_DOCUMENT, { note: "Back to the standard wording" });
  } catch (err) {
    const message = err instanceof AppError ? err.message : "The wording couldn't be reset";
    redirect(`/voice/pages/versions?error=${encodeURIComponent(message)}`);
  }
  changed();
  redirect("/settings?tab=voice&notice=wording_reset#pages");
}
