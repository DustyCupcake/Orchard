import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { community, storedFile } from "@/db/schema";
import { getField } from "../content/fields";
import { isSafeHref, parseContent } from "../content/parse";
import { defineDocument, sameContent, type DocumentField } from "../content-documents/spec";
import { isModuleEnabled } from "../modules";

// The public site's content (docs/plans/public-site-plan.md §4), as one content
// document, `site` (community-voice plan §3.10). A fixed template: six home
// sections in a set order, each of which can be hidden without losing what is
// in it, and a few extra pages. Each section is one field of the document, so
// two people editing different sections never clash; the extra pages are one
// field, and a page's edit screen checks that page alone (src/lib/public-site/index.ts).

export const SITE_KEY = "site";

export type SiteImage = string; // a stored_file id, purpose public_site

export type IntroSection = { hidden: boolean; title: string; tagline: string; coverImageId: SiteImage | null };
export type AboutSection = { hidden: boolean; text: string; imageId: SiteImage | null };
export type Photo = { fileId: SiteImage; alt: string; caption: string };
export type PhotosSection = { hidden: boolean; items: Photo[] };
export type FaqItem = { question: string; answer: string };
export type FaqSection = { hidden: boolean; items: FaqItem[] };
export type GetInvolvedSection = { hidden: boolean; text: string; closedText: string };
export type ContactLink = { label: string; url: string };
export type ContactSection = { hidden: boolean; text: string; links: ContactLink[] };
export type ExtraPage = { id: string; slug: string; title: string; text: string };

export type SiteContent = {
  intro: IntroSection;
  about: AboutSection;
  photos: PhotosSection;
  faq: FaqSection;
  getInvolved: GetInvolvedSection;
  contact: ContactSection;
  pages: ExtraPage[];
};

export type SiteSectionKey = Exclude<keyof SiteContent, "pages">;

/** The home sections, in the order the page shows them, with what an editor calls each. */
export const SITE_SECTIONS: readonly { key: SiteSectionKey; label: string; hint: string }[] = [
  { key: "intro", label: "Introduction", hint: "The top of the page: the community's name, a line about it, and a cover photo." },
  { key: "about", label: "About", hint: "Who the community is and what it does." },
  { key: "photos", label: "Photos", hint: "Up to 12, each with a description for people who can't see it." },
  { key: "faq", label: "Questions", hint: "Questions people ask, with their answers." },
  { key: "getInvolved", label: "Get involved", hint: "How to join. The open ways to apply are listed under it." },
  { key: "contact", label: "Contact", hint: "How to reach the community, and links to its other places online." },
];

export const LIMITS = {
  photos: 12,
  faq: 40,
  links: 6,
  pages: 10,
  lineChars: 200,
  altChars: 300,
  textChars: 6000,
  pageChars: 20000,
  labelChars: 60,
} as const;

export const PAGE_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function emptySite(): SiteContent {
  return {
    intro: { hidden: false, title: "", tagline: "", coverImageId: null },
    about: { hidden: false, text: "", imageId: null },
    photos: { hidden: false, items: [] },
    faq: { hidden: false, items: [] },
    getInvolved: { hidden: false, text: "", closedText: "" },
    contact: { hidden: false, text: "", links: [] },
    pages: [],
  };
}

// ───────────────────────────── validation ─────────────────────────────

type Problem = { line: number; message: string };

/** Problems found while checking one value, each said about where it is ("Photo 2's description"). */
class Checker {
  problems: Problem[] = [];

  shape(ok: boolean, message: string): boolean {
    if (!ok) this.problems.push({ line: 0, message });
    return ok;
  }

  text(
    value: unknown,
    field: "site.line" | "site.section" | "site.page",
    where: string,
    opts: { required?: boolean; max: number },
  ) {
    if (typeof value !== "string") {
      this.problems.push({ line: 0, message: `${where} should be text` });
      return;
    }
    if (opts.required && value.trim() === "") this.problems.push({ line: 0, message: `${where} is empty` });
    if (value.length > opts.max) {
      this.problems.push({ line: 0, message: `${where} is too long: keep it under ${opts.max.toLocaleString("en")} characters` });
    }
    for (const p of parseContent(value, getField(field)).problems) {
      this.problems.push({ line: p.line, message: `${where}: ${p.message}` });
    }
  }

  image(value: unknown, where: string, required = false) {
    if (value === null && !required) return;
    if (typeof value !== "string" || !UUID.test(value)) this.problems.push({ line: 0, message: `${where} isn't an uploaded image` });
  }

  hidden(value: Record<string, unknown>) {
    this.shape(typeof value.hidden === "boolean", "Whether it is hidden is missing");
  }

  list(value: unknown, where: string, max: number): unknown[] | null {
    if (!Array.isArray(value)) {
      this.problems.push({ line: 0, message: `${where} should be a list` });
      return null;
    }
    if (value.length > max) this.problems.push({ line: 0, message: `There can be at most ${max} ${where.toLowerCase()}` });
    return value;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function sectionField(label: string, check: (v: Record<string, unknown>, c: Checker) => void): DocumentField {
  return {
    label,
    validate(value) {
      const c = new Checker();
      const v = asRecord(value);
      if (!c.shape(v !== null, `${label} is missing`)) return c.problems;
      c.hidden(v!);
      check(v!, c);
      return c.problems;
    },
  };
}

const intro = sectionField("Introduction", (v, c) => {
  c.text(v.title, "site.line", "The title", { max: LIMITS.lineChars });
  c.text(v.tagline, "site.line", "The line under it", { max: LIMITS.lineChars });
  c.image(v.coverImageId, "The cover photo");
});

const about = sectionField("About", (v, c) => {
  c.text(v.text, "site.section", "The text", { max: LIMITS.textChars });
  c.image(v.imageId, "The photo");
});

const photos = sectionField("Photos", (v, c) => {
  const items = c.list(v.items, "Photos", LIMITS.photos);
  items?.forEach((raw, i) => {
    const item = asRecord(raw);
    const where = `Photo ${i + 1}`;
    if (!c.shape(item !== null, `${where} is missing`)) return;
    c.image(item!.fileId, where, true);
    c.text(item!.alt, "site.line", `${where}'s description`, { required: true, max: LIMITS.altChars });
    c.text(item!.caption, "site.line", `${where}'s caption`, { max: LIMITS.altChars });
  });
});

const faq = sectionField("Questions", (v, c) => {
  const items = c.list(v.items, "Questions", LIMITS.faq);
  items?.forEach((raw, i) => {
    const item = asRecord(raw);
    const where = `Question ${i + 1}`;
    if (!c.shape(item !== null, `${where} is missing`)) return;
    c.text(item!.question, "site.line", where, { required: true, max: LIMITS.altChars });
    c.text(item!.answer, "site.section", `${where}'s answer`, { required: true, max: LIMITS.textChars });
  });
});

const getInvolved = sectionField("Get involved", (v, c) => {
  c.text(v.text, "site.section", "The text", { max: LIMITS.textChars });
  c.text(v.closedText, "site.section", "The text while applications are closed", { max: LIMITS.textChars });
});

const contact = sectionField("Contact", (v, c) => {
  c.text(v.text, "site.section", "The text", { max: LIMITS.textChars });
  const links = c.list(v.links, "Links", LIMITS.links);
  links?.forEach((raw, i) => {
    const link = asRecord(raw);
    const where = `Link ${i + 1}`;
    if (!c.shape(link !== null, `${where} is missing`)) return;
    if (typeof link!.label !== "string" || link!.label.trim() === "") c.problems.push({ line: 0, message: `${where} has no name` });
    else if (link!.label.length > LIMITS.labelChars) c.problems.push({ line: 0, message: `${where}'s name is too long` });
    const url = link!.url;
    if (typeof url !== "string" || !isSafeHref(url) || url.startsWith("/")) {
      c.problems.push({ line: 0, message: `${where} needs a web address starting https://, or a mailto: address` });
    }
  });
});

const pages: DocumentField = {
  label: "Extra pages",
  validate(value) {
    const c = new Checker();
    const list = c.list(value, "Extra pages", LIMITS.pages);
    const slugs = new Set<string>();
    const ids = new Set<string>();
    list?.forEach((raw, i) => {
      const page = asRecord(raw);
      const where = `Page ${i + 1}`;
      if (!c.shape(page !== null, `${where} is missing`)) return;
      if (typeof page!.id !== "string" || !UUID.test(page!.id) || ids.has(page!.id)) {
        c.problems.push({ line: 0, message: `${where} has no id of its own` });
      } else ids.add(page!.id);
      const name = typeof page!.title === "string" && page!.title ? `“${page!.title}”` : where;
      c.text(page!.title, "site.line", `${name}'s title`, { required: true, max: LIMITS.lineChars });
      c.text(page!.text, "site.page", name, { max: LIMITS.pageChars });
      if (typeof page!.slug !== "string" || !PAGE_SLUG.test(page!.slug)) {
        c.problems.push({ line: 0, message: `${name}'s address can only use lowercase letters, digits and hyphens` });
      } else if (slugs.has(page!.slug)) {
        c.problems.push({ line: 0, message: `Two pages have the address “${page!.slug}”` });
      } else slugs.add(page!.slug);
    });
    return c.problems;
  },
};

// ───────────────────────────── the document ─────────────────────────────

export const SITE_DOCUMENT = defineDocument({
  key: SITE_KEY,
  label: "The public site",
  permission: "public_site",
  fields: { intro, about, photos, faq, getInvolved, contact, pages },
  defaultContent: () => emptySite(),
  // The site has no built-in wording to go back to.
  resettable: false,
  href: "/settings?tab=voice",
  // Any member, while the module is on (§6).
  mayDraft: async (actor) => {
    const [row] = await db.select({ modulesEnabled: community.modulesEnabled }).from(community).where(eq(community.id, actor.communityId));
    return Boolean(row) && isModuleEnabled(row, "public_site");
  },
  // A published photo becomes public (slice C, §5.3): anyone can then load
  // it, so the live site can show it. A photo only in the draft stays
  // members-only until it is published. Making the photos of a version
  // public before the site is live costs nothing: an id can't be guessed.
  onPublished: async (tx, communityId, content) => {
    await makeSiteFilesPublic(tx, communityId, content);
  },
});

/** Makes every file a site content names public. */
export async function makeSiteFilesPublic(tx: Pick<typeof db, "update">, communityId: string, content: Record<string, unknown>) {
  const ids = siteFileIds(content);
  if (ids.length === 0) return;
  await tx
    .update(storedFile)
    .set({ visibility: "public" })
    .where(and(eq(storedFile.communityId, communityId), inArray(storedFile.id, ids)));
}

/** Every stored file a site content names, in order of appearance. */
export function siteFileIds(content: Partial<SiteContent> | Record<string, unknown>): string[] {
  const c = content as Partial<SiteContent>;
  const ids = [
    c.intro?.coverImageId ?? null,
    c.about?.imageId ?? null,
    ...(Array.isArray(c.photos?.items) ? c.photos.items.map((p) => p?.fileId ?? null) : []),
  ];
  return ids.filter((id): id is string => typeof id === "string");
}

/** The content with a file removed wherever it appears: a photo leaves the list, a cover or about image is cleared. */
export function withoutFile(content: Record<string, unknown>, fileId: string): Record<string, unknown> {
  const c = structuredClone(content) as Partial<SiteContent>;
  if (c.intro?.coverImageId === fileId) c.intro.coverImageId = null;
  if (c.about?.imageId === fileId) c.about.imageId = null;
  if (c.photos && Array.isArray(c.photos.items)) c.photos.items = c.photos.items.filter((p) => p?.fileId !== fileId);
  return c as Record<string, unknown>;
}

/** What differs between two contents, as the editor names it: "About", "Extra pages". */
export function changedParts(draft: SiteContent, live: SiteContent | null): string[] {
  const base = live ?? emptySite();
  const parts = SITE_SECTIONS.filter((s) => !sameContent(draft[s.key], base[s.key])).map((s) => s.label);
  if (!sameContent(draft.pages, base.pages)) parts.push("Extra pages");
  return parts;
}
