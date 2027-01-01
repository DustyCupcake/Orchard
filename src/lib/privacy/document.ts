import { defineDocument, textField, type DocumentField, type DocumentProblem } from "../content-documents/spec";
import { getField } from "../content/fields";
import { NO_FACTS, suggestedNotice } from "./template";

// The privacy notice (docs/plans/data-privacy-plan.md §4): one content
// document, `privacy`, with a field for each section. Any member drafts, and
// only administrators publish (Q1, decided 2026-12-20): what the community
// says it does with people's data is its own decision, not a wording job.
//
// Orchard writes a first version from how the install is set up, and leaves a
// blank wherever only the community knows the answer. A blank may be saved but
// not published.

export const PRIVACY_KEY = "privacy";

export const NOTICE_SECTIONS = [
  { key: "who", label: "Who we are", hint: "Who is responsible for people's data, and how to reach them." },
  { key: "what", label: "What we keep, and why", hint: "Each kind of data, what it is for, and the legal basis for keeping it." },
  { key: "sharing", label: "Who else handles it", hint: "Everyone the data reaches: members, and the companies that run the server, the email and the sign-in." },
  { key: "retention", label: "How long we keep it", hint: "Say only what really happens. Orchard's suggested text names what it deletes by itself, and after how long." },
  { key: "rights", label: "Your rights", hint: "What people can ask for, how to ask, and where to complain." },
] as const;

export type NoticeSectionKey = (typeof NOTICE_SECTIONS)[number]["key"];
export type PrivacyNotice = Record<NoticeSectionKey, string>;

/** A part only the community can write: `[fill in: your registered address]`. */
const BLANK = /(?<!\\)\[\s*fill in\b[^\]]*\]?/gi;

export function blanksIn(text: string): { line: number; blank: string }[] {
  return text.split("\n").flatMap((l, i) => [...l.matchAll(BLANK)].map((m) => ({ line: i + 1, blank: m[0] })));
}

const MAX_CHARS = 20_000;

function section(label: string): DocumentField {
  const text = textField(getField("privacy.section"), { label });
  return {
    label,
    validate(value) {
      const problems = text.validate(value);
      if (typeof value === "string" && value.length > MAX_CHARS) {
        problems.push({ line: 0, message: `Keep it under ${MAX_CHARS.toLocaleString("en")} characters` });
      }
      return problems;
    },
  };
}

export const PRIVACY_DOCUMENT = defineDocument({
  key: PRIVACY_KEY,
  label: "The privacy notice",
  permission: null,
  adminsMayPublish: true,
  fields: Object.fromEntries(NOTICE_SECTIONS.map((s) => [s.key, section(s.label)])) as Record<NoticeSectionKey, DocumentField>,
  defaultContent: () => suggestedNotice(NO_FACTS),
  // Orchard's text has blanks in it, so it can never be what goes out.
  resettable: false,
  href: "/settings?tab=voice#privacy",
  inEffect: async (communityId) => (await import("./facts")).suggestedNoticeFor(communityId),
  suggested: async (communityId) => (await import("./facts")).suggestedNoticeFor(communityId),
  publishProblems(content) {
    const problems: DocumentProblem[] = [];
    for (const s of NOTICE_SECTIONS) {
      const text = String(content[s.key] ?? "");
      if (!text.trim()) problems.push({ field: s.key, label: s.label, line: 0, message: "This section is empty" });
      for (const b of blanksIn(text)) {
        problems.push({ field: s.key, label: s.label, line: b.line, message: `Still to fill in: ${b.blank.replace(/^\[\s*fill in\s*:?\s*|\]$/gi, "") || "a blank"}` });
      }
    }
    return problems;
  },
});
