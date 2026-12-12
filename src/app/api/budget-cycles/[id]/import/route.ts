import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, requireWriteMember } from "@/lib/api";
import { importInput, importRows, previewImport } from "@/lib/budget";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const body = importInput.extend({ dryRun: z.boolean().optional() });

// Paste or CSV into an event's budget (B15). With `dryRun`, the preview: every
// row, what it would become and what is wrong with it, nothing written. Without
// it, the rows the choices leave ticked are imported, or none are if a ticked
// row has a problem.
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const actor = await requireWriteMember();
    const { id } = await params;
    const input = body.parse(await request.json());
    if (input.dryRun) {
      return NextResponse.json({ preview: await previewImport(actor, id, input.text, input.choices ?? {}) });
    }
    return NextResponse.json({ result: await importRows(actor, id, input) }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
