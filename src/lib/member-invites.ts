import { and, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db } from "@/db";
import { admission, community, existingMemberInvite, member, memberIdentity } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { checkContent, renderContentText } from "./content";
import { AppError, ConflictError, NotFoundError } from "./errors";
import { resolvePrimaryEmail, seedPrimaryContactMethod } from "./contact-methods";
import { renderEmailHtml, type WrittenBody } from "./email/html";
import { frameEmail } from "./email/render";
import { sendMemberInviteEmail } from "./mailer";
import { findExistingMemberByLoginEmail, preferredMemberName } from "./member";
import { publicAppUrl } from "./public-url";
import { requireAdmins } from "./settings/admins";
import { createsAccountsOnAdmit } from "./sign-in/provision";
import { recordSettingChanges } from "./settings/history";
import { generateToken, hashToken } from "./token";
import { getCommunityTerms, getLiveVoice } from "./voice";
import { emailLook } from "./voice/theme";

type Member = typeof memberTable.$inferSelect;
type InviteRow = typeof existingMemberInvite.$inferSelect;

// docs/plans/archive/existing-member-invites-plan.md. An administrator's personal,
// mailed invitation for somebody the community already knows. The invitation
// is a promise and the account is made by the person who accepts it: nothing
// exists for them — no member, no identity, no account at the sign-in
// provider — until they use their link (D2, D5).

export const MEMBER_INVITE_EXPIRY_DAYS = [7, 30, 90] as const;
export const DEFAULT_MEMBER_INVITE_EXPIRY_DAYS = 30;
// A bound on one send, so a pasted spreadsheet can't turn a request into a
// minutes-long run of one mail after another.
export const MAX_MEMBER_INVITES_PER_SEND = 500;
// Where the person's page lives (slice B). Kept in one place so the link in the
// email and the route can't drift apart; the plan lists the name as open.
export const MEMBER_INVITE_PATH = "/member-invite";

// Written in the content format (docs/plans/community-voice-plan.md §3.1), as the
// fields `member_invite.subject` and `member_invite.body` declare it.
export const DEFAULT_MEMBER_INVITE_SUBJECT = "{writer} is inviting you to {community}";
export const DEFAULT_MEMBER_INVITE_BODY = [
  "Hello {name},",
  "",
  "{writer} is inviting you to create your account on {community}'s platform. You're already part of the community, and this link takes you straight to making your account:",
  "",
  "[button: Create your account]({link})",
  "",
  "It's your own link, made for this email address, so please don't forward it. It works once.",
].join("\n");

const NOT_CONFIGURED = "Mail isn't set up on this installation, so nothing was sent";
const ALREADY_A_MEMBER = "This email already belongs to a member — log in instead";

// ---------------------------------------------------------------------------
// Reading a pasted list
// ---------------------------------------------------------------------------

export type InviteRecipient = { email: string; name: string | null };

const ADDRESS = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
// `Name <email>` or `"Name, with a comma" <email>`: found first, and taken out of
// the line, so a comma inside a quoted name isn't mistaken for a separator.
const ANGLE_FORM = /("[^"]*"|[^,;<>]*?)\s*<([^<>\s,;]+)>/g;
const stripQuotes = (s: string) => s.trim().replace(/^"+|"+$/g, "").trim();

/**
 * Read what an administrator pasted or uploaded.
 *
 * Addresses may be separated by commas, semicolons or new lines, and may be
 * written `Name <email>`. The older roster-import shape still reads correctly:
 * on a line with exactly one address, a lone piece without an `@` is that
 * address's name (`Alice,alice@example.com`). Anything else without an address
 * is reported as unreadable rather than guessed at, and a repeated address is
 * reported rather than silently dropped. Addresses are lower-cased.
 */
export function parseInviteRecipients(raw: string): {
  recipients: InviteRecipient[];
  malformed: string[];
  repeated: string[];
} {
  const recipients: InviteRecipient[] = [];
  const malformed: string[] = [];
  const repeated: string[] = [];
  const seen = new Map<string, InviteRecipient>();

  for (const lineRaw of raw.split(/\r?\n/)) {
    const line = lineRaw.trim();
    if (!line) continue;

    const found: InviteRecipient[] = [];
    const bad: string[] = [];

    const rest = line.replace(ANGLE_FORM, (whole: string, rawName: string, addr: string) => {
      const email = addr.trim().toLowerCase();
      if (ADDRESS.test(email)) found.push({ email, name: stripQuotes(rawName) || null });
      else bad.push(whole.trim());
      return ",";
    });

    const names: string[] = [];
    const bare: string[] = [];
    for (const piece of rest.split(/[;,]/)) {
      const p = stripQuotes(piece);
      if (!p) continue;
      if (p.includes("@")) {
        const email = p.toLowerCase();
        if (ADDRESS.test(email)) bare.push(email);
        else bad.push(p);
      } else {
        names.push(p);
      }
    }

    if (found.length + bare.length === 1 && bare.length === 1 && names.length === 1) {
      found.push({ email: bare[0], name: names[0] });
    } else {
      for (const email of bare) found.push({ email, name: null });
      bad.push(...names);
    }

    if (found.length === 0) {
      malformed.push(line);
      continue;
    }
    malformed.push(...bad);

    for (const r of found) {
      const earlier = seen.get(r.email);
      if (earlier) {
        repeated.push(r.email);
        if (!earlier.name && r.name) earlier.name = r.name;
        continue;
      }
      seen.set(r.email, r);
      recipients.push(r);
    }
  }

  return { recipients, malformed, repeated };
}

// ---------------------------------------------------------------------------
// The message
// ---------------------------------------------------------------------------

export type InviteMessageValues = {
  name: string | null;
  writer: string;
  community: string;
  link: string;
  // The community's own words for `{term.…}` (voice plan §3.5); the defaults if not given.
  terms?: Readonly<Record<string, string>>;
};

/**
 * Refuse a subject or message the content format won't take: an unknown
 * placeholder, an unsafe link, or a message without `{link}`. Throws a
 * ContentError (an AppError) naming the line.
 */
export function checkMemberInviteMessage(message: { subject: string; body: string }) {
  checkContent("member_invite.subject", message.subject);
  checkContent("member_invite.body", message.body);
}

/**
 * One person's invitation: the subject and the text, with their values filled
 * in. The text is parsed before the values go in, so a name can't become a
 * placeholder, a link or markup. With no name given, `{name}` reads "there".
 */
export function renderMemberInviteMessage(
  message: { subject: string; body: string },
  values: InviteMessageValues,
): { subject: string; text: string; written: WrittenBody } {
  const merged = {
    name: values.name?.trim() || "there",
    writer: values.writer,
    community: values.community,
    link: values.link,
  };
  // An email is read away from the site, so a link to a page here needs the full address.
  const baseUrl = publicAppUrl();
  return {
    subject: renderContentText("member_invite.subject", message.subject, merged, { baseUrl, terms: values.terms }),
    text: renderContentText("member_invite.body", message.body, merged, { baseUrl, terms: values.terms }),
    written: { blocks: checkContent("member_invite.body", message.body), values: merged },
  };
}

export function memberInviteUrl(token: string): string {
  return `${publicAppUrl()}${MEMBER_INVITE_PATH}/${token}`;
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

export type MemberInviteStatus = "pending" | "redeemed" | "revoked" | "expired";

/** Redeemed beats revoked beats expired — the same order `communityInviteStatus` uses. */
export function memberInviteStatus(
  row: { redeemedAt: Date | null; revokedAt: Date | null; expiresAt: Date },
  now: Date = new Date(),
): MemberInviteStatus {
  if (row.redeemedAt) return "redeemed";
  if (row.revokedAt) return "revoked";
  if (row.expiresAt <= now) return "expired";
  return "pending";
}

// ---------------------------------------------------------------------------
// Review: how each address would be treated, with nothing written
// ---------------------------------------------------------------------------

export type ReviewStatus =
  /** No open invitation: a new one will be made. */
  | "new"
  /** An invitation is already open: it will be sent again with a fresh link. */
  | "resend"
  /** Already somebody here — nothing to invite them to. */
  | "member"
  /** Already in the application process: that is their way in. */
  | "in_process";

export type ReviewedRecipient = InviteRecipient & { status: ReviewStatus; note: string | null };

export type MemberInviteReview = {
  recipients: ReviewedRecipient[];
  malformed: string[];
  repeated: string[];
};

/**
 * How each address in a pasted list would be treated. Pure reads. Sending
 * re-reads this itself, so a review that has gone stale is never trusted.
 */
export async function reviewMemberInvites(actor: Member, raw: string): Promise<MemberInviteReview> {
  await requireAdmins(actor);
  const parsed = parseInviteRecipients(raw);
  if (parsed.recipients.length > MAX_MEMBER_INVITES_PER_SEND) {
    throw new AppError(
      `That's ${parsed.recipients.length} addresses — send at most ${MAX_MEMBER_INVITES_PER_SEND} at a time`,
    );
  }
  const emails = parsed.recipients.map((r) => r.email);

  const [pending, inProcess] = emails.length
    ? await Promise.all([
        db
          .select({ email: existingMemberInvite.email })
          .from(existingMemberInvite)
          .where(
            and(
              eq(existingMemberInvite.communityId, actor.communityId),
              inArray(existingMemberInvite.email, emails),
              isNull(existingMemberInvite.redeemedAt),
              isNull(existingMemberInvite.revokedAt),
            ),
          ),
        db
          .select({ email: admission.email, declinedAt: admission.declinedAt, withdrawnAt: admission.withdrawnAt })
          .from(admission)
          .where(and(eq(admission.communityId, actor.communityId), inArray(admission.email, emails))),
      ])
    : [[], []];
  const pendingEmails = new Set(pending.map((p) => p.email));
  const inProcessByEmail = new Map(inProcess.map((a) => [a.email, a]));

  const recipients: ReviewedRecipient[] = [];
  for (const r of parsed.recipients) {
    if (await findExistingMemberByLoginEmail(r.email)) {
      recipients.push({ ...r, status: "member", note: "Already a member" });
      continue;
    }
    const arrival = inProcessByEmail.get(r.email);
    if (arrival) {
      recipients.push({
        ...r,
        status: "in_process",
        note:
          arrival.declinedAt || arrival.withdrawnAt
            ? "Has a closed request to join"
            : "Already has a request to join in progress",
      });
      continue;
    }
    recipients.push({ ...r, status: pendingEmails.has(r.email) ? "resend" : "new", note: null });
  }
  return { recipients, malformed: parsed.malformed, repeated: parsed.repeated };
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

export const sendMemberInvitesInput = z.object({
  raw: z.string(),
  subject: z.string().trim().min(1, "Write a subject"),
  body: z.string().trim().min(1, "Write a message"),
  expiresInDays: z
    .number()
    .int()
    .refine((n) => (MEMBER_INVITE_EXPIRY_DAYS as readonly number[]).includes(n), "Choose 7, 30 or 90 days")
    .default(DEFAULT_MEMBER_INVITE_EXPIRY_DAYS),
});
export type SendMemberInvitesInput = z.input<typeof sendMemberInvitesInput>;

export type InviteOutcome = InviteRecipient &
  (
    | { outcome: "sent"; renewed: boolean }
    // The invitation is recorded and can be sent again; `error` says why it didn't go.
    | { outcome: "not_sent"; error: string }
    | { outcome: "already_member" }
    | { outcome: "in_process"; note: string }
  );

const expiryFrom = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000);

// The community as an invitation names it: its name, and its own words.
async function communityVoiceFor(communityId: string): Promise<{ name: string; terms: Record<string, string> }> {
  const [row] = await db.select({ name: community.name }).from(community).where(eq(community.id, communityId));
  return { name: row?.name ?? "the community", terms: await getCommunityTerms(communityId) };
}

// Mails one invitation and records what happened on its row. The invitation is
// already written by now, so a slow or failed send loses nothing: the list
// shows exactly which went out and which didn't.
async function deliver(
  row: Pick<InviteRow, "id" | "email" | "name">,
  token: string,
  message: { subject: string; body: string },
  writer: string,
  from: { name: string; terms: Record<string, string> },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const values = { name: row.name, writer, community: from.name, terms: from.terms, link: memberInviteUrl(token) };
  let error: string | null = null;
  try {
    const result = await sendMemberInviteEmail(row.email, renderMemberInviteMessage(message, values));
    if (result === "logged") error = NOT_CONFIGURED;
  } catch (err) {
    error = (err instanceof Error ? err.message : "The mail could not be sent").slice(0, 500);
  }
  await db
    .update(existingMemberInvite)
    .set({
      sendAttempts: sql`${existingMemberInvite.sendAttempts} + 1`,
      lastSendError: error,
      ...(error ? {} : { lastSentAt: new Date() }),
    })
    .where(eq(existingMemberInvite.id, row.id));
  return error ? { ok: false, error } : { ok: true };
}

/**
 * Invite a pasted list of existing members, one email and one personal link
 * each. Admins only. Re-reads every address itself (the review's answer is
 * never trusted), writes each invitation before mailing it, and carries on
 * past a failed send. An address that already has an open invitation gets a
 * fresh link and a renewed expiry rather than a second row.
 */
export async function sendMemberInvites(actor: Member, rawInput: SendMemberInvitesInput) {
  await requireAdmins(actor);
  const input = sendMemberInvitesInput.parse(rawInput);
  checkMemberInviteMessage(input);

  const review = await reviewMemberInvites(actor, input.raw);
  if (review.recipients.length === 0) {
    throw new AppError("There are no addresses to invite — check what was pasted");
  }

  const from = await communityVoiceFor(actor.communityId);
  const outcomes: InviteOutcome[] = [];

  for (const r of review.recipients) {
    const who = { email: r.email, name: r.name };
    if (r.status === "member") {
      outcomes.push({ ...who, outcome: "already_member" });
      continue;
    }
    if (r.status === "in_process") {
      outcomes.push({ ...who, outcome: "in_process", note: r.note ?? "Already in the application process" });
      continue;
    }

    const token = generateToken();
    const tokenHash = hashToken(token);
    const expiresAt = expiryFrom(input.expiresInDays);
    // One statement for new and renewed alike: the partial unique index is the
    // arbiter, so two administrators sending at once can't both make a row.
    const [row] = await db
      .insert(existingMemberInvite)
      .values({ communityId: actor.communityId, createdBy: actor.id, email: r.email, name: r.name, tokenHash, expiresAt })
      .onConflictDoUpdate({
        target: [existingMemberInvite.communityId, existingMemberInvite.email],
        targetWhere: sql`${existingMemberInvite.redeemedAt} is null and ${existingMemberInvite.revokedAt} is null`,
        set: {
          tokenHash,
          expiresAt,
          name: sql`coalesce(excluded.name, ${existingMemberInvite.name})`,
          lastSendError: null,
        },
      })
      .returning();

    const sent = await deliver(row, token, input, actor.name, from);
    outcomes.push(
      sent.ok
        ? { ...who, outcome: "sent", renewed: r.status === "resend" }
        : { ...who, outcome: "not_sent", error: sent.error },
    );
  }

  // The history is member-readable, and an invited person is not yet a member,
  // so it records how many and never who (D14).
  const sentCount = outcomes.filter((o) => o.outcome === "sent").length;
  const notSentCount = outcomes.filter((o) => o.outcome === "not_sent").length;
  if (sentCount + notSentCount > 0) {
    await db.transaction((tx) =>
      recordSettingChanges(tx, {
        actor,
        entity: "existing_member_invite",
        action: "sent",
        current: {},
        changes: {
          invitationsSent: sentCount > 0 ? sentCount : undefined,
          notDelivered: notSentCount > 0 ? notSentCount : undefined,
        },
      }),
    );
  }

  return { outcomes, malformed: review.malformed, repeated: review.repeated };
}

export type MemberInvitePreview = MemberInviteReview & {
  /** The message as the first person who would get one will read it; null when nobody would. */
  example: { to: string; subject: string; text: string; html: string } | null;
  /** How many invitations a send would mail: the new ones plus the re-sent ones. */
  toSend: number;
};

/**
 * The review step (D10): how each address would be treated, and the message
 * as the first recipient will read it. Checks the message the same way a send
 * does, so a body without `{link}` is stopped here rather than after the
 * administrator has looked at the list. Writes nothing.
 */
export async function previewMemberInvites(actor: Member, rawInput: SendMemberInvitesInput): Promise<MemberInvitePreview> {
  await requireAdmins(actor);
  const input = sendMemberInvitesInput.parse(rawInput);
  checkMemberInviteMessage(input);
  const review = await reviewMemberInvites(actor, input.raw);
  const sendable = review.recipients.filter((r) => r.status === "new" || r.status === "resend");
  const first = sendable[0];
  let example: MemberInvitePreview["example"] = null;
  if (first) {
    const from = await communityVoiceFor(actor.communityId);
    const values = {
      name: first.name,
      writer: actor.name,
      community: from.name,
      terms: from.terms,
      // Not a real token: nothing has been made yet, and a real-looking one would be a lie.
      link: memberInviteUrl("their-own-link"),
    };
    const rendered = renderMemberInviteMessage(input, values);
    // Whole, as it arrives: the administrator's text inside the community's frame.
    const voice = await getLiveVoice(actor.communityId);
    const baseUrl = publicAppUrl();
    const frame = { communityName: from.name, signature: voice.signature, contactLine: voice.contactLine, baseUrl };
    example = {
      to: first.email,
      subject: rendered.subject,
      text: frameEmail("member_invite", rendered.text, frame),
      html: renderEmailHtml("member_invite", {
        subject: rendered.subject,
        values: {},
        written: rendered.written,
        frame,
        look: emailLook(voice, baseUrl),
        terms: from.terms,
        baseUrl,
      }),
    };
  }
  return { ...review, example, toSend: sendable.length };
}

/**
 * The invitation as it would arrive, sent only to the administrator's own
 * address, with their own name and a sample link that leads nowhere
 * (community-voice plan §5.1). Checks the text the way a send does; records
 * nothing.
 */
export async function sendTestMemberInvite(
  actor: Member,
  message: { subject: string; body: string },
): Promise<{ to: string; outcome: "sent" | "logged" }> {
  await requireAdmins(actor);
  checkMemberInviteMessage(message);
  const to = await resolvePrimaryEmail(actor.id);
  if (!to) throw new ConflictError("You have no email address to send a test to. Add one under Profile → Contact.");
  const from = await communityVoiceFor(actor.communityId);
  const rendered = renderMemberInviteMessage(message, {
    name: actor.name,
    writer: actor.name,
    community: from.name,
    terms: from.terms,
    link: memberInviteUrl("test-only"),
  });
  return { to, outcome: await sendMemberInviteEmail(to, rendered) };
}

async function getInviteFor(actor: Member, inviteId: string): Promise<InviteRow> {
  const [row] = await db
    .select()
    .from(existingMemberInvite)
    .where(and(eq(existingMemberInvite.id, inviteId), eq(existingMemberInvite.communityId, actor.communityId)));
  if (!row) throw new NotFoundError("Invitation not found");
  return row;
}

/**
 * Send an invitation again: a new link and a renewed expiry, and the old link
 * stops working (D3). The message defaults to the standard text.
 */
export async function resendMemberInvite(
  actor: Member,
  inviteId: string,
  opts: { subject?: string; body?: string; expiresInDays?: number } = {},
): Promise<InviteOutcome> {
  await requireAdmins(actor);
  const row = await getInviteFor(actor, inviteId);
  if (row.redeemedAt) throw new ConflictError("They've already joined");
  if (row.revokedAt) throw new ConflictError("This invitation was revoked — invite them again to send a new one");
  if (await findExistingMemberByLoginEmail(row.email)) throw new ConflictError(ALREADY_A_MEMBER);

  const message = {
    subject: opts.subject?.trim() || DEFAULT_MEMBER_INVITE_SUBJECT,
    body: opts.body?.trim() || DEFAULT_MEMBER_INVITE_BODY,
  };
  checkMemberInviteMessage(message);
  const days = opts.expiresInDays ?? DEFAULT_MEMBER_INVITE_EXPIRY_DAYS;
  if (!(MEMBER_INVITE_EXPIRY_DAYS as readonly number[]).includes(days)) throw new AppError("Choose 7, 30 or 90 days");

  const token = generateToken();
  // Guarded, so a redemption or a revoke that lands in between isn't undone.
  const [renewed] = await db
    .update(existingMemberInvite)
    .set({ tokenHash: hashToken(token), expiresAt: expiryFrom(days), lastSendError: null })
    .where(
      and(
        eq(existingMemberInvite.id, row.id),
        isNull(existingMemberInvite.redeemedAt),
        isNull(existingMemberInvite.revokedAt),
      ),
    )
    .returning();
  if (!renewed) throw new ConflictError("This invitation was just used or revoked");

  const who = { email: renewed.email, name: renewed.name };
  const sent = await deliver(renewed, token, message, actor.name, await communityVoiceFor(actor.communityId));
  return sent.ok ? { ...who, outcome: "sent", renewed: true } : { ...who, outcome: "not_sent", error: sent.error };
}

export async function revokeMemberInvite(actor: Member, inviteId: string) {
  await requireAdmins(actor);
  const row = await getInviteFor(actor, inviteId);
  if (row.redeemedAt) throw new ConflictError("They've already joined");
  if (row.revokedAt) throw new ConflictError("This invitation has already been revoked");
  const [updated] = await db
    .update(existingMemberInvite)
    .set({ revokedAt: new Date() })
    .where(and(eq(existingMemberInvite.id, row.id), isNull(existingMemberInvite.redeemedAt), isNull(existingMemberInvite.revokedAt)))
    .returning();
  if (!updated) throw new ConflictError("This invitation was just used or revoked");
  return updated;
}

/**
 * Every invitation for the community, newest first, with its status and the names
 * of who sent it and (once they have joined) who it became. Never includes the token.
 */
export async function listMemberInvites(actor: Member) {
  await requireAdmins(actor);
  const sender = alias(member, "sender");
  const joined = alias(member, "joined");
  const rows = await db
    .select({
      id: existingMemberInvite.id,
      email: existingMemberInvite.email,
      name: existingMemberInvite.name,
      createdBy: existingMemberInvite.createdBy,
      createdByName: sender.name,
      expiresAt: existingMemberInvite.expiresAt,
      lastSentAt: existingMemberInvite.lastSentAt,
      sendAttempts: existingMemberInvite.sendAttempts,
      lastSendError: existingMemberInvite.lastSendError,
      revokedAt: existingMemberInvite.revokedAt,
      redeemedAt: existingMemberInvite.redeemedAt,
      redeemedByMemberId: existingMemberInvite.redeemedByMemberId,
      joinedName: joined.name,
      createdAt: existingMemberInvite.createdAt,
    })
    .from(existingMemberInvite)
    .leftJoin(sender, eq(sender.id, existingMemberInvite.createdBy))
    .leftJoin(joined, eq(joined.id, existingMemberInvite.redeemedByMemberId))
    .where(eq(existingMemberInvite.communityId, actor.communityId))
    .orderBy(desc(existingMemberInvite.createdAt));
  const now = new Date();
  return rows.map((r) => ({ ...r, status: memberInviteStatus(r, now) }));
}

// ---------------------------------------------------------------------------
// Redeeming
// ---------------------------------------------------------------------------

/** Public — the raw token is the whole of the lookup. Returns undefined for an unknown one. */
export async function getMemberInviteByToken(rawToken: string): Promise<InviteRow | undefined> {
  const [row] = await db
    .select()
    .from(existingMemberInvite)
    .where(eq(existingMemberInvite.tokenHash, hashToken(rawToken)));
  return row;
}

const REFUSAL: Record<Exclude<MemberInviteStatus, "pending">, string> = {
  redeemed: "This invitation link has already been used — log in instead",
  revoked: "This invitation link has been revoked",
  expired: "This invitation link has expired — ask whoever invited you to send a new one",
};

function isUniqueViolation(err: unknown): boolean {
  const code = (err as { code?: string; cause?: { code?: string } } | null)?.code ?? (err as { cause?: { code?: string } } | null)?.cause?.code;
  return code === "23505";
}

/**
 * What the person's page shows for a link, decided in one place so the page itself holds no
 * rules. Public, and says as little as the case allows: an unknown link names nothing, a
 * refused one names no address, and only a usable one shows the address (which the link is
 * bound to) and the community.
 */
export type MemberInvitePageView =
  | { kind: "invalid" }
  | { kind: "refused"; message: string; canLogIn: boolean }
  | {
      kind: "ready";
      communityName: string;
      email: string;
      /** What the administrator called them, to prefill the name field. */
      name: string | null;
      /** The provider will email them to set up their sign-in once they have an account here (D6). */
      providerEmailExpected: boolean;
    };

export async function getMemberInvitePageView(rawToken: string): Promise<MemberInvitePageView> {
  const row = await getMemberInviteByToken(rawToken);
  if (!row) return { kind: "invalid" };
  const status = memberInviteStatus(row);
  if (status !== "pending") return { kind: "refused", message: REFUSAL[status], canLogIn: status === "redeemed" };
  // Better said now than after they have typed their name: the address has become
  // somebody here by another route since the invitation went out.
  if (await findExistingMemberByLoginEmail(row.email)) {
    return { kind: "refused", message: ALREADY_A_MEMBER, canLogIn: true };
  }
  const [communityRow] = await db.select().from(community).where(eq(community.id, row.communityId));
  if (!communityRow) return { kind: "invalid" };
  return {
    kind: "ready",
    communityName: communityRow.name,
    email: row.email,
    name: row.name,
    providerEmailExpected: createsAccountsOnAdmit(communityRow),
  };
}

export type RedeemMemberInviteResult = {
  memberId: string;
  redirectTo: "/getting-started" | "/dashboard" | "/setup";
  /** The provider emailed them a link to set up their sign-in. */
  signInInvited: boolean;
};

/**
 * Make the member. Public — no actor: a valid, unexpired, unredeemed,
 * unrevoked link *is* the proof, because it was mailed to the address it is
 * bound to (D2).
 *
 * The member is made the way an existing member is (D4): no admission record,
 * and `joined_via_admission_id` left null — which is the whole of "existing
 * rather than new". The contact method is seeded verified, because mail was
 * received at that address and the link clicked (D7).
 *
 * Like `redeemCommunityInvite`, this does not start the session — that needs
 * `next/headers`, which only a Server Action has. The caller does it with the
 * returned member id.
 */
export async function redeemMemberInvite(
  rawToken: string,
  input: { name?: string | null } = {},
): Promise<RedeemMemberInviteResult> {
  const row = await getMemberInviteByToken(rawToken);
  if (!row) throw new NotFoundError("This invitation link isn't valid");
  const status = memberInviteStatus(row);
  if (status !== "pending") throw new ConflictError(REFUSAL[status]);

  // The claim is atomic: of two simultaneous clicks, only one gets through.
  // It is undone if the member can't be made, so a failed attempt doesn't
  // spend the link.
  const [claimed] = await db
    .update(existingMemberInvite)
    .set({ redeemedAt: new Date() })
    .where(
      and(
        eq(existingMemberInvite.id, row.id),
        isNull(existingMemberInvite.redeemedAt),
        isNull(existingMemberInvite.revokedAt),
        gt(existingMemberInvite.expiresAt, new Date()),
      ),
    )
    .returning();
  if (!claimed) {
    const [fresh] = await db.select().from(existingMemberInvite).where(eq(existingMemberInvite.id, row.id));
    const now = fresh ? memberInviteStatus(fresh) : "redeemed";
    throw new ConflictError(now === "pending" ? REFUSAL.redeemed : REFUSAL[now]);
  }

  const name = preferredMemberName(input.name?.trim() || row.name, null, null, row.email);
  let memberId: string;
  try {
    // Another route may have given this address a member since the invitation
    // was sent. Look through every way an address can belong to somebody first,
    // then again inside the transaction against the identity itself, which is
    // what a concurrent creation would have just written.
    if (await findExistingMemberByLoginEmail(row.email)) throw new ConflictError(ALREADY_A_MEMBER);
    memberId = await db.transaction(async (tx) => {
      const [duplicate] = await tx
        .select({ id: memberIdentity.id })
        .from(memberIdentity)
        .where(eq(memberIdentity.loginEmail, row.email))
        .limit(1);
      if (duplicate) throw new ConflictError(ALREADY_A_MEMBER);

      const [created] = await tx.insert(member).values({ communityId: row.communityId, name }).returning();
      await tx.insert(memberIdentity).values({ memberId: created.id, provider: "magic_link", loginEmail: row.email });
      await seedPrimaryContactMethod(tx, created.id, row.email, { verified: true });
      await tx
        .update(existingMemberInvite)
        .set({ redeemedByMemberId: created.id })
        .where(eq(existingMemberInvite.id, row.id));
      return created.id;
    });
  } catch (err) {
    await db.update(existingMemberInvite).set({ redeemedAt: null }).where(eq(existingMemberInvite.id, row.id));
    if (isUniqueViolation(err)) throw new ConflictError(ALREADY_A_MEMBER);
    throw err;
  }

  // After the member is committed, and best-effort (D5): the provider account
  // is requested only now, for someone who actually came, and a failure never
  // undoes the member — it lands on the administrators' sign-in to-do, from
  // which a retry is always safe. Provisioning links the provider identity by
  // `sub`, so their first provider sign-in is this member rather than a held
  // sign-in.
  let signInInvited = false;
  try {
    const { provisionSignIn } = await import("./sign-in/provision");
    signInInvited = (await provisionSignIn(memberId)).invited;
  } catch (err) {
    console.error("[member-invite] could not set up the sign-in account", err);
  }

  const { firstLoginDestinationFor } = await import("./first-login");
  return { memberId, redirectTo: await firstLoginDestinationFor(memberId), signInInvited };
}
