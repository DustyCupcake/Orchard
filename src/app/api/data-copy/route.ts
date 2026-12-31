import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireWriteMember } from "@/lib/api";
import { makeDataCopyFor, makeOwnDataCopy, type DataCopy } from "@/lib/data-export";
import { AppError } from "@/lib/errors";
import { z } from "zod";

export const dynamic = "force-dynamic";

const download = ({ filename, body }: DataCopy) =>
  new NextResponse(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });

// The signed-in member's own data. Refused in View-as, like a write: whoever is
// looking at the app as somebody must not walk away with a file.
export async function GET() {
  try {
    return download(await makeOwnDataCopy(await requireWriteMember()));
  } catch (err) {
    return errorResponse(err);
  }
}

// An administrator's copy for somebody else, from the form at /settings/data-copy.
// The browser stays on that page when a file comes back; a refusal goes back to it.
export async function POST(request: NextRequest) {
  try {
    const actor = await requireWriteMember();
    const memberId = z.string().uuid("Choose whose data to copy").parse((await request.formData()).get("memberId"));
    return download(await makeDataCopyFor(actor, memberId));
  } catch (err) {
    const message = err instanceof z.ZodError ? err.issues[0].message : err instanceof AppError ? err.message : null;
    if (message === null) return errorResponse(err);
    // Relative, because behind the proxy this server doesn't know its own address.
    return new NextResponse(null, { status: 303, headers: { Location: `/settings/data-copy?error=${encodeURIComponent(message)}` } });
  }
}
