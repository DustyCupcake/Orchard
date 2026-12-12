import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireMember } from "@/lib/api";
import { getSharedBalances } from "@/lib/budget";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

// Who owes whom in a shared budget, and the payments that would settle it.
// Everyone sharing it, anyone who paid or was paid, and the holders get it all;
// anyone else the total only.
export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const actor = await requireMember();
    const { id } = await params;
    return NextResponse.json({ shared: await getSharedBalances(actor, id) });
  } catch (err) {
    return errorResponse(err);
  }
}
