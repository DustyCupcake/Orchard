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
  type DocumentContent,
  type DocumentSpec,
} from "@/lib/content-documents";
import { AppError } from "@/lib/errors";
import { emailDocument, sendTestEmailWording } from "@/lib/voice/emails";
import type { SiteFormResult } from "../../public-site/actions";

// Rewording one of the platform's emails (community-voice plan §4.2, step E3).
// Saving and the test send answer the form, so what was typed is never lost;
// publishing, restoring and resetting redirect, as for the joining pages.

const text = (form: FormData, key: string) => String(form.get(key) ?? "").replace(/\r\n?/g, "\n").trim();

function specOf(kind: string): DocumentSpec {
  const spec = emailDocument(kind);
  if (!spec) throw new AppError("The wording of that email can't be changed", 404);
  return spec;
}

/** What was typed, for exactly the fields this email has. */
function typed(spec: DocumentSpec, form: FormData): DocumentContent {
  return Object.fromEntries(Object.keys(spec.fields).map((f) => [f, text(form, f)]));
}

function changed() {
  revalidatePath("/settings");
  revalidatePath("/dashboard");
  revalidatePath("/voice", "layout");
}

export async function saveEmailWordingAction(kind: string, form: FormData): Promise<SiteFormResult> {
  const actor = await requireWriteMember();
  try {
    const spec = specOf(kind);
    try {
      const { revision } = await saveDraft(actor, spec, { baseRevision: Number(text(form, "revision")), changes: typed(spec, form) });
      changed();
      return { saved: true, revision };
    } catch (err) {
      if (!(err instanceof DraftConflictError)) throw err;
      return {
        error: err.message,
        conflict: { message: err.message, theirs: err.conflicts.map((c) => ({ label: c.label, text: String(c.theirs) })) },
        revision: (await getDocument(actor, spec)).revision,
      };
    }
  } catch (err) {
    if (err instanceof DocumentProblemsError) {
      return { error: "Nothing was saved. Fix what is listed and save again.", problems: err.problems };
    }
    if (err instanceof AppError) return { error: err.message };
    throw err;
  }
}

export type TestResult = { error: string } | { tested: string; logged: boolean };

export async function testEmailWordingAction(kind: string, sections: string[], form: FormData): Promise<TestResult> {
  const actor = await requireWriteMember();
  try {
    const { to, outcome } = await sendTestEmailWording(actor, kind, typed(specOf(kind), form), sections);
    return { tested: to, logged: outcome === "logged" };
  } catch (err) {
    if (err instanceof AppError) return { error: err.message };
    throw err;
  }
}

/** Run a publisher's step, then go to the list with its notice, or back to `from` with what went wrong. */
async function step(kind: string, from: string, notice: string, failed: string, run: (spec: DocumentSpec) => Promise<unknown>) {
  try {
    await run(specOf(kind));
  } catch (err) {
    if (!(err instanceof AppError)) console.error("[email wording]", err);
    redirect(`/voice/emails/${encodeURIComponent(kind)}${from}?error=${encodeURIComponent(err instanceof AppError ? err.message : failed)}`);
  }
  changed();
  redirect(`/settings?tab=voice&notice=${notice}#emails`);
}

export async function publishEmailWordingAction(kind: string, form: FormData) {
  const actor = await requireWriteMember();
  await step(kind, "/publish", "email_published", "The wording couldn't be published", (spec) =>
    publishDocument(actor, spec, { revision: Number(text(form, "revision")), note: text(form, "note") }),
  );
}

/** The standard wording changed, and the community's stays: recorded as a version, so the notice goes away. */
export async function keepEmailWordingAction(kind: string, form: FormData) {
  const actor = await requireWriteMember();
  await step(kind, "", "email_kept", "That couldn't be saved", (spec) =>
    publishDocument(actor, spec, { revision: Number(text(form, "revision")), note: "Kept when the standard wording changed" }),
  );
}

export async function restoreEmailWordingAction(kind: string, form: FormData) {
  const actor = await requireWriteMember();
  await step(kind, "/versions", "email_restored", "That version couldn't be restored", (spec) => restoreVersion(actor, spec, text(form, "versionId")));
}

export async function resetEmailWordingAction(kind: string) {
  const actor = await requireWriteMember();
  await step(kind, "/versions", "email_reset", "The wording couldn't be reset", (spec) =>
    resetToDefault(actor, spec, { note: "Back to the standard wording" }),
  );
}
