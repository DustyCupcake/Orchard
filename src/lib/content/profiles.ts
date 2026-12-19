// Field profiles (docs/plans/community-voice-plan.md §3.1): one parser, but not
// every construct everywhere. A field says which profile it uses; the parser
// refuses what the profile doesn't allow, and the editor's cheat-sheet is made
// from the same object, so it never lists something the field would refuse.

export type ProfileKey = "site_section" | "site_page" | "site_line" | "email" | "message" | "line";

export type Profile = {
  key: ProfileKey;
  // One line of text, no blocks at all: a subject, a tagline, a signature.
  singleLine: boolean;
  links: boolean;
  headings: readonly (2 | 3)[];
  lists: boolean;
  buttons: boolean;
  note: boolean;
  sections: boolean;
  // Only placeholders marked public may be offered (§3.3, principle 8).
  publicOnly: boolean;
};

export const PROFILES: Readonly<Record<ProfileKey, Profile>> = {
  site_section: {
    key: "site_section",
    singleLine: false,
    links: true,
    headings: [],
    lists: true,
    buttons: true,
    note: false,
    sections: false,
    publicOnly: true,
  },
  site_page: {
    key: "site_page",
    singleLine: false,
    links: true,
    headings: [2, 3],
    lists: true,
    buttons: true,
    note: false,
    sections: false,
    publicOnly: true,
  },
  // One line on the public site: a title, a tagline, a question, a caption.
  // A plain `line` that may only offer public placeholders.
  site_line: {
    key: "site_line",
    singleLine: true,
    links: false,
    headings: [],
    lists: false,
    buttons: false,
    note: false,
    sections: false,
    publicOnly: true,
  },
  email: {
    key: "email",
    singleLine: false,
    links: true,
    headings: [2],
    lists: true,
    buttons: true,
    note: true,
    sections: true,
    publicOnly: false,
  },
  message: {
    key: "message",
    singleLine: false,
    links: true,
    headings: [],
    lists: true,
    buttons: true,
    note: true,
    sections: false,
    publicOnly: false,
  },
  line: {
    key: "line",
    singleLine: true,
    links: false,
    headings: [],
    lists: false,
    buttons: false,
    note: false,
    sections: false,
    publicOnly: false,
  },
};
