import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireMember, requireWriteMember } from "@/lib/api";
import { deleteBudgetSection, getBudgetSection, moveBudgetSection, sectionInput, updateBudgetSection } from "@/lib/budget";
import { z } from "zod";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

// One section with its lines. Open to every member.
export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const actor = await requireMember();
    const { id } = await params;
    const { view, people } = await getBudgetSection(actor, id);
    return NextResponse.json({ section: view, people });
  } catch (err) {
    return errorResponse(err);
  }
}

// The holder changes anything; the section's manager only its description and
// contingency. `{ "move": "up" | "down" }` reorders it (the holder's).
export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const actor = await requireWriteMember();
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const move = z.object({ move: z.enum(["up", "down"]) }).safeParse(body);
    if (move.success) {
      await moveBudgetSection(actor, id, move.data.move);
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ section: await updateBudgetSection(actor, id, sectionInput.partial().parse(body)) });
  } catch (err) {
    return errorResponse(err);
  }
}

// The holder only, and not once money has been entered against its lines.
export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    const actor = await requireWriteMember();
    const { id } = await params;
    await deleteBudgetSection(actor, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
