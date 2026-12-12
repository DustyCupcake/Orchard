import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireWriteMember } from "@/lib/api";
import { publishBudgetAsk } from "@/lib/budget";
import { z } from "zod";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

// The owner publishes what each person is asked to contribute to this event, in
// cents, or takes it back with null. An average, not a bill; publishing records
// the tiers it was set against (docs/plans/budget-overhaul-plan.md B9).
// Owner-only and only while the budget is open, both enforced inside
// publishBudgetAsk.
export async function PUT(request: NextRequest, { params }: Params) {
  try {
    const actor = await requireWriteMember();
    const { id } = await params;
    const { contributionPerMember } = z
      .object({ contributionPerMember: z.number().int().nonnegative().nullable() })
      .parse(await request.json());
    const budget = await publishBudgetAsk(actor, id, { amount: contributionPerMember });
    return NextResponse.json({
      contributionPerMember: budget.contributionPerMember,
      publishedTiers: budget.publishedTiers,
      publishedPeople: budget.publishedPeople,
      publishedAt: budget.publishedAt,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
