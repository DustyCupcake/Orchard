import { EMAIL_KINDS, type EmailKindId } from "../email/kinds";
import { PLACEHOLDERS } from "./placeholders";
import type { EmailSection } from "../email/kinds";
import { PROFILES, type ProfileKey } from "./profiles";

// Every field anybody writes in, declared once: which profile it uses, which
// placeholders it offers, which of those it can't do without, and which
// optional sections it has. Kept by name so a page can hand the editor a plain
// string, and so the server checks what was typed against exactly the field the
// browser showed (docs/plans/community-voice-plan.md §3.1, §3.3, §3.9).

export type FieldPlaceholder = {
  key: string;
  // Said more precisely than the registry's general meaning, where it helps.
  meaning?: string;
};

export type FieldRequirement = {
  key: string;
  // Why it can't be left out, said to whoever left it out.
  why: string;
};

export type FieldSpec = {
  key: string;
  // How the field is named in a problem: "the message", "the subject".
  label: string;
  profile: ProfileKey;
  placeholders: readonly FieldPlaceholder[];
  required?: readonly FieldRequirement[];
  // The optional sections it has. Every one has to be in the text.
  sections?: readonly EmailSection[];
};

const SPECS = [
  {
    key: "member_invite.subject",
    label: "the subject",
    profile: "line",
    placeholders: [
      { key: "name", meaning: "their name, or “there” if you didn’t give one" },
      { key: "writer" },
      { key: "community" },
    ],
  },
  {
    key: "member_invite.body",
    label: "the message",
    profile: "message",
    placeholders: [
      { key: "name", meaning: "their name, or “there” if you didn’t give one" },
      { key: "writer" },
      { key: "community" },
      { key: "link", meaning: "their personal link — required" },
    ],
    required: [{ key: "link", why: "or nobody gets their personal link" }],
  },
  // A message a member writes to other members from /messages (community-voice
  // plan §5.2). The body is merged per person, so it offers their name; the
  // subject is also the push's text, one for everyone, so it doesn't.
  {
    key: "message.subject",
    label: "the subject",
    profile: "line",
    placeholders: [{ key: "writer" }, { key: "community" }],
  },
  {
    key: "message.body",
    label: "the message",
    profile: "message",
    placeholders: [{ key: "name", meaning: "each person’s own name" }, { key: "writer" }, { key: "community" }],
  },
  // A community-wide announcement: one text for everyone, so no one's name
  // (decided 2026-12-19, plan §5.2).
  {
    key: "announcement.subject",
    label: "the subject",
    profile: "line",
    placeholders: [{ key: "writer" }, { key: "community" }],
  },
  {
    key: "announcement.body",
    label: "the announcement",
    profile: "message",
    placeholders: [{ key: "writer" }, { key: "community" }],
  },
  // What a declined person is told (community-voice plan §5.2): written per
  // person by one of the people looking after joining, starting from the
  // community's rejection template, which is written in the same field.
  {
    key: "decline.subject",
    label: "the subject",
    profile: "line",
    placeholders: [{ key: "name", meaning: "their name" }, { key: "community" }],
  },
  {
    key: "decline.body",
    label: "the message",
    profile: "message",
    placeholders: [
      { key: "name", meaning: "their name" },
      { key: "community" },
      { key: "page_link", meaning: "their own page, which shows where things ended" },
    ],
  },
  // The public site (docs/plans/public-site-plan.md §4). Its text is read by
  // anyone on the internet, so it offers only public placeholders.
  {
    key: "site.line",
    label: "this line",
    profile: "site_line",
    placeholders: [{ key: "community", meaning: "the community's name" }],
  },
  {
    key: "site.section",
    label: "the text",
    profile: "site_section",
    placeholders: [{ key: "community", meaning: "the community's name" }],
  },
  {
    key: "site.page",
    label: "the page",
    profile: "site_page",
    placeholders: [{ key: "community", meaning: "the community's name" }],
  },
  // The community's own words on the pages people see before they join
  // (docs/plans/community-voice-plan.md §3.12). Read by people who aren't
  // members, so only public placeholders.
  {
    key: "page.text",
    label: "the text",
    profile: "site_section",
    placeholders: [{ key: "community", meaning: "the community's name" }],
  },
  // One section of the privacy notice (docs/plans/data-privacy-plan.md §4).
  // Read by anyone, signed in or not.
  {
    key: "privacy.section",
    label: "the text",
    profile: "site_page",
    placeholders: [{ key: "community", meaning: "the community's name" }],
  },
] as const satisfies readonly FieldSpec[];

// Each kind of email the platform writes has a subject and a body
// (src/lib/email/kinds.ts, community-voice plan §4.1), made from its declaration
// so the two can't disagree. A subject takes no links and no sections, and
// neither do a push's title and text, which show on a lock screen: none of them
// is offered a link, or a value that only one section has.
export type EmailFieldKey = `email.${EmailKindId}.${"subject" | "body" | "push_title" | "push_body"}`;

const EMAIL_SPECS: FieldSpec[] = EMAIL_KINDS.flatMap((k) => {
  const placeholders = k.placeholders.map((key) => ({ key }));
  const sectionOnly = new Set((k.sections ?? []).flatMap((s) => s.only ?? []));
  const lineWords = placeholders.filter((p) => PLACEHOLDERS.get(p.key)?.type === "text" && !sectionOnly.has(p.key));
  const line = (part: string, label: string) => ({ key: `email.${k.id}.${part}`, label, profile: "line" as const, placeholders: lineWords });
  return [
    line("subject", "the subject"),
    {
      key: `email.${k.id}.body`,
      label: "the email",
      profile: "email" as const,
      placeholders,
      required: k.required,
      sections: k.sections,
    },
    ...(typeof k.push === "object" ? [line("push_title", "the notification’s title"), line("push_body", "the notification’s text")] : []),
  ];
});

export type FieldKey = (typeof SPECS)[number]["key"] | EmailFieldKey;

export const FIELDS: Readonly<Record<FieldKey, FieldSpec>> = Object.fromEntries(
  [...SPECS, ...EMAIL_SPECS].map((s): [string, FieldSpec] => [s.key, s]),
) as Record<FieldKey, FieldSpec>;

export function isFieldKey(key: string): key is FieldKey {
  return Object.hasOwn(FIELDS, key);
}

export function getField(key: FieldKey): FieldSpec {
  return FIELDS[key];
}

/** The placeholders a field offers, with what each means there, in the field's order. */
export function placeholdersFor(spec: FieldSpec) {
  return spec.placeholders.map((p) => {
    const def = PLACEHOLDERS.get(p.key);
    if (!def) throw new Error(`Field ${spec.key} offers an unknown placeholder {${p.key}}`);
    return { ...def, meaning: p.meaning ?? def.meaning };
  });
}

/** Sample values for every placeholder a field offers, for previews. */
export function sampleValuesFor(spec: FieldSpec): Record<string, string> {
  return Object.fromEntries(placeholdersFor(spec).map((p) => [p.key, p.sample]));
}

/**
 * The declarations are checked once, so a field can't offer a placeholder its
 * profile forbids (a private one on a public page) and then rely on nobody
 * typing it. Run by the tests over every field.
 */
export function fieldDeclarationProblems(spec: FieldSpec): string[] {
  const problems: string[] = [];
  const profile = PROFILES[spec.profile];
  for (const p of spec.placeholders) {
    const def = PLACEHOLDERS.get(p.key);
    if (!def) problems.push(`${spec.key}: unknown placeholder {${p.key}}`);
    else if (profile.publicOnly && !def.public) problems.push(`${spec.key}: {${p.key}} isn't public`);
  }
  for (const r of spec.required ?? []) {
    if (!spec.placeholders.some((p) => p.key === r.key)) problems.push(`${spec.key}: requires {${r.key}} without offering it`);
  }
  if ((spec.sections?.length ?? 0) > 0 && !profile.sections) problems.push(`${spec.key}: sections in a ${profile.key} field`);
  return problems;
}
