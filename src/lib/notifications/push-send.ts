import { and, eq, sql } from "drizzle-orm";
import { sendNotification } from "web-push";
import { db } from "@/db";
import { pushSubscription } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { ConflictError, NotFoundError } from "../errors";
import { getPushConfig, type PushConfig } from "./push-config";
import { isAllowedPushEndpoint } from "./push-endpoints";
import { buildPushPayload, type PushMessage } from "./push-payload";

type Member = typeof memberTable.$inferSelect;
type SubscriptionRow = typeof pushSubscription.$inferSelect;

export type PushSendOptions = {
  // How long the push service may hold the message for a device that is off.
  ttlSeconds?: number;
  urgency?: "very-low" | "low" | "normal" | "high";
};

export type PushSendResult = {
  // The push service accepted it. That is not "the person saw it".
  sent: number;
  // The subscription is gone for good (the browser says 404/410, or the row's
  // endpoint is no longer an allowed host), so the row was deleted.
  removed: number;
  // Rejected or unreachable. The row stays unless it keeps failing.
  failed: number;
};

// Consecutive non-"gone" failures before a subscription is given up on. A push
// service having a bad hour must not cost a member their registration; a
// device that has been unreachable for this many sends is not coming back.
const MAX_CONSECUTIVE_FAILURES = 5;

type Transport = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
  config: PushConfig,
  options: Required<PushSendOptions>,
) => Promise<void>;

const webPushTransport: Transport = async (subscription, payload, config, options) => {
  await sendNotification(subscription, payload, {
    vapidDetails: { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey },
    TTL: options.ttlSeconds,
    urgency: options.urgency,
    timeout: 10_000,
  });
};

let transport: Transport = webPushTransport;

// The one seam: tests substitute the network call, everything else is real.
export function setPushTransportForTests(replacement: Transport | null) {
  transport = replacement ?? webPushTransport;
}

function statusOf(err: unknown): number | undefined {
  const status = (err as { statusCode?: unknown } | null)?.statusCode;
  return typeof status === "number" ? status : undefined;
}

// Never logs the endpoint (it is a bearer capability), only the row id.
async function sendToOne(
  row: SubscriptionRow,
  payload: string,
  config: PushConfig,
  options: Required<PushSendOptions>,
): Promise<"sent" | "removed" | "failed"> {
  // Re-checked at send time, not only at registration: the allowlist can be
  // tightened after rows exist, and a row that no longer passes is never called.
  if (!isAllowedPushEndpoint(row.endpoint)) {
    await db.delete(pushSubscription).where(eq(pushSubscription.id, row.id));
    return "removed";
  }

  try {
    await transport({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, payload, config, options);
    await db
      .update(pushSubscription)
      .set({ lastUsedAt: new Date(), failureCount: 0, lastError: null })
      .where(eq(pushSubscription.id, row.id));
    return "sent";
  } catch (err) {
    const status = statusOf(err);
    if (status === 404 || status === 410) {
      await db.delete(pushSubscription).where(eq(pushSubscription.id, row.id));
      return "removed";
    }

    const reason = status ? `push service answered ${status}` : String((err as Error)?.message ?? err).slice(0, 200);
    console.error(`[push] send to subscription ${row.id} failed: ${reason}`);
    const [updated] = await db
      .update(pushSubscription)
      .set({ failureCount: sql`${pushSubscription.failureCount} + 1`, lastError: reason })
      .where(eq(pushSubscription.id, row.id))
      .returning({ failureCount: pushSubscription.failureCount });
    if (updated && updated.failureCount >= MAX_CONSECUTIVE_FAILURES) {
      await db.delete(pushSubscription).where(eq(pushSubscription.id, row.id));
      return "removed";
    }
    return "failed";
  }
}

// Best-effort fan-out to a set of subscriptions: one bad device never stops the
// others, and nothing here throws into the caller. A no-op when push isn't
// configured on this server.
export async function sendPushToSubscriptions(
  rows: SubscriptionRow[],
  message: PushMessage,
  options: PushSendOptions = {},
): Promise<PushSendResult> {
  const result: PushSendResult = { sent: 0, removed: 0, failed: 0 };
  const config = getPushConfig();
  if (!config || rows.length === 0) return result;

  const payload = buildPushPayload(message);
  const resolved = { ttlSeconds: options.ttlSeconds ?? 86_400, urgency: options.urgency ?? "normal" } as const;

  const outcomes = await Promise.allSettled(rows.map((row) => sendToOne(row, payload, config, resolved)));
  for (const outcome of outcomes) {
    if (outcome.status === "fulfilled") result[outcome.value] += 1;
    else result.failed += 1;
  }
  return result;
}

// Every device a member has registered. The call slice B's dispatcher will make
// once it has decided a member wants to be rung.
export async function sendPushToMember(memberId: string, message: PushMessage, options: PushSendOptions = {}) {
  const rows = await db.select().from(pushSubscription).where(eq(pushSubscription.memberId, memberId));
  return sendPushToSubscriptions(rows, message, options);
}

// The "send a test" button: to the device the browser names, and only if it is
// the caller's own. High urgency and a short life, because a test that arrives
// ten minutes late tells the member nothing.
export async function sendTestPush(actor: Member, endpoint: string): Promise<PushSendResult> {
  if (!getPushConfig()) {
    throw new ConflictError("Push notifications aren't set up on this server yet");
  }
  const [row] = await db
    .select()
    .from(pushSubscription)
    .where(and(eq(pushSubscription.endpoint, endpoint), eq(pushSubscription.memberId, actor.id)));
  if (!row) {
    throw new NotFoundError("This device isn't registered for notifications. Turn them on first.");
  }

  const result = await sendPushToSubscriptions(
    [row],
    {
      title: "Notifications are on",
      body: "This is a test. You'll see things like this on this device when you've asked for them.",
      url: "/profile/notifications",
      tag: "push-test",
    },
    { ttlSeconds: 300, urgency: "high" },
  );
  if (result.sent === 0) {
    throw new ConflictError(
      result.removed > 0
        ? "This device's registration had expired and was removed. Turn notifications on again."
        : "The push service didn't accept the test. Try again in a moment.",
    );
  }
  return result;
}
