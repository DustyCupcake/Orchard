import { chmod, mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { db } from "@/db";
import { community, storedFile } from "@/db/schema";
import { AppError } from "@/lib/errors";
import {
  openStoredFile,
  setStoredFileVisibility,
  storeUpload,
  storedFileUrl,
  sweepStoredFiles,
  uploadsRoot,
} from "@/lib/storage";
import { PURPOSE_RULES } from "@/lib/storage/purposes";
import { IMAGE_MAX_BYTES } from "@/lib/storage/images";
import { createFixtures, resetDatabase } from "./helpers";

async function jpeg(width: number, height: number, exif?: Record<string, Record<string, string>>) {
  let image = sharp({ create: { width, height, channels: 3, background: { r: 200, g: 120, b: 80 } } });
  if (exif) image = image.withExif(exif);
  return image.jpeg().toBuffer();
}

async function pngWithAlpha(width: number, height: number) {
  return sharp({ create: { width, height, channels: 4, background: { r: 0, g: 90, b: 60, alpha: 0.5 } } })
    .png()
    .toBuffer();
}

async function readAll(stream: ReadableStream<Uint8Array>) {
  const chunks: Buffer[] = [];
  for await (const chunk of Readable.fromWeb(stream as never)) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

const DAY = 24 * 60 * 60 * 1000;

describe("Orchard's own file store", () => {
  let root: string;
  let fixtures: Awaited<ReturnType<typeof createFixtures>>;
  const originalReferenced = PURPOSE_RULES.public_site.referencedFileIds;

  beforeEach(async () => {
    await resetDatabase();
    root = await mkdtemp(path.join(os.tmpdir(), "orchard-uploads-"));
    process.env.UPLOADS_DIR = root;
    fixtures = await createFixtures();
    await db
      .update(community)
      .set({ modulesEnabled: ["public_site"] })
      .where(eq(community.id, fixtures.community.id));
  });

  afterEach(async () => {
    PURPOSE_RULES.public_site.referencedFileIds = originalReferenced;
    delete process.env.UPLOADS_DIR;
    await rm(root, { recursive: true, force: true });
  });

  const upload = (body: Buffer | Readable, extra: Partial<Parameters<typeof storeUpload>[0]> = {}) =>
    storeUpload({
      actor: fixtures.alice,
      purpose: "public_site",
      body: body instanceof Readable ? body : Readable.from(body),
      originalName: "photo.jpg",
      consentConfirmed: true,
      ...extra,
    });

  it("reads UPLOADS_DIR", () => {
    expect(uploadsRoot()).toBe(path.resolve(root));
  });

  it("refuses an upload while the public site module is off", async () => {
    await db.update(community).set({ modulesEnabled: [] }).where(eq(community.id, fixtures.community.id));
    await expect(upload(await jpeg(100, 100))).rejects.toMatchObject({ status: 403 });
    expect(await db.select().from(storedFile)).toHaveLength(0);
  });

  it("refuses an unknown purpose", async () => {
    await expect(upload(await jpeg(100, 100), { purpose: "task_attachment" })).rejects.toBeInstanceOf(AppError);
  });

  it("needs the uploader to confirm consent for a public site photo", async () => {
    await expect(upload(await jpeg(100, 100), { consentConfirmed: false })).rejects.toThrow(/OK with it being public/);
    expect(await db.select().from(storedFile)).toHaveLength(0);
  });

  it("re-encodes a photo, drops its location data, and makes narrower copies", async () => {
    const source = await jpeg(3000, 2000, {
      IFD0: { Make: "PhoneCo", Model: "Phone 9" },
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: "50/1 51/1 0/1" },
    });
    expect((await sharp(source).metadata()).exif).toBeDefined();

    const file = await upload(source);

    expect(file).toMatchObject({
      communityId: fixtures.community.id,
      purpose: "public_site",
      visibility: "members",
      contentType: "image/jpeg",
      width: 2400,
      height: 1600,
      originalName: "photo.jpg",
      consentConfirmedBy: fixtures.alice.id,
      createdBy: fixtures.alice.id,
    });
    expect(file.consentConfirmedAt).toBeInstanceOf(Date);
    expect(file.unreferencedSince).toBeInstanceOf(Date);
    expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(file.variants.map((v) => [v.name, v.width])).toEqual([
      ["full", 2400],
      ["480", 480],
      ["960", 960],
      ["1600", 1600],
    ]);

    const dir = path.join(root, fixtures.community.id, file.id);
    expect((await readdir(dir)).sort()).toEqual(["1600.jpg", "480.jpg", "960.jpg", "full.jpg"]);
    for (const name of ["full.jpg", "480.jpg"]) {
      const metadata = await sharp(path.join(dir, name)).metadata();
      expect(metadata.format).toBe("jpeg");
      expect(metadata.exif).toBeUndefined();
    }
    // Nothing left behind from the upload itself.
    expect(await readdir(path.join(root, ".tmp"))).toEqual([]);
  });

  it("keeps a small image at its own size, with no upscaled copies", async () => {
    const file = await upload(await jpeg(300, 200));
    expect(file.variants.map((v) => v.name)).toEqual(["full"]);
    expect(file).toMatchObject({ width: 300, height: 200 });
  });

  it("keeps transparency as WebP", async () => {
    const file = await upload(await pngWithAlpha(600, 400));
    expect(file.contentType).toBe("image/webp");
    expect(file.variants.map((v) => v.name)).toEqual(["full", "480"]);
    const metadata = await sharp(path.join(root, fixtures.community.id, file.id, "full.webp")).metadata();
    expect(metadata).toMatchObject({ format: "webp", hasAlpha: true });
  });

  it("turns a sideways phone photo upright", async () => {
    // 400 wide by 200 high on the sensor, with orientation 6: shown rotated.
    const source = await sharp({ create: { width: 400, height: 200, channels: 3, background: "#888" } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const file = await upload(source);
    expect(file).toMatchObject({ width: 200, height: 400 });
  });

  it("judges a file by its content, not its name", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>');
    await expect(upload(svg, { originalName: "photo.jpg" })).rejects.toMatchObject({ status: 415 });
    await expect(upload(Buffer.from("not an image at all"))).rejects.toMatchObject({ status: 415 });
    const gif = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#000" } }).gif().toBuffer();
    await expect(upload(gif)).rejects.toMatchObject({ status: 415 });
    expect(await db.select().from(storedFile)).toHaveLength(0);
    expect(await readdir(path.join(root, ".tmp"))).toEqual([]);
  });

  it("stops reading an upload that goes over the size limit", async () => {
    const tooBig = Buffer.alloc(IMAGE_MAX_BYTES + 1024);
    await expect(upload(tooBig)).rejects.toMatchObject({ status: 413 });
    expect(await readdir(path.join(root, ".tmp"))).toEqual([]);
  });

  // A volume created before the image prepared the folder is owned by root.
  // Root itself ignores the permission bits, and the test runner container
  // runs as root, so this case only means something for anybody else.
  it.skipIf(process.getuid?.() === 0)("says plainly when the uploads folder can't be written to", async () => {
    await chmod(root, 0o500);
    try {
      await expect(upload(await jpeg(100, 100))).rejects.toMatchObject({
        status: 503,
        message: expect.stringMatching(/File storage isn't set up/),
      });
    } finally {
      await chmod(root, 0o700);
    }
  });

  // The same refusal for a failure no user can get past: a file where the
  // uploads folder should be.
  it("says plainly when the uploads folder can't be made", async () => {
    const blocked = path.join(root, "not-a-folder");
    await writeFile(blocked, "");
    process.env.UPLOADS_DIR = path.join(blocked, "uploads");
    try {
      await expect(upload(await jpeg(100, 100))).rejects.toMatchObject({
        status: 503,
        message: expect.stringMatching(/File storage isn't set up/),
      });
    } finally {
      process.env.UPLOADS_DIR = root;
    }
  });

  it("refuses an empty upload", async () => {
    await expect(upload(Buffer.alloc(0))).rejects.toThrow(/empty/);
  });

  it("serves a members-only file to its own community and nobody else", async () => {
    const file = await upload(await jpeg(800, 600));

    const opened = await openStoredFile(file.id, "480", fixtures.bob);
    expect(opened.variant).toMatchObject({ name: "480", contentType: "image/jpeg" });
    const bytes = await readAll(opened.stream);
    expect(bytes.length).toBe(opened.variant.byteSize);
    expect((await sharp(bytes).metadata()).width).toBe(480);

    await expect(openStoredFile(file.id, "full", null)).rejects.toMatchObject({ status: 404 });
    const [other] = await db.insert(community).values({ name: "Elsewhere" }).returning();
    await expect(openStoredFile(file.id, "full", { communityId: other.id })).rejects.toMatchObject({ status: 404 });
  });

  it("serves a logo to an email as a small PNG, since Outlook can't show the WebP it is kept as", async () => {
    const logo = await upload(await pngWithAlpha(1200, 400));
    // Only a logo has this rendition: no other file is re-encoded on request.
    await expect(openStoredFile(logo.id, "email", fixtures.alice)).rejects.toMatchObject({ status: 404 });
    await db.update(storedFile).set({ purpose: "voice" }).where(eq(storedFile.id, logo.id));
    await expect(openStoredFile(logo.id, "email", null)).rejects.toMatchObject({ status: 404 });

    await setStoredFileVisibility(fixtures.community.id, [logo.id], "public");
    const opened = await openStoredFile(logo.id, "email", null);
    expect(opened.variant.contentType).toBe("image/png");
    const bytes = await readAll(opened.stream);
    expect(bytes.length).toBe(opened.variant.byteSize);
    expect(await sharp(bytes).metadata()).toMatchObject({ format: "png", height: 96, width: 288, hasAlpha: true });
  });

  it("serves a public file to anyone", async () => {
    const file = await upload(await jpeg(800, 600));
    await setStoredFileVisibility(fixtures.community.id, [file.id], "public");
    const opened = await openStoredFile(file.id, "full", null);
    expect(opened.file.visibility).toBe("public");
    await readAll(opened.stream);
  });

  it("answers 404 for a bad id, a missing file or a variant that wasn't made", async () => {
    const file = await upload(await jpeg(300, 200));
    await expect(openStoredFile("../../etc/passwd", "full", fixtures.alice)).rejects.toMatchObject({ status: 404 });
    await expect(openStoredFile(crypto.randomUUID(), "full", fixtures.alice)).rejects.toMatchObject({ status: 404 });
    await expect(openStoredFile(file.id, "1600", fixtures.alice)).rejects.toMatchObject({ status: 404 });
    await expect(openStoredFile(file.id, "../full", fixtures.alice)).rejects.toMatchObject({ status: 404 });
  });

  it("builds the URL a variant is served at", () => {
    expect(storedFileUrl("abc")).toBe("/api/files/abc/full");
    expect(storedFileUrl("abc", "960")).toBe("/api/files/abc/960");
  });

  describe("clean-up", () => {
    it("deletes a file only after it has gone unused for 30 days", async () => {
      const file = await upload(await jpeg(300, 200));
      const dir = path.join(root, fixtures.community.id, file.id);

      expect(await sweepStoredFiles(new Date(Date.now() + 29 * DAY))).toMatchObject({ deleted: 0 });
      expect(await db.select().from(storedFile)).toHaveLength(1);

      expect(await sweepStoredFiles(new Date(Date.now() + 31 * DAY))).toMatchObject({ deleted: 1 });
      expect(await db.select().from(storedFile)).toHaveLength(0);
      await expect(stat(dir)).rejects.toThrow();
    });

    it("stops the clock while a file is in use, and restarts it when it isn't", async () => {
      const kept = await upload(await jpeg(300, 200));
      const dropped = await upload(await jpeg(300, 200));
      let inUse = new Set([kept.id, dropped.id]);
      PURPOSE_RULES.public_site.referencedFileIds = async () => inUse;

      await sweepStoredFiles(new Date(Date.now() + 40 * DAY));
      let rows = await db.select().from(storedFile);
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => r.unreferencedSince === null)).toBe(true);

      // `dropped` falls out of use at day 50; its 30 days start then.
      inUse = new Set([kept.id]);
      await sweepStoredFiles(new Date(Date.now() + 50 * DAY));
      rows = await db.select().from(storedFile);
      expect(rows.find((r) => r.id === dropped.id)?.unreferencedSince).toBeInstanceOf(Date);

      expect(await sweepStoredFiles(new Date(Date.now() + 70 * DAY))).toMatchObject({ deleted: 0 });
      expect(await sweepStoredFiles(new Date(Date.now() + 81 * DAY))).toMatchObject({ deleted: 1 });
      rows = await db.select().from(storedFile);
      expect(rows.map((r) => r.id)).toEqual([kept.id]);
    });

    it("removes unfinished uploads and folders with no row, after a day's grace", async () => {
      const file = await upload(await jpeg(300, 200));
      const tmp = path.join(root, ".tmp");
      const staleTmp = path.join(tmp, "stale.upload");
      const freshTmp = path.join(tmp, "fresh.upload");
      await writeFile(staleTmp, "x");
      await writeFile(freshTmp, "x");
      const orphan = path.join(root, fixtures.community.id, crypto.randomUUID());
      await mkdir(orphan);
      await writeFile(path.join(orphan, "full.jpg"), "x");

      const twoDaysAgo = new Date(Date.now() - 2 * DAY);
      await utimes(staleTmp, twoDaysAgo, twoDaysAgo);
      await utimes(orphan, twoDaysAgo, twoDaysAgo);

      expect(await sweepStoredFiles()).toEqual({ deleted: 0, orphansRemoved: 1, tmpRemoved: 1 });
      expect(await readdir(tmp)).toEqual(["fresh.upload"]);
      await expect(stat(orphan)).rejects.toThrow();
      // The real file's folder is untouched.
      expect(await readdir(path.join(root, fixtures.community.id, file.id))).toEqual(["full.jpg"]);
    });
  });
});
