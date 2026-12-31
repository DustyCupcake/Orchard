"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireWriteMember } from "@/lib/api";
import {
  DocumentProblemsError,
  DraftConflictError,
  getDocument,
  publishDocument,
  restoreVersion,
  saveDraft,
} from "@/lib/content-documents";
import { AppError } from "@/lib/errors";
import { NOTICE_SECTIONS, PRIVACY_DOCUMENT, suggestedNoticeFor } from "@/lib/privacy";
import type { SiteFormResult } from "../../public-site/actions";

// The privacy notice (docs/plans/data-privacy-plan.md §4). Saving a section
// hands its answer back to the form, as the joining pages' does; the rest
// redirect.

const text = (form: FormData, key: string) => String(form.get(key) ?? "").replace(/\r\n?/g, "\n").trim();

function changed() {
  revalidatePath("/settings");
  revalidatePath("/voice", "layout");
  revalidatePath("/privacy");
}

export async function savePrivacySectionAction(sectionKey: string, form: FormData): Promise<SiteFormResult> {
  const section = NOTICE_SECTIONS.find((s) => s.key === sectionKey);
  if (!section) return { error: "There is no such section" };
  const actor = await requireWriteMember();
  try {
    const { revision } = await saveDraft(actor, PRIVACY_DOCUMENT, {
      baseRevision: Number(text(form, "revision")),
      changes: { [section.key]: text(form, section.key) },
    });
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
        revision: (await getDocument(actor, PRIVACY_DOCUMENT)).revision,
      };
    }
    if (err instanceof AppError) return { error: err.message };
    throw err;
  }
}

/** Put Orchard's own text for one section back into the draft. */
export async function replaceWithSuggestedAction(form: FormData) {
  const section = NOTICE_SECTIONS.find((s) => s.key === text(form, "section"));
  if (!section) redirect("/settings?tab=voice#privacy");
  const actor = await requireWriteMember();
  try {
    const suggested = await suggestedNoticeFor(actor.communityId);
    await saveDraft(actor, PRIVACY_DOCUMENT, {
      baseRevision: Number(text(form, "revision")),
      changes: { [section.key]: suggested[section.key] },
    });
  } catch (err) {
    const message = err instanceof AppError ? err.message : "The section couldn't be replaced";
    redirect(`/voice/privacy/${section.key}?error=${encodeURIComponent(message)}`);
  }
  changed();
  redirect("/settings?tab=voice&notice=privacy_section_replaced#privacy");
}

export async function publishPrivacyAction(form: FormData) {
  const actor = await requireWriteMember();
  try {
    await publishDocument(actor, PRIVACY_DOCUMENT, { revision: Number(text(form, "revision")), note: text(form, "note") });
  } catch (err) {
    const message = err instanceof AppError ? err.message : "The privacy notice couldn't be published";
    redirect(`/voice/privacy/publish?error=${encodeURIComponent(message)}`);
  }
  changed();
  redirect(`/settings?tab=voice&notice=${text(form, "unchanged") ? "privacy_kept" : "privacy_published"}#privacy`);
}

export async function restorePrivacyAction(form: FormData) {
  const actor = await requireWriteMember();
  try {
    await restoreVersion(actor, PRIVACY_DOCUMENT, text(form, "versionId"));
  } catch (err) {
    const message = err instanceof AppError ? err.message : "That version couldn't be restored";
    redirect(`/voice/privacy/versions?error=${encodeURIComponent(message)}`);
  }
  changed();
  redirect("/settings?tab=voice&notice=privacy_restored#privacy");
}
