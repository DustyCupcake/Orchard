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
  // What the platform's own emails mention (docs/plans/community-voice-plan.md
  // §4.1), each filled in by the code that sends the email. None is public.
  { key: "address", type: "text", meaning: "the email address", sample: "dana@example.org", public: false },
  { key: "login_link", type: "link", meaning: "their link to log in", sample: "https://example.org/login", public: false },
  { key: "verify_link", type: "link", meaning: "the link that confirms the address", sample: "https://example.org/profile/contact?verify=…", public: false },
  { key: "page_link", type: "link", meaning: "their own page, private to them", sample: "https://example.org/admission/their-own-link", public: false },
  { key: "dashboard_link", type: "link", meaning: "their dashboard", sample: "https://example.org/dashboard", public: false },
  { key: "task", type: "text", meaning: "the task’s title", sample: "Kitchen lead", public: false },
  { key: "task_link", type: "link", meaning: "the task’s page", sample: "https://example.org/tasks/…", public: false },
  { key: "nominator", type: "text", meaning: "who asked them", sample: "Sam", public: false },
  { key: "note", type: "text", meaning: "what the asker wrote, if anything", sample: "You’d be great at this", public: false },
  { key: "response_window", type: "text", meaning: "how long they have to answer", sample: "3 days", public: false },
  { key: "accept_link", type: "link", meaning: "the one-click yes", sample: "https://example.org/respond/…", public: false },
  { key: "decline_link", type: "link", meaning: "the one-click no", sample: "https://example.org/respond/…", public: false },
  { key: "not_now_link", type: "link", meaning: "the one-click not now", sample: "https://example.org/respond/…", public: false },
  { key: "due_date", type: "text", meaning: "when the confirmation is due", sample: "12 January", public: false },
  { key: "waiting", type: "text", meaning: "how much is waiting, and what", sample: "2 programme proposals", public: false },
  { key: "reason", type: "text", meaning: "why the task was flagged", sample: "Deposit was due 12 January", public: false },
  { key: "list_link", type: "link", meaning: "the page with what is waiting", sample: "https://example.org/schedule", public: false },
  { key: "asker", type: "text", meaning: "the member who asked", sample: "Sam", public: false },
  { key: "support_link", type: "link", meaning: "the link to vouch for them", sample: "https://example.org/support/…", public: false },
  { key: "accompanier", type: "text", meaning: "the member accompanying them", sample: "Sam", public: false },
  { key: "event", type: "text", meaning: "the event’s name", sample: "Summer camp", public: false },
  { key: "event_dates", type: "text", meaning: "the event’s dates in brackets, or nothing when it has none", sample: " (12–14 June)", public: false },
  { key: "event_link", type: "link", meaning: "the event’s page", sample: "https://example.org/getting-started/event/…", public: false },
  { key: "when", type: "text", meaning: "the date and time", sample: "Tuesday 12 January, 18:00", public: false },
  { key: "info_page_link", type: "link", meaning: "the page the community wrote for people about to be interviewed", sample: "https://example.org/info/before-your-interview", public: false },
  { key: "info_note", type: "text", meaning: "the community's line introducing that page", sample: "What to expect, and who you'll meet:", public: false },
  { key: "companions", type: "text", meaning: "who they asked to come with them", sample: "Ana and Bo", public: false },
  { key: "wanted", type: "text", meaning: "what is being asked of them", sample: "an application", public: false },
  { key: "pause_end", type: "text", meaning: "the day the pause ends", sample: "2027-01-12", public: false },
  { key: "subject", type: "text", meaning: "the subject as written", sample: "Bring a jumper", public: false },
  { key: "message", type: "text", meaning: "the message as written", sample: "It gets cold.", public: false },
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
