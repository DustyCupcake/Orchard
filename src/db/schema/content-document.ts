import { integer, jsonb, pgTable, text, timestamp, unique, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { community } from "./community";
import { member } from "./member";

// docs/plans/community-voice-plan.md §3.10 — what the community keeps and
// speaks with, drafted by members and published by a holder: the public site
// (`site`), each email's wording (`email.<kind>`) and the look and voice
// (`voice`). One mechanism for all three, so one validator, one versions
// screen, one "changes waiting" item and one history entry serve them.
//
// What a document may contain, and who publishes it, is code
// (src/lib/content-documents/spec.ts), not data: a row only says what was
// written. A row whose key the code no longer knows is left alone and read by
// nothing.
//
// A row is made on the first save, never before. A key with no row, or with a
// row that has never been published, goes out as the code's default (an
// email's built-in wording) or not at all (a public site nobody has published).
export const contentDocument = pgTable(
  "content_document",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    communityId: uuid("community_id")
      .notNull()
      .references(() => community.id),
    key: text("key").notNull(),
    // The whole draft, one entry per field of the document's spec. Saving
    // changes this and nothing else: it reaches no page and no inbox until
    // somebody publishes it.
    draft: jsonb("draft").$type<Record<string, unknown>>().notNull(),
    // Incremented on every change to the draft. An editor names the revision
    // it started from when it saves.
    draftRevision: integer("draft_revision").notNull().default(0),
    // For each field, the draft revision at which it last changed. This is the
    // whole of the field-level merge: a save that started at revision N is
    // refused only for a field whose entry here is above N, so two people
    // editing different fields don't clash.
    fieldRevisions: jsonb("field_revisions").$type<Record<string, number>>().notNull().default({}),
    // Null only if the member has since been removed from the database; the
    // editor then says "changed by somebody".
    draftUpdatedBy: uuid("draft_updated_by").references(() => member.id),
    draftUpdatedAt: timestamp("draft_updated_at", { withTimezone: true }).notNull().defaultNow(),
    // What goes out. Null until the first publish.
    liveVersionId: uuid("live_version_id").references((): AnyPgColumn => contentVersion.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("content_document_community_key_unique").on(t.communityId, t.key)],
);

// One row per publish (and per reset, which publishes the default). Never
// changed and never deleted: restoring one copies its content into the draft,
// to be published like any other, so every state that ever went out is a
// version with a publisher's name on it.
export const contentVersion = pgTable("content_version", {
  id: uuid("id").primaryKey().defaultRandom(),
  documentId: uuid("document_id")
    .notNull()
    .references(() => contentDocument.id),
  communityId: uuid("community_id")
    .notNull()
    .references(() => community.id),
  content: jsonb("content").$type<Record<string, unknown>>().notNull(),
  // 1, 2, 3… per document, so a versions list and the history can say
  // "version 4" rather than a date or an id.
  number: integer("number").notNull(),
  // "published" for a publish, "reset" for a reset to the default.
  kind: text("kind").$type<"published" | "reset">().notNull(),
  publishedBy: uuid("published_by")
    .notNull()
    .references(() => member.id),
  publishedAt: timestamp("published_at", { withTimezone: true }).notNull().defaultNow(),
  // The publisher's "what changed", if they wrote one.
  note: text("note"),
  // For a document with a default to go back to: the code's default when this
  // was published, so a later release that changes the default can be shown to
  // the holders next to the community's own words (plan §3.10). Null for a
  // document with no default, and for versions from before this was kept.
  defaultContent: jsonb("default_content").$type<Record<string, unknown>>(),
}, (t) => [unique("content_version_document_number_unique").on(t.documentId, t.number)]);
