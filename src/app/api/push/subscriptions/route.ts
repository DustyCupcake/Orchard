import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, requireMember, requireWriteMember } from "@/lib/api";
import { listPushDevices, registerPushSubscription, removePushSubscriptionByEndpoint } from "@/lib/notifications";

export const dynamic = "force-dynamic";

// The caller's own devices. Never includes an endpoint: see
// src/db/schema/push-subscription.ts.
export async function GET() {
  try {
    const actor = await requireMember();
    return NextResponse.json({ devices: await listPushDevices(actor) });
  } catch (err) {
    return errorResponse(err);
  }
}

// Register (or move to this member) the device the browser just subscribed.
export async function POST(request: NextRequest) {
  try {
    const actor = await requireWriteMember();
    const device = await registerPushSubscription(actor, await request.json(), request.headers.get("user-agent"));
    return NextResponse.json({ device }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}

const removeInput = z.object({ endpoint: z.string().max(2048) });

// "Turn off on this device" and the sign-out cleanup: the browser names its own
// endpoint. Idempotent, so a repeat or a stale endpoint is a quiet success.
export async function DELETE(request: NextRequest) {
  try {
    const actor = await requireWriteMember();
    const { endpoint } = removeInput.parse(await request.json());
    await removePushSubscriptionByEndpoint(actor, endpoint);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return errorResponse(err);
  }
}
