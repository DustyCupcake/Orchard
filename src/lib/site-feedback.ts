import { eq } from "drizzle-orm";
import { db } from "@/db";
import { community, member as memberTable } from "@/db/schema";
import { resolvePrimaryEmail } from "@/lib/contact-methods";
import { AppError } from "@/lib/errors";
import { sendFeedbackEmail } from "@/lib/mailer";

// The bug button's form: a member tells whoever runs this deployment about a
// problem or an idea, from inside the app, with no GitHub account involved.
// It goes by email rather than into an issue tracker because the person on the
// other end is one human who already reads their inbox, and because an issue
// would need a token with write access to a repository sitting in the app's
// environment. Nothing is stored: the email is the record.

type Member = typeof memberTable.$inferSelect;

export const FEEDBACK_KINDS = ["bug", "idea", "other"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

export const FEEDBACK_KIND_LABELS: Record<FeedbackKind, string> = {
  bug: "Something's not working",
  idea: "An idea",
  other: "Something else",
};

export const FEEDBACK_MESSAGE_MAX = 4000;

// Per member, in memory. This is a courtesy against a stuck double-submit or a
// runaway script filling an inbox, not an abuse defence (the form is behind
// login), so a restart resetting it is fine and a table would be overbuilt.
const RATE_LIMIT = 5;
const RATE_WINDOW_MS = 60 * 60 * 1000;
const recentSends = new Map<string, number[]>();

export function resetFeedbackRateLimit() {
  recentSends.clear();
}

function checkRateLimit(memberId: string, now: number) {
  const recent = (recentSends.get(memberId) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= RATE_LIMIT) {
    throw new AppError("You've sent a few messages already. Please try again in a while.", 429);
  }
  recent.push(now);
  recentSends.set(memberId, recent);
}

// The page the member was on, as a path only. It arrives from the browser, so
// it is trusted for nothing but being shown to the person reading the email.
function cleanPath(raw: string | null | undefined): string | null {
  if (!raw || !raw.startsWith("/")) return null;
  return raw.slice(0, 300).replace(/[\r\n]+/g, " ");
}

export function feedbackRecipient(): string | null {
  return process.env.FEEDBACK_EMAIL?.trim() || process.env.DOMAIN_EMAIL?.trim() || null;
}

export async function submitSiteFeedback(
  actor: Member,
  input: { kind: string; message: string; path?: string | null; userAgent?: string | null },
  now = Date.now(),
) {
  const kind = (FEEDBACK_KINDS as readonly string[]).includes(input.kind) ? (input.kind as FeedbackKind) : null;
  if (!kind) throw new AppError("Choose what this is about.");

  const message = input.message.trim();
  if (!message) throw new AppError("Tell us what happened, or what you have in mind.");
  if (message.length > FEEDBACK_MESSAGE_MAX) {
    throw new AppError(`That's a bit long. Please keep it under ${FEEDBACK_MESSAGE_MAX} characters.`);
  }

  const to = feedbackRecipient();
  if (!to) throw new AppError("Feedback isn't set up on this site yet. Please tell someone who runs it.", 503);

  checkRateLimit(actor.id, now);

  const [c] = await db.select({ name: community.name }).from(community).where(eq(community.id, actor.communityId));
  const replyTo = await resolvePrimaryEmail(actor.id);
  const path = cleanPath(input.path);
  const firstLine = message.split("\n")[0].slice(0, 80);

  const body = [
    message,
    "",
    "—",
    `From: ${actor.name}${replyTo ? ` <${replyTo}>` : " (no email on file, so replying won't reach them)"}`,
    c ? `Community: ${c.name}` : null,
    path ? `Page: ${path}` : null,
    input.userAgent ? `Browser: ${input.userAgent.slice(0, 300).replace(/[\r\n]+/g, " ")}` : null,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");

  await sendFeedbackEmail(to, {
    subject: `[Orchard ${kind}] ${firstLine}`,
    body,
    replyTo,
  });
}
