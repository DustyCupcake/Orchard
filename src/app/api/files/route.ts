import { NextResponse, type NextRequest } from "next/server";
import { errorResponse, requireWriteMember } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { IMAGE_MAX_BYTES } from "@/lib/storage/images";
import { storeUpload, storedFileUrl } from "@/lib/storage";

export const dynamic = "force-dynamic";

// Upload one image into Orchard's own file store
// (docs/plans/public-site-plan.md §5.2).
//
// The body is the file itself, not a multipart form: a form has to be parsed
// whole, and the app runs with a small heap, so the bytes are streamed
// straight to disk instead. What a form would have carried goes in the query
// string:
//
//   POST /api/files?purpose=public_site&consent=yes&name=<file name>
//   Content-Type: image/jpeg
//   <bytes>
//
// It lives under /api/ because src/proxy.ts doesn't run here, and a request
// that goes through the proxy has its body buffered and cut off at 10 MB.
// Who may upload is the purpose's own rule (src/lib/storage/purposes.ts).
export async function POST(request: NextRequest) {
  try {
    const actor = await requireWriteMember();

    const declaredLength = Number(request.headers.get("content-length") ?? "0");
    if (declaredLength > IMAGE_MAX_BYTES) {
      throw new AppError(`That file is too large. The limit is ${Math.round(IMAGE_MAX_BYTES / 1024 / 1024)} MB.`, 413);
    }

    const params = request.nextUrl.searchParams;
    const file = await storeUpload({
      actor,
      purpose: params.get("purpose") ?? "",
      body: request.body,
      originalName: params.get("name"),
      consentConfirmed: params.get("consent") === "yes",
    });

    return NextResponse.json(
      {
        file: {
          id: file.id,
          contentType: file.contentType,
          width: file.width,
          height: file.height,
          url: storedFileUrl(file.id),
          variants: file.variants.map((v) => ({
            name: v.name,
            width: v.width,
            height: v.height,
            url: storedFileUrl(file.id, v.name),
          })),
        },
      },
      { status: 201 },
    );
  } catch (err) {
    return errorResponse(err);
  }
}
