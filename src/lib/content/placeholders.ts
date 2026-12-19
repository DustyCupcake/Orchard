// What a written thing may mention: the placeholder registry
// (docs/plans/community-voice-plan.md §3.3) and the community's own words (§3.5).
//
// A placeholder is offered to a field by name (src/lib/content/fields.ts); the
// parser refuses one that isn't offered, so a field can only ask for what it is
// allowed to know. `public` marks the few that may appear on a public page: a
// placeholder added later is private unless someone says otherwise here.
//
// Pure data, imported by the editor in the browser as well as by the server.

export type PlaceholderType = "text" | "link";

export type PlaceholderDef = {
  key: string;
  type: PlaceholderType;
  // What it means, shown beside the field. A field may say it more precisely.
  meaning: string;
  // What a preview shows in its place.
  sample: string;
  public: boolean;
};

const DEFS = [
  { key: "community", type: "text", meaning: "the community’s name", sample: "Peach Please", public: true },
  { key: "name", type: "text", meaning: "the person’s name", sample: "Dana", public: false },
  { key: "writer", type: "text", meaning: "your name", sample: "Sam", public: false },
  {
    key: "link",
    type: "link",
    meaning: "their personal link",
    sample: "https://example.org/member-invite/their-own-link",
    public: false,
  },
] as const satisfies readonly PlaceholderDef[];

export type PlaceholderKey = (typeof DEFS)[number]["key"];

export const PLACEHOLDERS: ReadonlyMap<string, PlaceholderDef> = new Map(DEFS.map((d) => [d.key, d]));

// Names that used to mean something, so whoever types one is told what it is
// called now rather than just that it is unknown.
export const RENAMED_PLACEHOLDERS: ReadonlyMap<string, string> = new Map([["sender", "writer"]]);

// The community's own words (§3.5). F1 knows only the defaults; the community's
// choices arrive with the voice settings (F3).
export type TermDef = { key: string; meaning: string; default: string };

const TERM_DEFS = [
  { key: "interview", meaning: "the conversation before someone joins", default: "interview" },
  { key: "accompanier", meaning: "the member who accompanies a new one", default: "accompanier" },
  { key: "supporter", meaning: "a member who vouches for someone joining", default: "supporter" },
] as const satisfies readonly TermDef[];

export const TERMS: ReadonlyMap<string, TermDef> = new Map(TERM_DEFS.map((t) => [t.key, t]));

export function defaultTerms(): Record<string, string> {
  return Object.fromEntries(TERM_DEFS.map((t) => [t.key, t.default]));
}
