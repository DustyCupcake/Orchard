import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireMember } from "@/lib/api";
import { exportBudgetCsv } from "@/lib/budget";
import { AppError } from "@/lib/errors";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

// CSV of an event's budget (B15): ?what=lines (estimate against actual),
// ledger, or owed. Each shows what the page shows this person and no more.
export async function GET(request: NextRequest, { params }: Params) {
  try {
    const actor = await requireMember();
    const { id } = await params;
    const what = request.nextUrl.searchParams.get("what") ?? "ledger";
    if (what !== "lines" && what !== "ledger" && what !== "owed") {
      throw new AppError("Export lines, ledger or owed");
    }
    const { filename, csv } = await exportBudgetCsv(actor, id, what);
    // The byte-order mark makes Excel read accents as UTF-8.
    return new NextResponse(`﻿${csv}\r\n`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
