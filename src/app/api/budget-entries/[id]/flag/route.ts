import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireWriteMember } from "@/lib/api";
import { flagEntry, flagEntryInput } from "@/lib/budget";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

// The budget's holder only: mark a counted entry to look at again. It still counts.
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const actor = await requireWriteMember();
    const { id } = await params;
    const body = flagEntryInput.parse(await request.json().catch(() => ({})));
    return NextResponse.json({ entry: await flagEntry(actor, id, body) });
  } catch (err) {
    return errorResponse(err);
  }
}

// Clear the flag.
export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    const actor = await requireWriteMember();
    const { id } = await params;
    return NextResponse.json({ entry: await flagEntry(actor, id, null) });
  } catch (err) {
    return errorResponse(err);
  }
}
