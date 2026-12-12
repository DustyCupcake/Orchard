import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireMember, requireWriteMember } from "@/lib/api";
import { editPendingEntry, listEntryEdits } from "@/lib/budget";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

// The history of a pending entry's edits, for whoever can see the entry.
export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const actor = await requireMember();
    const { id } = await params;
    return NextResponse.json({ edits: await listEntryEdits(actor, id) });
  } catch (err) {
    return errorResponse(err);
  }
}

// Whoever entered a pending entry changes it (amounts in cents); what it was is kept.
export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const actor = await requireWriteMember();
    const { id } = await params;
    return NextResponse.json({ entry: await editPendingEntry(actor, id, await request.json().catch(() => ({}))) });
  } catch (err) {
    return errorResponse(err);
  }
}
