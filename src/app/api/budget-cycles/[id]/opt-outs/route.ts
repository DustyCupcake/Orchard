import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireWriteMember } from "@/lib/api";
import { optOutInput, setOptOut } from "@/lib/budget";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

// "I didn't have this" (`{ lineId | entryId, out, memberId? }`). Your own to
// say, or the holder's for someone else — enforced inside setOptOut.
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const actor = await requireWriteMember();
    const { id } = await params;
    const body = optOutInput.parse(await request.json().catch(() => ({})));
    await setOptOut(actor, id, body);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
