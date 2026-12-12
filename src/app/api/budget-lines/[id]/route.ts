import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireWriteMember } from "@/lib/api";
import { deleteBudgetLine, lineInput, moveBudgetLine, setBudgetLineDone, updateBudgetLine } from "@/lib/budget";
import { z } from "zod";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

// The section's manager or the budget's holder. `{ "done": true | false }`
// marks the line done or undoes it; `{ "move": "up" | "down" }` reorders it;
// anything else replaces the line's details (amounts in cents).
export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const actor = await requireWriteMember();
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const done = z.object({ done: z.boolean() }).strict().safeParse(body);
    if (done.success) return NextResponse.json({ line: await setBudgetLineDone(actor, id, done.data.done) });
    const move = z.object({ move: z.enum(["up", "down"]) }).strict().safeParse(body);
    if (move.success) {
      await moveBudgetLine(actor, id, move.data.move);
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ line: await updateBudgetLine(actor, id, lineInput.parse(body)) });
  } catch (err) {
    return errorResponse(err);
  }
}

// Not once money has been entered against it.
export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    const actor = await requireWriteMember();
    const { id } = await params;
    await deleteBudgetLine(actor, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
