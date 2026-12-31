import { alertOperator } from "@/lib/error-alerts";
import type { NextRequest } from "next/server";
import { getCurrentMember } from "@/lib/session";
import { NotFoundError } from "@/lib/errors";
import { openStoredFile } from "@/lib/storage";

export const dynamic = "force-dynamic";

// One rendition of a stored file (docs/plans/public-site-plan.md §5.3). A
// public file goes to anyone and is cached for a year — files never change in
// place, so that is safe. A members-only file needs a session in its
// community. Anything else is a plain 404, never a 403, so an id can't be
// probed for whether it exists.
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; variant: string }> },
) {
  const { id, variant } = await params;
  try {
    const viewer = await getCurrentMember();
    const opened = await openStoredFile(id, variant, viewer);
    return new Response(opened.stream, {
      headers: {
        "Content-Type": opened.variant.contentType,
        "Content-Length": String(opened.variant.byteSize),
        "Cache-Control":
          opened.file.visibility === "public"
            ? "public, max-age=31536000, immutable"
            : "private, max-age=3600",
        "Content-Disposition": "inline",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    if (err instanceof NotFoundError) {
      return new Response("Not found", { status: 404 });
    }
    console.error(err);
    void alertOperator("GET /api/files/[id]/[variant]", err);
    return new Response("Internal server error", { status: 500 });
  }
}
