import { index, integer, jsonb, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { community } from "./community";
import { member } from "./member";

// Orchard's own small file store (docs/plans/public-site-plan.md §5): images
// a community owns, kept on the `uploads` volume rather than in Nextcloud,
// which stays the home for task material. The bytes live on disk at
// <UPLOADS_DIR>/<community_id>/<id>/<variant>.<ext>; this row is what makes
// them findable, servable and deletable.
//
// `purpose` says which feature a file belongs to, and that feature's rule
// (src/lib/storage/purposes.ts) decides who may upload one and which files
// are still in use. The public site is the first; a later feature adds a
// value here and a rule there.
export const storedFilePurpose = pgEnum("stored_file_purpose", ["public_site", "voice"]);

// `public` files are served to anyone and cached for a year (files never
// change in place). `members` files need a session in the file's community.
// Every file starts as `members`: the public site turns its files public
// when it publishes them, so an unpublished photo is never reachable by
// guessing an id.
export const storedFileVisibility = pgEnum("stored_file_visibility", ["public", "members"]);

/** One stored rendition of a file. An image has a `full` variant (longest
 *  side at most 2400 px) and narrower ones for `srcset`. */
export type StoredFileVariant = {
  name: string;
  width: number;
  height: number;
  byteSize: number;
  contentType: string;
  ext: string;
};

export const storedFile = pgTable(
  "stored_file",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    communityId: uuid("community_id")
      .notNull()
      .references(() => community.id, { onDelete: "cascade" }),
    purpose: storedFilePurpose("purpose").notNull(),
    visibility: storedFileVisibility("visibility").notNull().default("members"),
    // Of the `full` variant, so a caller has the headline facts without
    // reading the variant list.
    contentType: text("content_type").notNull(),
    byteSize: integer("byte_size").notNull(),
    width: integer("width"),
    height: integer("height"),
    variants: jsonb("variants").$type<StoredFileVariant[]>().notNull(),
    // Of the bytes as uploaded, before re-encoding.
    sha256: text("sha256").notNull(),
    // Display only. Never used to build a path.
    originalName: text("original_name"),
    // The uploader's own confirmation that the people in a photo are fine
    // with it being public (the public site's consent checkbox, S9). Null for
    // a purpose that doesn't ask.
    consentConfirmedBy: uuid("consent_confirmed_by").references(() => member.id),
    consentConfirmedAt: timestamp("consent_confirmed_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => member.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // When the file was last seen to be used by nothing (no draft, no
    // version). The clean-up job sets it, clears it again if the file comes
    // back into use, and deletes the file once it has been unused for the
    // purpose's retention period. A new upload starts unused, so a file that
    // was uploaded and never placed anywhere still gets the full period.
    unreferencedSince: timestamp("unreferenced_since", { withTimezone: true }).defaultNow(),
  },
  (table) => [index("stored_file_community_purpose_idx").on(table.communityId, table.purpose)],
);
