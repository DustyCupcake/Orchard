import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireWriteMember } from "@/lib/api";
import { setSharer, sharerInput } from "@/lib/budget";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

// Puts a member in or out of a shared budget's split (`{ memberId, sharing }`),
// whatever they said about coming. The holder only, enforced inside setSharer.
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const actor = await requireWriteMember();
    const { id } = await params;
    const body = sharerInput.parse(await request.json().catch(() => ({})));
    return NextResponse.json({ sharers: await setSharer(actor, id, body) });
  } catch (err) {
    return errorResponse(err);
  }
}
