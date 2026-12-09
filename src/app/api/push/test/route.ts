import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, requireWriteMember } from "@/lib/api";
import { sendTestPush } from "@/lib/notifications/push-send";

export const dynamic = "force-dynamic";

const testInput = z.object({ endpoint: z.string().max(2048) });

// "Send a test notification" to the device the browser names. Only that
// device, and only if it is the caller's own.
export async function POST(request: NextRequest) {
  try {
    const actor = await requireWriteMember();
    const { endpoint } = testInput.parse(await request.json());
    const result = await sendTestPush(actor, endpoint);
    return NextResponse.json({ result });
  } catch (err) {
    return errorResponse(err);
  }
}
