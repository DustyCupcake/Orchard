import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { community, storedFile } from "@/db/schema";
import { defineDocument, type DocumentContent, type DocumentField } from "../content-documents/spec";
import { defaultTerms, TERMS } from "../content/placeholders";

// The community's look and voice (docs/plans/community-voice-plan.md §3.4–§3.6,
// step F3): one content document, `voice`, drafted and published by holders of
// the `voice` permission and by administrators (§3.8, §3.10, decided
// 2026-12-19 as Q9 and Q18). Each setting is its own field, so two people
// changing different settings don't collide.
//
// What reads it, and when:
// - the look (colours, logos) is applied to the community row when it is
//   published, which is what the app's layout, the sidebar and the manifest
//   have always read (`onPublished` below);
// - the sender name goes on every email at once (src/lib/mailer.ts);
// - the community's words fill `{term.…}` wherever text is rendered;
// - the font and the button shape are the public site's (public-site slice C)
//   and, with the colours and the logo, the emails' (step E2);
// - the public contact address is the public site's;
// - the signature, the contact line and the reply-to are the emails', from
//   step E1 on. They are kept here now so the voice is set in one place.

export const FONTS = [
  { key: "system", label: "The app's own", stack: "var(--font-body)" },
  { key: "humanist", label: "Friendly sans-serif", stack: '"Seravek", "Gill Sans Nova", Ubuntu, Calibri, "DejaVu Sans", source-sans-pro, sans-serif' },
  { key: "serif", label: "Book serif", stack: 'Charter, "Bitstream Charter", "Sitka Text", Cambria, Georgia, serif' },
  { key: "rounded", label: "Rounded", stack: 'ui-rounded, "Hiragino Maru Gothic ProN", Quicksand, Comfortaa, Manjari, "Arial Rounded MT", "Arial Rounded MT Bold", Calibri, source-sans-pro, sans-serif' },
] as const;
export type FontKey = (typeof FONTS)[number]["key"];

export const BUTTON_SHAPES = [
  { key: "rounded", label: "Slightly rounded", radius: "6px" },
  { key: "square", label: "Square", radius: "0" },
  { key: "pill", label: "Pill", radius: "999px" },
] as const;
export type ButtonShapeKey = (typeof BUTTON_SHAPES)[number]["key"];

export const DEFAULT_ACCENTS = { primary: "#3a6cd9", secondary: "#8a3fa8" } as const;

export type VoiceContent = {
  /** Null uses the design system's own accent. */
  colours: { primary: string | null; secondary: string | null };
  /** A stored file's id (an upload), or a web address carried over from before uploads. Null shows the name. */
  logos: { light: string | null; dark: string | null };
  font: FontKey;
  buttonShape: ButtonShapeKey;
  /** The name emails come from. Empty uses the community's name. */
  senderName: string;
  /** The sign-off under an email. Empty uses "— <sender name>". */
  signature: string;
  /** How to reach a person, under every email. */
  contactLine: string;
  /** The address anyone may write to: shown on the public site, and the default reply-to. */
  contactAddress: string;
  /** Where replies go, if not the contact address. */
  replyTo: string;
  /**
   * A page for people about to be interviewed: an extra page of the site by its
   * id (`page:<id>`, so a new address doesn't break it), a web address, or a
   * path on this site. Empty leaves it out. Read it through getInterviewInfo.
   */
  interviewInfoLink: string;
  /** The line before that link in the interview invitation. Empty uses a plain one. */
  interviewInfoNote: string;
  /** The community's own words for the terms the platform uses. */
  words: Record<string, string>;
};

export const LIMITS = { nameChars: 60, lineChars: 200, wordChars: 40, addressChars: 254 } as const;

const HEX = /^#[0-9a-fA-F]{6}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Deliberately plain: one @, something either side, a dot in the domain, no spaces.
const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;
const LINE_BREAK = /[\r\n\u2028\u2029]/;

export function emptyVoice(): VoiceContent {
  return {
    colours: { primary: null, secondary: null },
    logos: { light: null, dark: null },
    font: "system",
    buttonShape: "rounded",
    senderName: "",
    signature: "",
    contactLine: "",
    contactAddress: "",
    replyTo: "",
    interviewInfoLink: "",
    interviewInfoNote: "",
    words: defaultTerms(),
  };
}

type Problem = { line: number; message: string };
const ok: Problem[] = [];
const fail = (message: string): Problem[] => [{ line: 0, message }];

function isObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function line(label: string, max: number, extra?: (s: string) => string | null): DocumentField["validate"] {
  return (v) => {
    if (typeof v !== "string") return fail(`${label} must be text`);
    if (LINE_BREAK.test(v)) return fail(`${label} must be one line`);
    if (v.length > max) return fail(`${label} is longer than ${max} characters`);
    const more = extra?.(v);
    return more ? fail(more) : ok;
  };
}

function address(label: string): DocumentField["validate"] {
  return line(label, LIMITS.addressChars, (s) => (s === "" || EMAIL.test(s) ? null : `${label} isn't an email address`));
}

const PAGE_CHOICE = "page:";

/** How the voice names one of the site's extra pages. */
export function pageChoice(pageId: string): string {
  return `${PAGE_CHOICE}${pageId}`;
}

/** The extra page a stored link names, or null when it is an address. */
export function chosenPageId(link: string): string | null {
  const id = link.startsWith(PAGE_CHOICE) ? link.slice(PAGE_CHOICE.length) : "";
  return UUID.test(id) ? id : null;
}

export function isStoredLogo(value: string): boolean {
  return UUID.test(value);
}

const fields: Record<keyof VoiceContent, DocumentField> = {
  colours: {
    label: "Colours",
    validate: (v) => {
      if (!isObject(v)) return fail("The colours are missing");
      for (const [key, name] of [["primary", "The main colour"], ["secondary", "The second colour"]] as const) {
        const c = v[key];
        if (c !== null && (typeof c !== "string" || !HEX.test(c))) return fail(`${name} must be a colour like #3a6cd9`);
      }
      return ok;
    },
  },
  logos: {
    label: "Logos",
    validate: (v) => {
      if (!isObject(v)) return fail("The logos are missing");
      for (const [key, name] of [["light", "The light logo"], ["dark", "The dark logo"]] as const) {
        const l = v[key];
        if (l === null) continue;
        if (typeof l !== "string") return fail(`${name} isn't an image`);
        if (isStoredLogo(l)) continue;
        // http as well as https: a logo set under General before uploads may
        // be either, and publishing must not drop it.
        if (!/^https?:\/\/\S+$/.test(l)) return fail(`${name} must be uploaded, or a web address`);
      }
      return ok;
    },
  },
  font: {
    label: "Font",
    validate: (v) => (FONTS.some((f) => f.key === v) ? ok : fail("Choose one of the fonts")),
  },
  buttonShape: {
    label: "Button shape",
    validate: (v) => (BUTTON_SHAPES.some((b) => b.key === v) ? ok : fail("Choose one of the button shapes")),
  },
  senderName: {
    label: "Sender name",
    validate: line("The sender name", LIMITS.nameChars, (s) => (/[<>"]/.test(s) ? "The sender name can't contain < > or \"" : null)),
  },
  signature: { label: "Signature", validate: line("The signature", LIMITS.lineChars) },
  contactLine: { label: "Contact line", validate: line("The contact line", LIMITS.lineChars) },
  contactAddress: { label: "Contact address", validate: address("The contact address") },
  replyTo: { label: "Reply-to address", validate: address("The reply-to address") },
  interviewInfoLink: {
    label: "Before an interview, the page",
    validate: line("The page for before an interview", LIMITS.addressChars * 2, (s) =>
      s === "" || chosenPageId(s) || /^https?:\/\/\S+$/.test(s) || /^\/[^\s/][^\s]*$/.test(s) ? null : "The page for before an interview must be one of the site's extra pages, a web address, or a path on this site",
    ),
  },
  interviewInfoNote: { label: "Before an interview, the line", validate: line("The line before that page", LIMITS.lineChars) },
  words: {
    label: "The community's words",
    validate: (v) => {
      if (!isObject(v)) return fail("The words are missing");
      for (const [key, def] of TERMS) {
        const w = v[key];
        if (typeof w !== "string" || w.trim() === "") return fail(`The word for ${def.meaning} is empty`);
        if (LINE_BREAK.test(w) || w.length > LIMITS.wordChars) return fail(`The word for ${def.meaning} must be one short line`);
        if (/[{}]/.test(w)) return fail(`The word for ${def.meaning} can't contain { or }`);
      }
      return ok;
    },
  },
};

export const VOICE_FIELDS = Object.keys(fields) as (keyof VoiceContent)[];

/** Where a logo is served from: an upload's own address, or the carried-over URL. */
export function logoSrc(value: string | null): string | null {
  if (!value) return null;
  return isStoredLogo(value) ? `/api/files/${value}/full` : value;
}

/** A logo's full address for an email: an upload as PNG (src/lib/storage), since Outlook can't show the WebP we keep. */
export function emailLogoSrc(value: string | null, baseUrl: string): string | null {
  if (!value) return null;
  return isStoredLogo(value) ? `${baseUrl.replace(/\/+$/, "")}/api/files/${value}/email` : value;
}

export function storedLogoIds(content: Pick<VoiceContent, "logos">): string[] {
  return [content.logos.light, content.logos.dark].filter((l): l is string => Boolean(l && isStoredLogo(l)));
}

export const VOICE_DOCUMENT = defineDocument({
  key: "voice",
  label: "The look and voice",
  permission: "voice",
  adminsMayPublish: true,
  fields,
  defaultContent: () => emptyVoice() as unknown as DocumentContent,
  resettable: false,
  href: "/settings?tab=voice",
  // Drafting is for the people who publish (§3.10): with any member drafting,
  // a holder would have to read every change to the sender name before it
  // went on every email, which is the job the permission is for.
  mayDraft: async (actor) => {
    const { mayPublishDocument } = await import("../content-documents");
    return mayPublishDocument(actor, VOICE_DOCUMENT);
  },
  // Before the voice is first published, what is in effect is what was set
  // under General: those colours and logos are the first draft, so publishing
  // it untouched changes nothing.
  inEffect: async (communityId) => {
    const [row] = await db
      .select({ a: community.accentPrimary, b: community.accentSecondary, l: community.logoUrl, d: community.logoUrlDark })
      .from(community)
      .where(eq(community.id, communityId));
    const v = emptyVoice();
    if (row) {
      v.colours = { primary: row.a, secondary: row.b };
      v.logos = { light: carriedLogo(row.l), dark: carriedLogo(row.d) };
    }
    return v as unknown as DocumentContent;
  },
  // The look is read from the community row by the layout, the sidebar and the
  // manifest, as it always was; publishing writes it there, and makes the
  // published logos public so the login page and an email can show them.
  onPublished: async (tx, communityId, content) => {
    const v = content as unknown as VoiceContent;
    await tx
      .update(community)
      .set({
        accentPrimary: v.colours.primary,
        accentSecondary: v.colours.secondary,
        logoUrl: logoSrc(v.logos.light),
        logoUrlDark: logoSrc(v.logos.dark),
      })
      .where(eq(community.id, communityId));
    const ids = storedLogoIds(v);
    if (ids.length > 0) {
      await tx
        .update(storedFile)
        .set({ visibility: "public" })
        .where(and(eq(storedFile.communityId, communityId), inArray(storedFile.id, ids)));
    }
  },
});

/** A logo column as the draft holds it: an upload's address back to its id, an outside https address as itself. */
function carriedLogo(url: string | null): string | null {
  if (!url) return null;
  const stored = url.match(/^\/api\/files\/([0-9a-f-]{36})\/full$/i);
  if (stored) return stored[1];
  return /^https?:\/\//.test(url) ? url : null;
}
