import { and, asc, eq, lt, lte } from "drizzle-orm";
import { db } from "@/db";
import { admission, emailDelivery } from "@/db/schema";
import { resolvePrimaryEmail } from "../contact-methods";
import { getCategory, type CategoryKey } from "../notifications/catalogue";
import { resolveChannelsFor } from "../notifications/preferences";
import { getEmailKind } from "./kinds";
import { isOwedKind, rebuildEmail, type EmailParams, type OwedKind } from "./rebuild";

// Sending an email that is owed, and trying again when it doesn't go
// (docs/plans/community-voice-plan.md §4.4, step E4). Every platform email but
// the ones in NEVER_OWED (./rebuild.ts) goes through `sendOwedEmail`.
//
// "Sent" means the mail provider took it. A provider that accepts an email and
// can't deliver it later says so to the sender address, which Orchard doesn't read.

export type EmailDeliveryRow = typeof emailDelivery.$inferSelect;
export type AttemptOutcome =
  | "sent"
  // No mail provider is set up, so it only reached the console.
  | "logged"
  // It didn't go; it will be tried again.
  | "retrying"
  // It didn't go, and won't be tried again.
  | "failed"
  // Not worth sending any more.
  | "dropped";

const MINUTE_MS = 60_000;
// The pause after the first attempt, the second, and so on: about nine hours in
// all, long enough for a provider's outage or an evening's wrong password.
const RETRY_AFTER_MS = [5, 30, 120, 360].map((m) => m * MINUTE_MS);
export const MAX_ATTEMPTS = RETRY_AFTER_MS.length + 1;
// How long an attempt may take before another may take over. The mailer's own
// timeouts add up to well under a minute.
const LEASE_MS = 10 * MINUTE_MS;
export const DELIVERY_RETENTION_DAYS = 30;

type Recipient = { memberId: string; arrivalId?: undefined } | { arrivalId: string; memberId?: undefined };

/**
 * Record that this email is owed, and send it now. A failure doesn't throw: it
 * is tried again by `retryOwedEmails`, and the outcome says so. Call it after
 * what it is about has been saved.
 */
export async function sendOwedEmail<K extends OwedKind>(
  owed: { communityId: string; kind: K; params: EmailParams[K]; address?: string } & Recipient,
): Promise<AttemptOutcome> {
  const [row] = await db
    .insert(emailDelivery)
    .values({
      communityId: owed.communityId,
      kind: owed.kind,
      memberId: owed.memberId ?? null,
      arrivalId: owed.arrivalId ?? null,
      params: owed.params,
      attempts: 1,
      nextAttemptAt: new Date(Date.now() + LEASE_MS),
    })
    .returning();
  return attempt(row, { address: owed.address });
}

/** The job: every owed email whose time has come. Each is claimed, so two runs can't send one twice. */
export async function retryOwedEmails(now: Date = new Date()) {
  const due = await db
    .select()
    .from(emailDelivery)
    .where(and(eq(emailDelivery.status, "pending"), lte(emailDelivery.nextAttemptAt, now)))
    .orderBy(asc(emailDelivery.nextAttemptAt))
    .limit(200);
  const result = { due: due.length, sent: 0, retrying: 0, failed: 0, dropped: 0 };
  const queue = [...due];
  // A few at a time: a provider that is down makes each one wait for its timeout.
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      for (let row = queue.shift(); row; row = queue.shift()) {
        try {
          const outcome = await retryOne(row, now);
          if (outcome) result[outcome === "logged" ? "dropped" : outcome]++;
        } catch (err) {
          console.error(`[email] could not retry ${row.kind} (${row.id})`, err);
        }
      }
    }),
  );
  return result;
}

async function retryOne(row: EmailDeliveryRow, now: Date): Promise<AttemptOutcome | null> {
  // The process stopped during the last attempt it was allowed.
  if (row.attempts >= MAX_ATTEMPTS) return (await settle(row, "failed")) ? "failed" : null;
  const [claimed] = await db
    .update(emailDelivery)
    .set({ attempts: row.attempts + 1, nextAttemptAt: new Date(now.getTime() + LEASE_MS) })
    .where(and(eq(emailDelivery.id, row.id), eq(emailDelivery.status, "pending"), eq(emailDelivery.attempts, row.attempts)))
    .returning();
  return claimed ? attempt(claimed, { later: true, now }) : null;
}

/** Send a failed one again because somebody asked, with the same tries ahead of it as the first time. */
export async function resendFailed(id: string): Promise<AttemptOutcome | null> {
  const [claimed] = await db
    .update(emailDelivery)
    .set({ status: "pending", attempts: 1, nextAttemptAt: new Date(Date.now() + LEASE_MS), settledAt: null, dealtWithAt: null })
    .where(and(eq(emailDelivery.id, id), eq(emailDelivery.status, "failed")))
    .returning();
  return claimed ? attempt(claimed, { later: true }) : null;
}

/** Once a day: rows are kept for 30 days, whatever became of them (§4.4). */
export async function purgeOldDeliveries(now: Date = new Date()) {
  const gone = await db
    .delete(emailDelivery)
    .where(lt(emailDelivery.createdAt, new Date(now.getTime() - DELIVERY_RETENTION_DAYS * 24 * 60 * MINUTE_MS)))
    .returning({ id: emailDelivery.id });
  return { deleted: gone.length };
}

async function attempt(
  row: EmailDeliveryRow,
  opts: { address?: string; later?: boolean; now?: Date },
): Promise<AttemptOutcome> {
  let accepted: unknown;
  let after: (() => Promise<unknown>) | undefined;
  try {
    const address = opts.address ?? (await addressOf(row));
    const mail =
      address && isOwedKind(row.kind)
        ? await rebuildEmail(row.kind, row.params, { address, memberId: row.memberId, arrivalId: row.arrivalId, owedSince: row.createdAt })
        : null;
    if (!mail || (opts.later && (mail.stale || !(await stillWanted(row, mail.category))))) {
      await settle(row, "dropped");
      return "dropped";
    }
    accepted = await mail.send();
    after = mail.after;
  } catch (err) {
    const final = row.attempts >= MAX_ATTEMPTS || refusesRecipient(err);
    console.error(`[email] ${row.kind} (${row.id}) wasn't sent, attempt ${row.attempts}${final ? ", giving up" : ""}`, err);
    if (final) {
      await settle(row, "failed");
      return "failed";
    }
    await db
      .update(emailDelivery)
      .set({ nextAttemptAt: new Date((opts.now ?? new Date()).getTime() + RETRY_AFTER_MS[row.attempts - 1]) })
      .where(stillThis(row));
    return "retrying";
  }
  // It went. Nothing after this may count as a failed attempt, or it would go twice.
  try {
    await settle(row, accepted === "logged" ? "dropped" : "sent");
    await after?.();
  } catch (err) {
    console.error(`[email] ${row.kind} (${row.id}) was sent, but that couldn't be recorded`, err);
  }
  return accepted === "logged" ? "logged" : "sent";
}

const stillThis = (row: EmailDeliveryRow) =>
  and(eq(emailDelivery.id, row.id), eq(emailDelivery.status, "pending"), eq(emailDelivery.attempts, row.attempts));

async function settle(row: EmailDeliveryRow, status: "sent" | "failed" | "dropped"): Promise<boolean> {
  const done = await db
    .update(emailDelivery)
    .set({ status, settledAt: new Date() })
    .where(stillThis(row))
    .returning({ id: emailDelivery.id });
  return done.length > 0;
}

async function addressOf(row: EmailDeliveryRow): Promise<string | null> {
  if (row.memberId) return resolvePrimaryEmail(row.memberId);
  if (!row.arrivalId) return null;
  const [arrival] = await db.select({ email: admission.email }).from(admission).where(eq(admission.id, row.arrivalId));
  return arrival?.email ?? null;
}

// A member may have turned these emails off between two attempts. The first was
// already checked, by notify().
async function stillWanted(row: EmailDeliveryRow, sentUnder?: CategoryKey): Promise<boolean> {
  if (!row.memberId || !isOwedKind(row.kind)) return true;
  const { delivery } = getEmailKind(row.kind);
  const key = sentUnder ?? (typeof delivery === "string" && delivery !== "transactional" ? delivery : null);
  const category = key ? getCategory(key) : undefined;
  if (!category) return true;
  return (await resolveChannelsFor([row.memberId], category)).get(row.memberId)?.email ?? false;
}

// The mail server says this address can't be written to, for good (an SMTP 5xx
// answer to the recipient). Anything else may be the provider's trouble or ours.
function refusesRecipient(err: unknown): boolean {
  const { command, responseCode } = (err ?? {}) as { command?: unknown; responseCode?: unknown };
  return command === "RCPT TO" && typeof responseCode === "number" && responseCode >= 500;
}
