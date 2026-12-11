import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { pushSubscription } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { AppError, ConflictError, NotFoundError } from "../errors";
import { describeDevice, endpointFingerprint, isAllowedPushEndpoint } from "./push-endpoints";
import { getPushConfig } from "./push-config";

type Member = typeof memberTable.$inferSelect;

// What a browser's PushSubscription.toJSON() gives us, plus whether the app is
// running from the home screen (which a user agent can't say). The two keys are
// base64url: 65 bytes for the P-256 point, 16 for the auth secret.
export const pushSubscriptionInput = z.object({
  endpoint: z.string().max(2048),
  keys: z.object({
    p256dh: z.string().regex(/^[A-Za-z0-9_-]{80,100}$/, "Not a valid push key"),
    auth: z.string().regex(/^[A-Za-z0-9_-]{16,32}$/, "Not a valid push key"),
  }),
  installed: z.boolean().optional(),
});

export type PushDevice = {
  id: string;
  label: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  // Several sends in a row have failed for a reason other than "gone". Shown as
  // "not reaching this device", so a dead subscription isn't mistaken for a
  // quiet inbox.
  failing: boolean;
  // See endpointFingerprint: lets the browser recognise its own row without
  // the server ever sending an endpoint to a page.
  fingerprint: string;
};

const FAILING_AFTER = 3;

// Self-service and never gated, like the rest of a member's own space. The
// member is always the actor and never a parameter. An endpoint that already
// exists *moves* to this member: a browser returns the same subscription to
// whoever uses it next, and a copy left with the previous member would keep
// delivering their notifications to a device someone else is now holding
// (docs/plans/push-notifications-plan.md, D9).
export async function registerPushSubscription(actor: Member, rawInput: unknown, userAgent: string | null) {
  if (!getPushConfig()) {
    throw new ConflictError("Push notifications aren't set up on this server yet");
  }
  const input = pushSubscriptionInput.parse(rawInput);
  if (!isAllowedPushEndpoint(input.endpoint)) {
    throw new AppError("That browser's push service isn't one this server can send through");
  }

  const label = describeDevice(userAgent, input.installed ?? false);
  const [row] = await db
    .insert(pushSubscription)
    .values({
      memberId: actor.id,
      endpoint: input.endpoint,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
      label,
    })
    .onConflictDoUpdate({
      target: pushSubscription.endpoint,
      set: {
        memberId: actor.id,
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
        label,
        failureCount: 0,
        lastError: null,
      },
    })
    .returning({ id: pushSubscription.id });
  return { id: row.id };
}

export async function listPushDevices(actor: Member): Promise<PushDevice[]> {
  const rows = await db
    .select()
    .from(pushSubscription)
    .where(eq(pushSubscription.memberId, actor.id))
    .orderBy(desc(pushSubscription.createdAt));
  return Promise.all(
    rows.map(async (row) => ({
      id: row.id,
      label: row.label,
      createdAt: row.createdAt,
      lastUsedAt: row.lastUsedAt,
      failing: row.failureCount >= FAILING_AFTER,
      fingerprint: await endpointFingerprint(row.endpoint),
    })),
  );
}

// Only ever the caller's own row: a member who guesses another's id gets the
// same "not found" as for an id that doesn't exist.
export async function removePushSubscription(actor: Member, id: string) {
  const removed = await db
    .delete(pushSubscription)
    .where(and(eq(pushSubscription.id, id), eq(pushSubscription.memberId, actor.id)))
    .returning({ id: pushSubscription.id });
  if (removed.length === 0) throw new NotFoundError("Device not found");
}

// What the browser calls for "turn off on this device" and when signing out.
// Idempotent and quiet: an endpoint that is already gone, or belongs to
// someone else, is simply not removed.
export async function removePushSubscriptionByEndpoint(actor: Member, endpoint: string): Promise<boolean> {
  const removed = await db
    .delete(pushSubscription)
    .where(and(eq(pushSubscription.endpoint, endpoint), eq(pushSubscription.memberId, actor.id)))
    .returning({ id: pushSubscription.id });
  return removed.length > 0;
}
