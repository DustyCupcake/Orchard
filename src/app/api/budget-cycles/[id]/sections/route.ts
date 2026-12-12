import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireMember, requireWriteMember } from "@/lib/api";
import { addSectionsFromBranches, createBudgetSection, getBudgetSections, sectionInput } from "@/lib/budget";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

// An event's budget, section by section: each line with its estimate, what was
// spent on it and what it counts as, the people counted and the tiers. Open to
// every member, like the Budget page. Amounts are cents.
export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const actor = await requireMember();
    const { id } = await params;
    return NextResponse.json(await getBudgetSections(actor, id));
  } catch (err) {
    return errorResponse(err);
  }
}

// The budget's holder adds a section. `{ "fromBranches": true }` instead adds
// one per branch, while the budget has none.
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const actor = await requireWriteMember();
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    if (body && typeof body === "object" && (body as { fromBranches?: unknown }).fromBranches === true) {
      return NextResponse.json({ sections: await addSectionsFromBranches(actor, id) }, { status: 201 });
    }
    return NextResponse.json({ section: await createBudgetSection(actor, id, sectionInput.parse(body)) }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
