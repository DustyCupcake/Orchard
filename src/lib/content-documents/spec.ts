import type { db } from "@/db";
import type { member } from "@/db/schema";
import type { PermissionModuleKey } from "../permissions";
import { parseContent } from "../content/parse";
import type { FieldSpec } from "../content/fields";

type Member = typeof member.$inferSelect;

/** A transaction, for a hook that writes alongside the library. */
export type DocumentTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// What a content document is (docs/plans/community-voice-plan.md §3.10): code,
// not data. The table only stores what was written; the spec says what may be
// written, who publishes it, and what it is when nobody has written anything.
//
// The three users are the public site (`site`, public-site plan slice B), each
// email's wording (`email.<kind>`, step E3) and the look and voice (`voice`,
// step F3). Each defines its spec with `defineDocument`, which is what lets the
// "changes waiting" item and the history read a stored key back to a label, a
// permission and a screen.

export type DocumentContent = Record<string, unknown>;

/** One thing wrong with one field of a document. */
export type DocumentProblem = {
  field: string;
  label: string;
  // The line of the field's text, for a text field; 0 for the field as a whole.
  line: number;
  message: string;
};

export type DocumentField = {
  /** What the editor and an error call it: "About", "Subject". */
  label: string;
  /** Problems with a value for this field; none means it may be saved and published. */
  validate: (value: unknown) => { line: number; message: string }[];
};

export type DocumentSpec = {
  /** The stored key: `site`, `email.<kind>`, `voice`. */
  key: string;
  /** What a member calls it, in a sentence: "The public site", "The 'you're in' email". */
  label: string;
  /**
   * Who publishes, restores and resets it: holders of this permission, or
   * everyone if it is open. Null for a document only administrators publish
   * (the privacy notice), which then says `adminsMayPublish`.
   */
  permission: PermissionModuleKey | null;
  /** Administrators may publish it too, whoever holds the permission (the voice, §3.8). */
  adminsMayPublish?: boolean;
  /**
   * The merge unit. A save names the fields it changed, and is refused only
   * for one that somebody else changed meanwhile, so these should be the
   * parts two people would edit separately: a site's sections, an email's
   * subject and body.
   */
  fields: Record<string, DocumentField>;
  /**
   * What the document is before anyone has written anything: the first draft,
   * and what a draft is compared with to know whether changes are waiting
   * while nothing is published. For an email this is the built-in wording.
   */
  defaultContent: () => DocumentContent;
  /** A holder may publish the default as a new version (an email, not the site). */
  resettable: boolean;
  /**
   * For a document whose reader goes back to the default when what is published
   * no longer passes its own rules (an email): what to tell the publishers and
   * the administrators when that happens.
   */
  whenBroken?: { title: string; tag: string };
  /** The page its editor is on, for the "changes waiting" item. */
  href: string;
  /** Who may change the draft; any member if not given. The site needs its module on. */
  mayDraft?: (actor: Member) => Promise<boolean>;
  /**
   * What is in effect for this community before anything is published, when
   * that isn't simply the default: the voice's colours and logos, which were
   * set under General before the voice existed. It is the first draft and
   * what a draft is compared with while nothing is published, so publishing
   * the untouched draft changes nothing and nobody's settings are lost.
   */
  inEffect?: (communityId: string) => Promise<DocumentContent>;
  /**
   * Text the code writes for this community from how it is set up now (the
   * privacy notice). Recorded with each publish, as an email's default is, so
   * publishers can be told when it has changed since.
   */
  suggested?: (communityId: string) => Promise<DocumentContent>;
  /**
   * What stops the document being published though it may be saved: a blank
   * the draft still has to fill in.
   */
  publishProblems?: (content: DocumentContent) => DocumentProblem[];
  /**
   * Called inside the publishing transaction with what was just published,
   * for a document whose content other parts of the app read from elsewhere
   * (the voice's look, which the app's layout reads from the community row).
   */
  onPublished?: (tx: DocumentTx, communityId: string, content: DocumentContent) => Promise<void>;
};

const SPECS = new Map<string, DocumentSpec>();

const KEY = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$/;

/**
 * Register a document. Each document's module calls this once, at load, and
 * src/lib/content-documents/registry.ts imports those modules, so every
 * reader that goes through the registry knows every key.
 */
export function defineDocument(spec: DocumentSpec): DocumentSpec {
  if (!KEY.test(spec.key)) throw new Error(`Content document key "${spec.key}" is not a key`);
  // Under `next dev` a module that defines a document is evaluated again when
  // it changes, while this registry is not: that is the same definition
  // arriving anew, not a second one, so development takes the newer.
  if (SPECS.has(spec.key) && SPECS.get(spec.key) !== spec && process.env.NODE_ENV !== "development") {
    throw new Error(`Content document "${spec.key}" is defined twice`);
  }
  if (!spec.permission && !spec.adminsMayPublish) throw new Error(`Content document "${spec.key}" can't be published by anyone`);
  const fields = Object.keys(spec.fields);
  if (fields.length === 0) throw new Error(`Content document "${spec.key}" has no fields`);
  const defaults = spec.defaultContent();
  for (const name of Object.keys(defaults)) {
    if (!(name in spec.fields)) throw new Error(`Content document "${spec.key}" has a default for unknown field "${name}"`);
  }
  for (const name of fields) {
    if (!(name in defaults)) throw new Error(`Content document "${spec.key}" has no default for field "${name}"`);
  }
  // The default is what goes out when nobody has written anything, so a
  // default its own fields refuse would be a broken email nobody could fix.
  const problems = validateFields(spec, defaults);
  if (problems.length > 0) {
    throw new Error(`Content document "${spec.key}" has a default that fails: ${problems.map((p) => `${p.field}: ${p.message}`).join("; ")}`);
  }
  SPECS.set(spec.key, spec);
  return spec;
}

/** The spec a stored key belongs to, or null for a key the code no longer knows. */
export function documentSpecFor(key: string): DocumentSpec | null {
  return SPECS.get(key) ?? null;
}

export function listDocumentSpecs(): DocumentSpec[] {
  return [...SPECS.values()];
}

/** Every problem with these values, for these fields of the document, in the spec's field order. */
export function validateFields(spec: DocumentSpec, values: DocumentContent): DocumentProblem[] {
  const problems: DocumentProblem[] = [];
  for (const name of Object.keys(values)) {
    if (!(name in spec.fields)) {
      problems.push({ field: name, label: name, line: 0, message: `${spec.label} has no part called "${name}"` });
    }
  }
  for (const [name, field] of Object.entries(spec.fields)) {
    if (!(name in values)) continue;
    for (const p of field.validate(values[name])) {
      problems.push({ field: name, label: field.label, line: p.line, message: p.message });
    }
  }
  return problems;
}

/** Everything that stops these contents being published: what a save refuses, and what only publishing does. */
export function publishingProblems(spec: DocumentSpec, content: DocumentContent): DocumentProblem[] {
  return [...validateFields(spec, content), ...(spec.publishProblems?.(content) ?? [])];
}

/** A field holding text in the content format (F1), checked against a field declaration. */
export function textField(declaration: FieldSpec, opts: { label?: string } = {}): DocumentField {
  return {
    label: opts.label ?? declaration.label,
    validate(value) {
      if (typeof value !== "string") return [{ line: 0, message: "This should be text" }];
      return parseContent(value, declaration).problems;
    },
  };
}

/**
 * Two contents are the same document. Key order doesn't matter (jsonb doesn't
 * keep it), and a field the stored copy lacks is the same as one set to
 * undefined, which JSON can't hold anyway.
 */
export function sameContent(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>)
          .filter(([, x]) => x !== undefined)
          .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)),
      );
    }
    return v;
  }) ?? "null";
}
