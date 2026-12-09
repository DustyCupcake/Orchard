import { NextResponse } from "next/server";
import { errorResponse, requireMember } from "@/lib/api";
import { getPushConfig } from "@/lib/notifications";

export const dynamic = "force-dynamic";

// The VAPID public key the browser subscribes against. Not secret, but served
// at runtime rather than inlined at build time so one Docker image works for
// every deployment (docs/plans/push-notifications-plan.md, D10). 404 when this
// server has no keys: the profile reads that as "push isn't set up here".
export async function GET() {
  try {
    await requireMember();
    const config = getPushConfig();
    if (!config) {
      return NextResponse.json({ error: "Push notifications aren't set up on this server yet" }, { status: 404 });
    }
    return NextResponse.json({ publicKey: config.publicKey });
  } catch (err) {
    return errorResponse(err);
  }
}
