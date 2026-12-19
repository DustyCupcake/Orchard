import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { storedFile } from "@/db/schema";
import { storedFileUrl } from "../storage";

/**
 * How to show each of these site images: the copies it really has (a small
 * photo has no wider copies, slice A never upscales), as `src` and `srcSet`.
 * An id with no file, such as one removed for consent, has no entry.
 */
export async function siteImageSources(communityId: string, ids: string[]) {
  const map = new Map<string, { src: string; srcSet: string }>();
  if (ids.length === 0) return map;
  const rows = await db
    .select({ id: storedFile.id, variants: storedFile.variants })
    .from(storedFile)
    .where(and(eq(storedFile.communityId, communityId), inArray(storedFile.id, [...new Set(ids)])));
  for (const row of rows) {
    const variants = [...row.variants].sort((a, b) => a.width - b.width);
    const medium = variants.find((v) => v.width >= 960) ?? variants[variants.length - 1];
    if (!medium) continue;
    map.set(row.id, {
      src: storedFileUrl(row.id, medium.name),
      srcSet: variants.map((v) => `${storedFileUrl(row.id, v.name)} ${v.width}w`).join(", "),
    });
  }
  return map;
}
