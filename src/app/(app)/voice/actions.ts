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
import { TERMS } from "@/lib/content/placeholders";
import { getVoiceDocument, saveVoiceSettings, VOICE_DOCUMENT } from "@/lib/voice";
import { describeInfoLink } from "@/lib/public-site/info-page";
import type { ButtonShapeKey, FontKey, VoiceContent } from "@/lib/voice/document";
import type { SiteFormResult } from "../public-site/actions";

// The look and voice's screens (community-voice plan §3.11, step F3). Saving
// hands its answer back to the form, as the public site's does, so a refused
// save keeps what was typed; publishing and restoring redirect.

export type VoiceGroup = "look" | "sender" | "words";

const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

/** The settings a group's form sends, and nothing else, so a save never touches another screen's. */
function readGroup(group: VoiceGroup, form: FormData): Partial<VoiceContent> {
  switch (group) {
    case "look": {
      const colour = (key: string) => (form.get(`${key}Default`) === "on" ? null : text(form, key) || null);
      const logo = (key: string) => text(form, key) || null;
      return {
        colours: { primary: colour("primary"), secondary: colour("secondary") },
        logos: { light: logo("logoLight"), dark: logo("logoDark") },
        font: text(form, "font") as FontKey,
        buttonShape: text(form, "buttonShape") as ButtonShapeKey,
      };
    }
    case "sender":
      return {
        senderName: text(form, "senderName"),
        signature: text(form, "signature"),
        contactLine: text(form, "contactLine"),
        contactAddress: text(form, "contactAddress"),
        replyTo: text(form, "replyTo"),
        interviewInfoLink: text(form, "interviewInfoPage") === "other" ? text(form, "interviewInfoLink") : text(form, "interviewInfoPage"),
        interviewInfoNote: text(form, "interviewInfoNote"),
      };
    case "words":
      return { words: Object.fromEntries([...TERMS.keys()].map((k) => [k, text(form, `word.${k}`)])) };
  }
}

function describeTheirs(label: string, value: unknown): { label: string; text: string }[] {
  if (value === null || value === "") return [{ label, text: "(left empty)" }];
  if (typeof value === "string") return [{ label, text: value }];
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).map(([k, v]) => ({
      label: `${label}, ${k}`,
      text: v === null || v === "" ? "(left empty)" : String(v),
    }));
  }
  return [{ label, text: String(value) }];
}

function changed() {
  revalidatePath("/settings");
  revalidatePath("/voice", "layout");
}

export async function saveVoiceAction(group: VoiceGroup, form: FormData): Promise<SiteFormResult> {
  if (!["look", "sender", "words"].includes(group)) return { error: "There is no such part of the voice" };
  const actor = await requireWriteMember();
  try {
    const { revision } = await saveVoiceSettings(actor, readGroup(group, form), Number(text(form, "revision")));
    changed();
    return { saved: true, revision };
  } catch (err) {
    if (err instanceof DocumentProblemsError) {
      return { error: "Nothing was saved. Fix what is listed and save again.", problems: err.problems };
    }
    if (err instanceof DraftConflictError) {
      const theirs = await Promise.all(
        err.conflicts.map(async (c) =>
          // A chosen page is stored by its id: show its title.
          describeTheirs(c.label, c.field === "interviewInfoLink" && c.theirs ? (await describeInfoLink(actor, String(c.theirs))).text : c.theirs),
        ),
      );
      return {
        error: err.message,
        conflict: { message: err.message, theirs: theirs.flat() },
        revision: (await getVoiceDocument(actor)).revision,
      };
    }
    if (err instanceof AppError) return { error: err.message };
    throw err;
  }
}

export async function publishVoiceAction(form: FormData) {
  const actor = await requireWriteMember();
  try {
    await publishDocument(actor, VOICE_DOCUMENT, { revision: Number(text(form, "revision")), note: text(form, "note") });
  } catch (err) {
    const message = err instanceof AppError ? err.message : "The look and voice couldn't be published";
    redirect(`/voice/publish?error=${encodeURIComponent(message)}`);
  }
  changed();
  // The colours and logo are in the root layout, which every page shares.
  revalidatePath("/", "layout");
  redirect("/settings?tab=voice&notice=voice_published");
}

export async function restoreVoiceAction(form: FormData) {
  const actor = await requireWriteMember();
  try {
    await restoreVersion(actor, VOICE_DOCUMENT, text(form, "versionId"));
  } catch (err) {
    const message = err instanceof AppError ? err.message : "That version couldn't be restored";
    redirect(`/voice/versions?error=${encodeURIComponent(message)}`);
  }
  changed();
  redirect("/settings?tab=voice&notice=voice_restored");
}
