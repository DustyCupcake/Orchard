import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireWriteMember } from "@/lib/api";
import { paymentInput, recordPayment } from "@/lib/budget";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

// A payment made to settle up a shared budget: `{ from, to, amount, occurredOn,
// note? }`, sides as "m:<member id>", "pot" or "fund". Confirm or reject one with
// POST /api/budget-entries/[id]/confirm or /reject, as whoever was paid.
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const actor = await requireWriteMember();
    const { id } = await params;
    const body = paymentInput.parse(await request.json().catch(() => ({})));
    return NextResponse.json({ payment: await recordPayment(actor, id, body) }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
