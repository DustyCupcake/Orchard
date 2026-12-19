// The blocks every written thing in Orchard parses into: a message a member
// writes, the community's own emails, the public site. See
// docs/plans/community-voice-plan.md §3.1 (the syntax) and §3.2 (the renderers).
//
// Nothing a person types and no value a placeholder is given can become
// markup: the parser only ever produces these shapes, and the renderers only
// ever turn these shapes into elements or text. Free text is always a `text`
// node, never something a renderer interprets.

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "strong"; children: Inline[] }
  | { kind: "em"; children: Inline[] }
  // A value the platform fills in: a member's name, a link of theirs.
  | { kind: "placeholder"; key: string }
  // One of the community's own words, `{term.interview}`.
  | { kind: "term"; key: string }
  | { kind: "link"; target: LinkTarget; children: Inline[] };

// Where a link may go: a checked URL, or a placeholder whose value is a link.
export type LinkTarget = { kind: "url"; href: string } | { kind: "placeholder"; key: string };

// A paragraph keeps the line breaks it was typed with: each entry is one line.
export type Block =
  | { kind: "paragraph"; lines: Inline[][] }
  | { kind: "heading"; level: 2 | 3; children: Inline[] }
  | { kind: "list"; ordered: boolean; items: Inline[][] }
  | { kind: "note"; lines: Inline[][] }
  | { kind: "button"; label: Inline[]; target: LinkTarget }
  // An optional section a kind of email may switch on (§4.1).
  | { kind: "section"; name: string; blocks: Block[] };

export type ContentProblem = {
  // 1-based, the line of the source the problem is on; 0 for the whole text.
  line: number;
  message: string;
};

export type ParseResult = { blocks: Block[]; problems: ContentProblem[] };
