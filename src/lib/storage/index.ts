import { createHash, randomUUID } from "node:crypto";
import { constants, createReadStream, createWriteStream } from "node:fs";
import { access, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { and, eq, inArray, isNotNull, isNull, lt, notInArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { community, storedFile, type member as memberTable, type StoredFileVariant } from "@/db/schema";
import { AppError, ForbiddenError, NotFoundError } from "../errors";
import { IMAGE_MAX_BYTES, processImage, renderEmailPng } from "./images";
import { PURPOSE_RULES, isStoredFilePurpose, type StoredFilePurpose } from "./purposes";

type Member = typeof memberTable.$inferSelect;
export type StoredFile = typeof storedFile.$inferSelect;

// Orchard's own small file store (docs/plans/public-site-plan.md §5). The
// bytes live on disk under UPLOADS_DIR, which in the container is the
// `uploads` volume docker-compose.yml mounts at /app/uploads; the
// `stored_file` row is what makes them findable.
//
//   <root>/<community id>/<file id>/<variant>.<ext>   a stored file
//   <root>/.tmp/                                      uploads in progress
//
// A file is never changed in place, which is what lets a public one be cached
// for a year. Paths are built only from ids the database generated, never from
// anything a user typed.

// The turbopackIgnore hint matters: without it the build's file tracer reads
// `process.cwd()`, works out that every fs call below could touch any file in
// the project, and copies the whole repository into the standalone output.
export function uploadsRoot(): string {
  return path.resolve(process.env.UPLOADS_DIR || path.join(/* turbopackIgnore: true */ process.cwd(), "uploads"));
}

function fileDir(communityId: string, fileId: string) {
  return path.join(uploadsRoot(), communityId, fileId);
}

function tmpDir() {
  return path.join(uploadsRoot(), ".tmp");
}

async function ensureWritable(dir: string) {
  try {
    await mkdir(dir, { recursive: true });
    // An existing folder passes mkdir whether or not we can write to it,
    // which is exactly the case of a volume created owned by root.
    await access(dir, constants.W_OK);
  } catch (err) {
    console.error(`[storage] can't create ${dir}`, err);
    throw new AppError(
      "File storage isn't set up on this server, so the upload couldn't be saved. An administrator needs to make the uploads folder writable.",
      503,
    );
  }
}

/** Counts and hashes the bytes going past, and stops once there are more
 *  than `limit` of them. */
function meter(limit: number) {
  const hash = createHash("sha256");
  let bytes = 0;
  const transform = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > limit) {
        callback(new AppError(`That file is too large. The limit is ${Math.round(limit / 1024 / 1024)} MB.`, 413));
        return;
      }
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  return { transform, result: () => ({ bytes, sha256: hash.digest("hex") }) };
}

export type StoreUploadInput = {
  actor: Member;
  purpose: string;
  /** The request body. Streamed to disk, never held whole in memory. */
  body: ReadableStream<Uint8Array> | Readable | null;
  originalName?: string | null;
  consentConfirmed?: boolean;
};

/** Saves an uploaded image for `purpose`, after the purpose's own rule says
 *  this member may upload one. Returns the new row. */
export async function storeUpload(input: StoreUploadInput): Promise<StoredFile> {
  const { actor } = input;
  if (!isStoredFilePurpose(input.purpose)) {
    throw new AppError("Unknown upload purpose");
  }
  const purpose: StoredFilePurpose = input.purpose;
  const rule = PURPOSE_RULES[purpose];

  const [owner] = await db.select().from(community).where(eq(community.id, actor.communityId));
  if (!owner || !(await rule.canUpload(actor, owner))) {
    throw new ForbiddenError("You can't upload files here.");
  }
  if (rule.requiresConsent && !input.consentConfirmed) {
    throw new AppError("Confirm that everyone recognisable in the photo is OK with it being public.");
  }
  if (!input.body) {
    throw new AppError("The upload was empty.");
  }

  await ensureWritable(tmpDir());
  const workId = randomUUID();
  const sourcePath = path.join(tmpDir(), `${workId}.upload`);
  const outDir = path.join(tmpDir(), `${workId}.out`);
  const fileId = randomUUID();
  const finalDir = fileDir(actor.communityId, fileId);

  try {
    const source = input.body instanceof Readable ? input.body : Readable.fromWeb(input.body as never);
    const counted = meter(IMAGE_MAX_BYTES);
    await pipeline(source, counted.transform, createWriteStream(sourcePath));
    const { bytes, sha256 } = counted.result();
    if (bytes === 0) {
      throw new AppError("The upload was empty.");
    }

    await mkdir(outDir, { recursive: true });
    const { variants, full } = await processImage(sourcePath, outDir);

    await ensureWritable(path.dirname(finalDir));
    await rename(outDir, finalDir);

    const now = new Date();
    try {
      const [row] = await db
        .insert(storedFile)
        .values({
          id: fileId,
          communityId: actor.communityId,
          purpose,
          contentType: full.contentType,
          byteSize: full.byteSize,
          width: full.width,
          height: full.height,
          variants,
          sha256,
          originalName: input.originalName?.slice(0, 255) || null,
          consentConfirmedBy: rule.requiresConsent ? actor.id : null,
          consentConfirmedAt: rule.requiresConsent ? now : null,
          createdBy: actor.id,
          unreferencedSince: now,
        })
        .returning();
      return row;
    } catch (err) {
      await rm(finalDir, { recursive: true, force: true });
      throw err;
    }
  } finally {
    await rm(sourcePath, { force: true });
    await rm(outDir, { recursive: true, force: true });
  }
}

export type OpenedVariant = {
  file: StoredFile;
  variant: StoredFileVariant;
  stream: ReadableStream<Uint8Array>;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The made-on-request rendition of a logo that emails show (community-voice
 *  plan §3.4): a small PNG. Only for the `voice` purpose's images. */
export const EMAIL_VARIANT = "email";

/** Opens one variant of a stored file for `viewer` (null for someone not
 *  signed in). A `public` file is open to anyone; a `members` file only to a
 *  member of its community. Anything else is a 404, so an id can't be probed. */
export async function openStoredFile(
  fileId: string,
  variantName: string,
  viewer: Pick<Member, "communityId"> | null,
): Promise<OpenedVariant> {
  if (!UUID_RE.test(fileId)) throw new NotFoundError();
  const [file] = await db.select().from(storedFile).where(eq(storedFile.id, fileId));
  if (!file) throw new NotFoundError();
  if (file.visibility !== "public" && viewer?.communityId !== file.communityId) {
    throw new NotFoundError();
  }
  const forEmail = variantName === EMAIL_VARIANT && file.purpose === "voice";
  const variant = forEmail
    ? (file.variants.find((v) => v.name === "480") ?? file.variants.find((v) => v.name === "full"))
    : file.variants.find((v) => v.name === variantName);
  if (!variant) throw new NotFoundError();

  const filePath = path.join(/* turbopackIgnore: true */ fileDir(file.communityId, file.id), `${variant.name}.${variant.ext}`);
  try {
    await stat(filePath);
  } catch {
    console.error(`[storage] ${file.id} has a row but no ${variant.name} on disk`);
    throw new NotFoundError();
  }
  if (forEmail) {
    const png = await renderEmailPng(filePath);
    return {
      file,
      variant: { ...variant, name: EMAIL_VARIANT, byteSize: png.byteLength, contentType: "image/png", ext: "png" },
      stream: new Blob([new Uint8Array(png)]).stream(),
    };
  }
  return { file, variant, stream: Readable.toWeb(createReadStream(filePath)) as ReadableStream<Uint8Array> };
}

/** Where a variant is served from. */
export function storedFileUrl(fileId: string, variantName = "full") {
  return `/api/files/${fileId}/${variantName}`;
}

/** Marks files public or members-only. The public site calls this when it
 *  publishes (slice C); nothing does yet. */
export async function setStoredFileVisibility(
  communityId: string,
  fileIds: string[],
  visibility: StoredFile["visibility"],
) {
  if (fileIds.length === 0) return;
  await db
    .update(storedFile)
    .set({ visibility })
    .where(and(eq(storedFile.communityId, communityId), inArray(storedFile.id, fileIds)));
}

/** Deletes a file's bytes and its row, whatever still refers to it. The
 *  clean-up job uses it for files nothing uses; the public site's purge (a
 *  photo taken down for consent) will too. */
export async function deleteStoredFile(file: Pick<StoredFile, "id" | "communityId">) {
  await rm(fileDir(file.communityId, file.id), { recursive: true, force: true });
  await db.delete(storedFile).where(eq(storedFile.id, file.id));
}

const DAY_MS = 24 * 60 * 60 * 1000;

export type SweepResult = { deleted: number; orphansRemoved: number; tmpRemoved: number };

/** The daily clean-up. For each purpose, asks the feature which files it still
 *  uses, starts the clock on any that fell out of use, stops it on any that
 *  came back, and deletes files unused for longer than the purpose allows.
 *  Then removes leftovers a crash could leave on disk: uploads that never
 *  finished, and file folders with no row. */
export async function sweepStoredFiles(now = new Date()): Promise<SweepResult> {
  let deleted = 0;

  for (const [purpose, rule] of Object.entries(PURPOSE_RULES) as [StoredFilePurpose, (typeof PURPOSE_RULES)[StoredFilePurpose]][]) {
    const communities = await db
      .selectDistinct({ communityId: storedFile.communityId })
      .from(storedFile)
      .where(eq(storedFile.purpose, purpose));

    for (const { communityId } of communities) {
      const inUse = [...(await rule.referencedFileIds(communityId))];
      const scope = and(eq(storedFile.communityId, communityId), eq(storedFile.purpose, purpose));

      if (inUse.length > 0) {
        await db
          .update(storedFile)
          .set({ unreferencedSince: null })
          .where(and(scope, inArray(storedFile.id, inUse), isNotNull(storedFile.unreferencedSince)));
      }
      await db
        .update(storedFile)
        .set({ unreferencedSince: now })
        .where(
          and(scope, isNull(storedFile.unreferencedSince), inUse.length > 0 ? notInArray(storedFile.id, inUse) : sql`true`),
        );

      const cutoff = new Date(now.getTime() - rule.retentionDays * DAY_MS);
      const expired = await db
        .select({ id: storedFile.id, communityId: storedFile.communityId })
        .from(storedFile)
        .where(and(scope, lt(storedFile.unreferencedSince, cutoff)));
      for (const file of expired) {
        await deleteStoredFile(file);
        deleted += 1;
      }
    }
  }

  const { orphansRemoved, tmpRemoved } = await removeDiskLeftovers(now);
  return { deleted, orphansRemoved, tmpRemoved };
}

async function listDir(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch {
    return [];
  }
}

async function olderThanADay(entryPath: string, now: Date) {
  try {
    const info = await stat(entryPath);
    return now.getTime() - info.mtime.getTime() > DAY_MS;
  } catch {
    return false;
  }
}

async function removeDiskLeftovers(now: Date) {
  const root = uploadsRoot();
  let tmpRemoved = 0;
  for (const entry of await listDir(tmpDir())) {
    const entryPath = path.join(tmpDir(), entry);
    if (await olderThanADay(entryPath, now)) {
      await rm(entryPath, { recursive: true, force: true });
      tmpRemoved += 1;
    }
  }

  // A folder with no row: the upload was renamed into place and then the
  // insert never happened (a crash between the two). A day's grace so an
  // upload in flight is never touched.
  let orphansRemoved = 0;
  for (const communityId of await listDir(root)) {
    if (!UUID_RE.test(communityId)) continue;
    const ids = (await listDir(path.join(root, communityId))).filter((id) => UUID_RE.test(id));
    if (ids.length === 0) continue;
    const known = new Set(
      (await db.select({ id: storedFile.id }).from(storedFile).where(inArray(storedFile.id, ids))).map((r) => r.id),
    );
    for (const id of ids) {
      if (known.has(id)) continue;
      const dir = path.join(root, communityId, id);
      if (await olderThanADay(dir, now)) {
        await rm(dir, { recursive: true, force: true });
        orphansRemoved += 1;
      }
    }
  }

  return { orphansRemoved, tmpRemoved };
}
