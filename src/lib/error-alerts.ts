import { sendOperatorAlert } from "@/lib/mailer";

// Tells whoever runs the server that something broke, instead of leaving it in
// a log nobody is reading. Three sources: requests that threw (Next's
// onRequestError, src/instrumentation.ts), API routes that answered 500
// (src/lib/api.ts), and scheduled jobs that failed (src/lib/scheduler). Off unless ERROR_EMAIL is set.
//
// The email says where and what kind, never the error's own message: a
// database error quotes the query's values, which are members' data, and email
// is not where that belongs. The reference and the time find the full error in
// the server's log.

const REPEAT_AFTER_MS = 6 * 60 * 60 * 1000;
// After an email that didn't go, the same failure may try again this soon.
const RETRY_AFTER_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_ALERTS_PER_DAY = 10;

// In memory on purpose: one process per community, and a restart forgetting
// what it has said costs one extra email.
let lastSent = new Map<string, number>();
let sentAt: number[] = [];

export function resetErrorAlerts() {
  lastSent = new Map();
  sentAt = [];
}

/** A refusal the app meant to give ("you can't claim this"), not a fault. */
function isRefusal(err: unknown): boolean {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === "number" && status < 500;
}

/**
 * `where` names the code, not the request: a route pattern or a job. A real
 * URL can carry a login token or a member's id.
 *
 * Never throws and never reports its own failure as an error to alert about,
 * so broken mail can't become a loop.
 */
export async function alertOperator(where: string, err: unknown, now = Date.now()): Promise<void> {
  const to = process.env.ERROR_EMAIL?.trim();
  if (!to || isRefusal(err)) return;

  const kind = err instanceof Error ? err.name : "Unknown error";
  const key = `${where} ${kind}`;
  const last = lastSent.get(key);
  if (last !== undefined && now - last < REPEAT_AFTER_MS) return;
  sentAt = sentAt.filter((at) => now - at < DAY_MS);
  if (sentAt.length >= MAX_ALERTS_PER_DAY) return;
  lastSent.set(key, now);
  sentAt.push(now);

  const digest = (err as { digest?: unknown } | null)?.digest;
  const lines = [
    "Something failed on your Orchard server.",
    "",
    `Where: ${where}`,
    `Kind: ${kind}`,
    `When: ${new Date(now).toISOString()}`,
    typeof digest === "string" ? `Reference: ${digest}` : null,
    "",
    "The details are in the server's log, not here, because they can include members' data:",
    "  docker compose logs --since 24h app",
    "",
    "The same failure is reported at most once every six hours.",
    sentAt.length === MAX_ALERTS_PER_DAY ? "This is the last alert for the next 24 hours, whatever else fails." : null,
  ];

  try {
    await sendOperatorAlert(to, {
      subject: `[Orchard error] ${where}`,
      body: lines.filter((line): line is string => line !== null).join("\n"),
    });
  } catch (sendErr) {
    console.error("[error-alerts] couldn't send the alert", sendErr);
    lastSent.set(key, now - REPEAT_AFTER_MS + RETRY_AFTER_MS);
    sentAt = sentAt.filter((at) => at !== now);
  }
}
