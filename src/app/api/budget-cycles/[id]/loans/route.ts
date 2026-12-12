import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireMember, requireWriteMember } from "@/lib/api";
import { getBudgetCycle, getCommunityLoans, recordEntry, recordEntryInput } from "@/lib/budget";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

// What the community owes its lenders (B7). The totals are every member's; who
// lent what only the holder's, or the lender's own.
export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const actor = await requireMember();
    const { id } = await params;
    const budget = await getBudgetCycle(actor, id);
    return NextResponse.json({ loans: await getCommunityLoans(actor, budget.cycleId) });
  } catch (err) {
    return errorResponse(err);
  }
}

// Records a loan coming in (`kind: "loan"`) or a repayment going out
// (`kind: "loan_repayment"`), with its lender: `lenderMemberId` or `lenderName`.
// The event budget's holder only, enforced inside recordEntry.
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const actor = await requireWriteMember();
    const { id } = await params;
    const body = recordEntryInput.parse(await request.json().catch(() => ({})));
    if (body.kind !== "loan" && body.kind !== "loan_repayment") {
      return NextResponse.json({ error: "Use kind \"loan\" or \"loan_repayment\"; other entries go to /entries" }, { status: 400 });
    }
    return NextResponse.json({ entry: await recordEntry(actor, id, body) }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
