import { NextResponse } from "next/server";
import { errorResponse, requireWriteMember } from "@/lib/api";
import { confirmContinuing } from "@/lib/tasks";

export const dynamic = "force-dynamic";

// "Still doing this" — a holder confirming they are continuing a task that asks
// for it (permissions overhaul plan §2.6).
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireWriteMember();
    const { id } = await params;
    const result = await confirmContinuing(actor, id);
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
