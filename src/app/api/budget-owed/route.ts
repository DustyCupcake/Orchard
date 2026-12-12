import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireMember, requireWriteMember } from "@/lib/api";
import { getOwed, payBack } from "@/lib/budget";

export const dynamic = "force-dynamic";

// Who a budget owes (?budgetCycleId=, or none for the community's own budget).
// The holder sees everyone; anyone else only themselves.
export async function GET(request: NextRequest) {
  try {
    const actor = await requireMember();
    const budgetCycleId = request.nextUrl.searchParams.get("budgetCycleId") || null;
    return NextResponse.json({ owed: await getOwed(actor, budgetCycleId) });
  } catch (err) {
    return errorResponse(err);
  }
}

// The holder pays someone back: { budgetCycleId, memberId, amount (cents), how: "paid" | "contribution" }.
export async function POST(request: NextRequest) {
  try {
    const actor = await requireWriteMember();
    const body = await request.json().catch(() => ({}));
    const { budgetCycleId = null, ...input } = body ?? {};
    await payBack(actor, budgetCycleId, input);
    return NextResponse.json({ owed: await getOwed(actor, budgetCycleId) });
  } catch (err) {
    return errorResponse(err);
  }
}
