import { cache } from "react";
import { getPublishedContent } from "../content-documents";
import { defineDocument, textField, type DocumentField } from "../content-documents/spec";
import { getField } from "../content/fields";

// The community's own words on the pages a person sees before they are a
// member (docs/plans/community-voice-plan.md §3.12, step O2): one content
// document, `pages`, with a field for each piece. Each piece has a default
// here, as an email will (§4.2), and the community may publish its own over
// it. Anyone drafts; a holder of `email_wording` ("Wording") publishes, the
// emails' rule (decision 17). The login and member-invite pages are not here
// on purpose: what they say is part of telling a person they are genuine.

export const PAGES_KEY = "pages";

export type PagesWording = {
  applyIntro: string;
  applyClosed: string;
  applyThanks: string;
  inquiryIntro: string;
  inquiryThanks: string;
  inviteIntro: string;
  supportIntro: string;
  pairIntro: string;
};
export type PiecesKey = keyof PagesWording;

/** The pages, in order, each with its pieces: what the Settings list and the edit screens show. */
export const WORDING_PAGES = [
  {
    key: "apply",
    label: "Applying",
    path: "/apply",
    pieces: [
      { key: "applyIntro", label: "Introduction", hint: "Above the application form, under the heading." },
      { key: "applyClosed", label: "While applications are closed", hint: "In place of the form when the community isn't taking applications." },
      { key: "applyThanks", label: "Thanks", hint: "On the applicant's own page, once their application is sent." },
    ],
  },
  {
    key: "inquiry",
    label: "Getting in touch",
    path: "/inquiry",
    pieces: [
      { key: "inquiryIntro", label: "Introduction", hint: "Above the message form." },
      { key: "inquiryThanks", label: "Thanks", hint: "Once the message is sent." },
    ],
  },
  {
    key: "invite",
    label: "An invitation",
    path: "/invite/…",
    pieces: [{ key: "inviteIntro", label: "Introduction", hint: "Under the heading, before they enter their email." }],
  },
  {
    key: "support",
    label: "Asking members who know them",
    path: "/support/…",
    pieces: [{ key: "supportIntro", label: "Introduction", hint: "After the line saying who asked, for the member reading it." }],
  },
  {
    key: "pair",
    label: "Applying together",
    path: "/pair/…",
    pieces: [{ key: "pairIntro", label: "Introduction", hint: "After the line saying who they are applying with." }],
  },
] as const satisfies readonly { key: string; label: string; path: string; pieces: readonly { key: PiecesKey; label: string; hint: string }[] }[];

export type WordingPageKey = (typeof WORDING_PAGES)[number]["key"];

/** The platform's own wording: what each piece says until the community publishes its own. */
export function defaultWording(): PagesWording {
  return {
    applyIntro: "",
    applyClosed: "{community} isn't taking applications right now. If you've been invited, use your invitation's link.",
    applyThanks: "Thank you, your application is in.",
    inquiryIntro: "Not ready to apply, or just have a question? Send us a message and someone will get back to you.",
    inquiryThanks: "Thanks, someone will be in touch.",
    inviteIntro: "You've been invited to join {community}.",
    supportIntro: "",
    pairIntro: "",
  };
}

const MAX_CHARS = 2000;

function piece(label: string): DocumentField {
  const text = textField(getField("page.text"), { label });
  return {
    label,
    validate(value) {
      const problems = text.validate(value);
      if (typeof value === "string" && value.length > MAX_CHARS) {
        problems.push({ line: 0, message: `${label} is longer than ${MAX_CHARS} characters` });
      }
      return problems;
    },
  };
}

const fields = Object.fromEntries(
  WORDING_PAGES.flatMap((p) => p.pieces.map((x) => [x.key, piece(`${p.label}: ${x.label.toLowerCase()}`)])),
) as Record<PiecesKey, DocumentField>;

export const PAGES_DOCUMENT = defineDocument({
  key: PAGES_KEY,
  label: "The wording of the joining pages",
  permission: "email_wording",
  fields,
  defaultContent: () => defaultWording(),
  // The platform's wording is always there to go back to.
  resettable: true,
  href: "/settings?tab=voice#pages",
});

/**
 * What each piece says now: the published wording, else the default. A piece
 * left empty shows nothing, except the closed text and the thanks, which a
 * page can't do without: those fall back to the default.
 */
export const getPagesWording = cache(async (communityId: string): Promise<PagesWording> => {
  const published = (await getPublishedContent(communityId, PAGES_DOCUMENT)) as Partial<PagesWording> | null;
  const defaults = defaultWording();
  const merged = { ...defaults, ...(published ?? {}) } as PagesWording;
  for (const key of ["applyClosed", "applyThanks", "inquiryThanks"] as const) {
    if (!merged[key].trim()) merged[key] = defaults[key];
  }
  return merged;
});
