import path from "node:path";
import sharp, { type Metadata, type ResizeOptions } from "sharp";
import type { StoredFileVariant } from "@/db/schema";
import { AppError } from "../errors";

// Every uploaded image is decoded and written out again, never stored as sent
// (docs/plans/public-site-plan.md §5.2). Re-encoding is what strips the
// metadata a phone photo carries — EXIF, including GPS location — since sharp
// drops all metadata from its output unless told to keep it. It also bounds
// what the store holds: the longest side is capped, and the narrower
// renditions a page's `srcset` wants are made once here rather than on every
// request.

export { IMAGE_ACCEPT, IMAGE_MAX_BYTES } from "./image-limits";

/** The longest side of the `full` variant. */
export const FULL_MAX_EDGE = 2400;
/** Narrower renditions, by width. One is only made when it is narrower than
 *  the full variant, so a small image doesn't get upscaled copies. */
export const VARIANT_WIDTHS = [480, 960, 1600] as const;

// A decoded image costs about four bytes a pixel in native memory, outside
// the Node heap. 50 megapixels is above what phones save by default and keeps
// one decode to roughly 200 MB on a small server; JPEG's shrink-on-load
// usually keeps the real figure well below that.
const MAX_INPUT_PIXELS = 50_000_000;

const ACCEPTED_FORMATS = new Set(["jpeg", "png", "webp", "heif"]);

// One re-encode at a time, server-wide. sharp already uses several threads
// for one image; two at once on a small server is how the app container runs
// out of memory.
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work);
  queue = run.catch(() => undefined);
  return run;
}

/** A stored image as a small PNG for an email's header, twice the 48 px it is
 *  shown at: transparent uploads are kept as WebP, which Outlook can't show. */
export function renderEmailPng(sourcePath: string): Promise<Buffer> {
  return oneAtATime(() =>
    sharp(sourcePath, { limitInputPixels: MAX_INPUT_PIXELS })
      .resize({ width: 480, height: 96, fit: "inside", withoutEnlargement: true })
      .png()
      .toBuffer(),
  );
}

export type ProcessedImage = {
  variants: StoredFileVariant[];
  full: StoredFileVariant;
};

/** Decodes the image at `sourcePath`, checks it is a format we take, and
 *  writes the `full` variant and the narrower ones into `outDir`. Throws an
 *  AppError (shown to the uploader) for anything that isn't an accepted image. */
export function processImage(sourcePath: string, outDir: string): Promise<ProcessedImage> {
  return oneAtATime(async () => {
    let metadata: Metadata;
    try {
      metadata = await sharp(sourcePath, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
    } catch {
      throw new AppError("That file isn't an image we can read. Use a JPEG, PNG, WebP or AVIF.", 415);
    }

    // Checked by content, not by the name or the declared type. HEIF is the
    // container AVIF uses; only its AV1 flavour is AVIF, and HEVC (an iPhone's
    // HEIC) isn't something the bundled decoder reads.
    const format = metadata.format ?? "";
    if (!ACCEPTED_FORMATS.has(format) || (format === "heif" && metadata.compression !== "av1")) {
      throw new AppError("That file type isn't accepted. Use a JPEG, PNG, WebP or AVIF.", 415);
    }
    if (!metadata.width || !metadata.height) {
      throw new AppError("That image has no size, so it can't be used.", 415);
    }
    if (metadata.width * metadata.height > MAX_INPUT_PIXELS) {
      throw new AppError("That image is too large. Use one under 50 megapixels.", 413);
    }

    // A photo with transparency keeps it (WebP); everything else is JPEG,
    // which every browser, mail client and link preview reads.
    const keepAlpha = Boolean(metadata.hasAlpha);
    const contentType = keepAlpha ? "image/webp" : "image/jpeg";
    const ext = keepAlpha ? "webp" : "jpg";

    const render = async (name: string, resize: ResizeOptions): Promise<StoredFileVariant> => {
      // .rotate() with no angle applies the EXIF orientation before the
      // metadata is dropped, so a portrait phone photo stays upright.
      let pipeline = sharp(sourcePath, { limitInputPixels: MAX_INPUT_PIXELS }).rotate().resize(resize);
      pipeline = keepAlpha
        ? pipeline.webp({ quality: 85 })
        : pipeline.flatten({ background: "#ffffff" }).jpeg({ quality: 82, mozjpeg: true });
      const info = await pipeline.toFile(path.join(/* turbopackIgnore: true */ outDir, `${name}.${ext}`));
      return { name, width: info.width, height: info.height, byteSize: info.size, contentType, ext };
    };

    const full = await render("full", {
      width: FULL_MAX_EDGE,
      height: FULL_MAX_EDGE,
      fit: "inside",
      withoutEnlargement: true,
    });
    const variants: StoredFileVariant[] = [full];
    for (const width of VARIANT_WIDTHS) {
      if (width < full.width) {
        variants.push(await render(String(width), { width }));
      }
    }

    return { variants, full };
  });
}
