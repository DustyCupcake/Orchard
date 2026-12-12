import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireWriteMember } from "@/lib/api";
import { budgetModeInput, setBudgetMode } from "@/lib/budget";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

// Pooled or shared (`{ mode }`; docs/plans/budget-overhaul-plan.md §6). The
// event budget's holder only, and only while nothing is entered — enforced
// inside setBudgetMode.
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const actor = await requireWriteMember();
    const { id } = await params;
    const body = budgetModeInput.parse(await request.json().catch(() => ({})));
    return NextResponse.json({ budget: await setBudgetMode(actor, id, body) });
  } catch (err) {
    return errorResponse(err);
  }
}
