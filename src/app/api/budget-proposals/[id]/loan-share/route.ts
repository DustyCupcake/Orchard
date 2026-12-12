import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireWriteMember } from "@/lib/api";
import { loanShareInput, setProjectLoanShare } from "@/lib/budget";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

// How much of an event's project a loan covers, in basis points (`{ loanBp }`,
// 0–10000; docs/plans/budget-overhaul-plan.md B7). The budget's holder only,
// enforced inside setProjectLoanShare.
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const actor = await requireWriteMember();
    const { id } = await params;
    const body = loanShareInput.parse(await request.json().catch(() => ({})));
    return NextResponse.json({ proposal: await setProjectLoanShare(actor, id, body) });
  } catch (err) {
    return errorResponse(err);
  }
}
