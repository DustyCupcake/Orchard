import nodemailer from "nodemailer";
import { db } from "@/db";
import { eq } from "drizzle-orm";
import { community, member } from "@/db/schema";
import { defaultTerms } from "./content/placeholders";
import type { EmailKindId, EmailWording } from "./email/kinds";
import { DEFAULT_EMAIL_LOOK, renderEmailHtml, type EmailLook, type WrittenBody } from "./email/html";
import { frameEmail, renderEmail, type EmailFrame } from "./email/render";
import type { CategoryKey } from "./notifications/catalogue";
import { publicAppUrl } from "./public-url";

// nodemailer 10 ships its own types (the separate @types package described
// 8.x and has been removed), and no longer exposes a `Transporter` namespace
// member; the type of what createTransport returns is the honest spelling.
type Transporter = ReturnType<typeof nodemailer.createTransport>;

let transporter: Transporter | null = null;

function getTransporter(): Transporter | null {
  if (!process.env.SMTP_HOST) {
    return null;
  }
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT ?? 587),
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD }
        : undefined,
      // nodemailer's own defaults are 2 minutes each — a relay that's
      // unreachable (DNS/network issue, not a fast SMTP-level rejection)
      // would otherwise hang the login request for that long with nothing
      // surfaced to the caller.
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
  }
  return transporter;
}

// "Name <email>" -> {name, email}, since Brevo's API wants them split
// rather than one RFC5322 address string like nodemailer takes.
function parseFrom(from: string): { name?: string; email: string } {
  const match = from.match(/^\s*(.*?)\s*<(.+)>\s*$/);
  return match ? { name: match[1] || undefined, email: match[2] } : { email: from };
}

// BREVO_API_KEY takes priority over SMTP_HOST when both are set: it's a
// plain HTTPS call, so it works from an IPv6-only box where none of the
// SMTP relays we tried (Brevo's own relay included) are reachable — their
// submission servers are IPv4-only even though the API itself sits behind
// normal dual-stack web infrastructure.
async function sendViaBrevoApi(from: Sender, to: string, { subject, text, html, replyTo }: Outgoing) {
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "api-key": process.env.BREVO_API_KEY!,
    },
    body: JSON.stringify({
      sender: from.name ? { name: from.name, email: from.email } : { email: from.email },
      to: [{ email: to }],
      subject,
      textContent: text,
      ...(html ? { htmlContent: html } : {}),
      ...(replyTo ? { replyTo: { email: replyTo } } : {}),
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Brevo API send failed (${res.status}): ${body}`);
  }
}

// The shared low-level send path both sendMagicLinkEmail and Phase 51's
// own sendTaskNominationEmail now go through — same
// Brevo-API-first-then-SMTP-then-console-log fallback either way, kept
// in one place rather than duplicated per email kind.
//
// Says whether the message went anywhere: "sent" once a provider accepted it,
// "logged" when neither is configured and it only reached the console. Almost
// every caller is right to ignore the difference (a dev machine with no
// credentials should behave like one with them), and they do — their wrappers
// below discard the result. A caller whose whole job is sending mail and who
// would otherwise report success for a message nobody received (the
// existing-member invitations) reads it.
async function deliverEmail(to: string, mail: Outgoing, logFallback: string): Promise<"sent" | "logged"> {
  const { subject, text, html, replyTo } = mail;
  const from = await emailSender();

  if (process.env.BREVO_API_KEY) {
    await sendViaBrevoApi(from, to, mail);
    return "sent";
  }

  const client = getTransporter();
  if (!client) {
    // Lets `npm run dev` and local testing work without real credentials.
    console.log(`[mailer] no BREVO_API_KEY or SMTP_HOST configured — ${logFallback}`);
    return "logged";
  }

  // nodemailer quotes the name itself; a hand-built "Name <address>" string
  // would not survive a community name with a comma or a quote in it.
  await client.sendMail({
    from: from.name ? { name: from.name, address: from.email } : from.email,
    to,
    subject,
    text,
    // With both, nodemailer builds a multipart/alternative: each mail program
    // shows the part it prefers (community-voice plan §3.2, step E2).
    ...(html ? { html } : {}),
    ...(replyTo ? { replyTo } : {}),
  });
  return "sent";
}

// `html` is left out only for the feedback report and error alerts, which go to
// whoever runs the installation and not from the community.
type Outgoing = { subject: string; text: string; html?: string; replyTo?: string };

type Sender = { name?: string; email: string };

/**
 * Who an email is from (community-voice plan §3.6): the community, by name, at
 * the operator's address. The address has to stay `SMTP_FROM`'s, which is on a
 * domain the operator has authenticated; only the name is the community's, and
 * `SMTP_FROM`'s own name is the fallback for when the community can't be read.
 */
export async function emailSender(): Promise<Sender> {
  const configured = parseFrom(process.env.SMTP_FROM || "Orchard <no-reply@example.com>");
  try {
    // Single-tenant (src/lib/community.ts): the install's one community.
    const [row] = await db.select({ id: community.id }).from(community).limit(1);
    if (!row) return configured;
    const { getLiveVoice } = await import("./voice");
    const name = (await getLiveVoice(row.id)).sender.trim();
    return name ? { name, email: configured.email } : configured;
  } catch (err) {
    console.error("[mailer] couldn't read the community's sender name", err);
    return configured;
  }
}

/** Who delivers this installation's email, for the privacy notice: "Brevo", "unknown" for any other server (never its address, since the notice is public), or null when nobody does. */
export function emailProviderName(): string | null {
  if (process.env.BREVO_API_KEY) return "Brevo";
  const host = process.env.SMTP_HOST?.trim();
  if (!host) return null;
  return /(^|\.)brevo\.com$/i.test(host) ? "Brevo" : "unknown";
}

/** Whether this installation can actually deliver mail (a provider is configured). */
export function isMailConfigured(): boolean {
  return Boolean(process.env.BREVO_API_KEY || process.env.SMTP_HOST);
}

/**
 * Send one kind of email (community-voice plan §4.1, §3.6): the community's own
 * wording if it has published one (src/lib/voice/emails.ts), else the text in the
 * registry (src/lib/email/kinds.ts), filled in with `values`, with these
 * optional sections on, inside the platform's frame: a greeting by name, the
 * community's sign-off, and the footer. `{community}` is the community's name
 * unless the caller says otherwise. A path in a link becomes the app's public
 * address. Replies go to the community's reply-to, or its public contact
 * address, when it has one.
 */
export async function sendEmailOfKind(
  to: string,
  id: EmailKindId,
  values: Readonly<Record<string, string>>,
  opts: {
    sections?: Iterable<string>;
    logFallback: string;
    replyTo?: string;
    // Who it is to, for the greeting: their name, or the member to look it up for.
    name?: string | null;
    memberId?: string;
    // For a member's message: who wrote it, and the category it went under.
    writer?: string;
    category?: CategoryKey;
    // For a kind that only frames what a person wrote: that text, for the HTML
    // part. `values.message` is the same text merged, for the text part.
    written?: WrittenBody;
    // A wording to send instead of what is published: a draft's test send.
    wording?: EmailWording;
  },
): Promise<"sent" | "logged"> {
  const voice = await communityVoice();
  const baseUrl = publicAppUrl();
  const allValues = { community: voice.communityName, ...values };
  const wording = opts.wording ?? (voice.communityId ? await ownWording(voice.communityId, id) : undefined);
  const name = opts.name ?? (opts.memberId ? await memberName(opts.memberId) : null);
  const frame: EmailFrame = {
    communityName: voice.communityName,
    name,
    signature: voice.signature.trim() || `— ${voice.sender}`,
    contactLine: voice.contactLine,
    writer: opts.writer,
    category: opts.category,
    baseUrl,
  };
  const compose = (wording?: EmailWording) => {
    const render = { sections: opts.sections, terms: voice.words, baseUrl, wording };
    const { subject, text: body } = renderEmail(id, allValues, render);
    const html = renderEmailHtml(id, { subject, values: allValues, written: opts.written, frame, look: voice.look, ...render });
    return { subject, text: frameEmail(id, body, frame), html };
  };
  let mail;
  try {
    mail = compose(wording);
  } catch (err) {
    // The community's words can cost it its own wording, never the email (§4.2).
    if (!wording || opts.wording) throw err;
    console.error(`[mailer] the community's wording of ${id} couldn't be used`, err);
    mail = compose();
  }
  const replyTo = opts.replyTo ?? (voice.replyTo.trim() || voice.contactAddress.trim() || undefined);
  return deliverEmail(to, { ...mail, replyTo }, opts.logFallback);
}

async function ownWording(communityId: string, id: EmailKindId): Promise<EmailWording | undefined> {
  try {
    const { getOwnEmailWording } = await import("./voice/emails");
    return (await getOwnEmailWording(communityId, id)) ?? undefined;
  } catch (err) {
    console.error(`[mailer] couldn't read the community's wording of ${id}`, err);
    return undefined;
  }
}

type EmailVoice = {
  // Null when it couldn't be read.
  communityId: string | null;
  communityName: string;
  // Who emails come from (the sender name, or the community's name).
  sender: string;
  signature: string;
  contactLine: string;
  replyTo: string;
  contactAddress: string;
  words: Record<string, string>;
  look: EmailLook;
};

/** What every email takes from the community's published voice; plain defaults when it can't be read. */
async function communityVoice(): Promise<EmailVoice> {
  const named = parseFrom(process.env.SMTP_FROM || "").name || "Orchard";
  const fallback: EmailVoice = {
    communityId: null,
    communityName: named,
    sender: named,
    signature: "",
    contactLine: "",
    replyTo: "",
    contactAddress: "",
    words: defaultTerms(),
    look: DEFAULT_EMAIL_LOOK,
  };
  try {
    // Single-tenant (src/lib/community.ts): the install's one community.
    const [row] = await db.select({ id: community.id }).from(community).limit(1);
    if (!row) return fallback;
    const { getLiveVoice } = await import("./voice");
    const { emailLook } = await import("./voice/theme");
    const voice = await getLiveVoice(row.id);
    return {
      communityId: row.id,
      communityName: voice.communityName || fallback.communityName,
      sender: voice.sender || voice.communityName || fallback.sender,
      signature: voice.signature,
      contactLine: voice.contactLine,
      replyTo: voice.replyTo,
      contactAddress: voice.contactAddress,
      words: voice.words,
      look: emailLook(voice, publicAppUrl()),
    };
  } catch (err) {
    console.error("[mailer] couldn't read the community's voice", err);
    return fallback;
  }
}

async function memberName(memberId: string): Promise<string | null> {
  try {
    const [row] = await db.select({ name: member.name }).from(member).where(eq(member.id, memberId));
    return row?.name ?? null;
  } catch {
    return null;
  }
}

// Each function below is one kind's send: it names the values the kind's text
// uses, and which of its optional sections this send switches on. What the
// email says lives in the registry.

export async function sendMagicLinkEmail(email: string, url: string) {
  return sendEmailOfKind(email, "login_link", { login_link: url }, { logFallback: `magic link for ${email}:\n${url}` });
}

// "[Coordinator] thinks this is a fit for you: [task]. A yes, no, or
// not-now are all fine — reply within [N days]." — see docs/spec.md's
// Task assignment notification. Each of the three URLs carries its own
// single-use, single-action token (src/lib/notifications/action-tokens.ts), so
// clicking one needs no login and can't be repurposed into a different response.
export async function sendTaskNominationEmail(
  email: string,
  input: {
    // The member it is to, for the greeting.
    memberId?: string;
   
    nominatorName: string;
    taskTitle: string;
    message: string | null;
    responseDays: number;
    acceptUrl: string;
    declineUrl: string;
    notNowUrl: string;
  },
) {
  return sendEmailOfKind(
    email,
    "task_nomination",
    {
      nominator: input.nominatorName,
      task: input.taskTitle,
      note: input.message ?? "",
      response_window: `${input.responseDays} day${input.responseDays === 1 ? "" : "s"}`,
      accept_link: input.acceptUrl,
      decline_link: input.declineUrl,
      not_now_link: input.notNowUrl,
    },
    {
      memberId: input.memberId,
      sections: input.message ? ["note"] : [],
      logFallback: `task nomination for ${email} ("${input.taskTitle}"):\nAccept: ${input.acceptUrl}\nNot for me: ${input.declineUrl}\nNot right now: ${input.notNowUrl}`,
    },
  );
}

// The halfway reminder for a nomination nobody has answered yet. It carries no
// answer links: the first email's are single-use tokens that can't be reissued
// from what is stored, and the Dashboard has the same three answers.
export async function sendNominationReminderEmail(
  email: string,
  input: {
    // The member it is to, for the greeting.
    memberId?: string;
    nominatorName: string; taskTitle: string; dashboardUrl: string },
) {
  return sendEmailOfKind(
    email,
    "nomination_reminder",
    { nominator: input.nominatorName, task: input.taskTitle, dashboard_link: input.dashboardUrl },
    { memberId: input.memberId, logFallback: `nomination reminder for ${email} ("${input.taskTitle}")` },
  );
}

// A holder asked to say they are still doing a task (permissions overhaul plan
// §2.6): the month-before reminder and the due-date one. One link, to the task,
// where "Still doing this" is one click.
export async function sendTaskConfirmationEmail(
  email: string,
  input: {
    // The member it is to, for the greeting.
    memberId?: string;
    taskTitle: string; dueLabel: string; due: boolean; taskUrl: string },
) {
  return sendEmailOfKind(
    email,
    input.due ? "task_confirmation_due" : "task_confirmation_upcoming",
    { task: input.taskTitle, due_date: input.dueLabel, task_link: input.taskUrl },
    { memberId: input.memberId, logFallback: `task confirmation for ${email} ("${input.taskTitle}")` },
  );
}

// The two notices to whoever holds a task (docs/plans/task-flagging-plan.md,
// slice C): something has started waiting, and the task has been flagged.
export async function sendDutyWaitingEmail(
  email: string,
  input: { memberId?: string; taskTitle: string; waiting: string; listUrl: string },
) {
  return sendEmailOfKind(
    email,
    "duty_waiting",
    { task: input.taskTitle, waiting: input.waiting, list_link: input.listUrl },
    { memberId: input.memberId, logFallback: `duty waiting for ${email} ("${input.taskTitle}")` },
  );
}

export async function sendHeldTaskFlaggedEmail(
  email: string,
  input: { memberId?: string; taskTitle: string; reason: string; taskUrl: string },
) {
  return sendEmailOfKind(
    email,
    "held_task_flagged",
    { task: input.taskTitle, reason: input.reason, task_link: input.taskUrl },
    { memberId: input.memberId, logFallback: `held task flagged for ${email} ("${input.taskTitle}")` },
  );
}

// "Confirm this address receives mail" — the last step before a member points
// their delivery at it. The token carries the member id, so this points at
// /profile/contact?verify=…, which consumes the token on arrival.
export async function sendEmailVerificationEmail(email: string, url: string) {
  return sendEmailOfKind(
    email,
    "email_verification",
    { address: email, verify_link: url },
    { logFallback: `email verification for ${email}:\n${url}` },
  );
}

// A plain outbound message (targeted or community-wide announcement) — see
// docs/spec.md's Outbound communications. One-way, no action tokens.
export async function sendOutboundMessageEmail(
  email: string,
  input: {
    senderName: string;
    subject: string;
    body: string;
    // The same text unmerged, for the HTML part.
    written?: WrittenBody;
    category?: "targeted_message" | "community_announcement";
    // The writer's own address, when they chose to have replies come to them (plan §5.4).
    replyTo?: string;
  },
): Promise<"sent" | "logged"> {
  return sendEmailOfKind(
    email,
    "member_message",
    { writer: input.senderName, subject: input.subject, message: input.body },
    {
      writer: input.senderName,
      category: input.category,
      written: input.written,
      replyTo: input.replyTo,
      logFallback: `outbound message for ${email}: "${input.subject}"`,
    },
  );
}

// The one backstop notification (docs/plans/archive/cycle-scope-remediation-plan.md
// §4.7): a critical task in the backstop's scope has hard-flagged.
export async function sendBackstopHardFlagEmail(email: string, input: {
    // The member it is to, for the greeting.
    memberId?: string;
    taskTitle: string; taskUrl: string }) {
  return sendEmailOfKind(
    email,
    "backstop_hard_flag",
    { task: input.taskTitle, task_link: input.taskUrl },
    { memberId: input.memberId, logFallback: `backstop hard flag ("${input.taskTitle}"):\n${input.taskUrl}` },
  );
}

// Sent when somebody asks a named member to look at a support link
// (docs/plans/admission-flow.md §2): one email each, never a broadcast. It
// promises nothing about a deadline, because there isn't one.
export async function sendSupportRequestEmail(
  email: string,
  input: {
    // The member it is to, for the greeting.
    memberId?: string;
    askerName: string; communityName: string; supportUrl: string },
) {
  return sendEmailOfKind(
    email,
    "support_request",
    { asker: input.askerName, community: input.communityName, support_link: input.supportUrl },
    { memberId: input.memberId, logFallback: `support request for ${email}:\n${input.supportUrl}` },
  );
}

// An administrator's invitation to somebody the community already knows
// (docs/plans/archive/existing-member-invites-plan.md). The subject and text
// arrive fully merged. Returns whether it was delivered or only logged, because
// the administrator's screen has to say so rather than report success for mail
// that never left.
export async function sendMemberInviteEmail(
  email: string,
  input: { subject: string; text: string; written?: WrittenBody },
): Promise<"sent" | "logged"> {
  return sendEmailOfKind(
    email,
    "member_invite",
    { subject: input.subject, message: input.text },
    { written: input.written, logFallback: `existing-member invitation for ${email}:\n${input.text}` },
  );
}

// The emails to a person in the admission funnel (docs/plans/admission-flow.md
// §6), each carrying their private page: the arrival's own token, the one
// place they can see where they are, and nobody else can.
export async function sendAdmissionReceivedEmail(email: string, input: { name: string; communityName: string; statusUrl: string }) {
  return sendEmailOfKind(
    email,
    "admission_received",
    { name: input.name, community: input.communityName, page_link: input.statusUrl },
    { name: input.name, logFallback: `admission received for ${email}:\n${input.statusUrl}` },
  );
}

export async function sendAdmissionAcceptedEmail(
  email: string,
  input: { name: string; communityName: string; statusUrl: string; loginUrl: string; signInInvited?: boolean; accompaniment?: boolean },
) {
  return sendEmailOfKind(
    email,
    "admission_accepted",
    { name: input.name, community: input.communityName, page_link: input.statusUrl, login_link: input.loginUrl },
    {
      name: input.name,
      sections: [input.signInInvited ? "sign_in_service" : "login_link", ...(input.accompaniment ? ["accompaniment"] : [])],
      logFallback: `admission accepted for ${email}:\n${input.statusUrl}`,
    },
  );
}

// Sent once each time somebody takes on accompanying a new member (src/lib/accompaniment.ts).
export async function sendAccompanierNamedEmail(
  email: string,
  input: { name: string; communityName: string; accompanierName: string; dashboardUrl: string },
) {
  return sendEmailOfKind(
    email,
    "accompanier_named",
    { name: input.name, community: input.communityName, accompanier: input.accompanierName, dashboard_link: input.dashboardUrl },
    { name: input.name, logFallback: `accompanier named for ${email}: ${input.accompanierName}` },
  );
}

// docs/plans/getting-started-plan.md slice C: an event has opened. The link is
// the walkthrough's step for it.
export async function sendEventOpenedEmail(
  email: string,
  input: {
    // The member it is to, for the greeting.
    memberId?: string;
    communityName: string; eventName: string; dates: string | null; url: string },
) {
  return sendEmailOfKind(
    email,
    "event_opened",
    { community: input.communityName, event: input.eventName, event_dates: input.dates ? ` (${input.dates})` : "", event_link: input.url },
    { memberId: input.memberId, logFallback: `event opened for ${email}: ${input.eventName}` },
  );
}

/** The community's page for people about to be interviewed. The invitation goes without it rather than not at all. */
async function interviewInfo() {
  try {
    const { communityId } = await communityVoice();
    if (!communityId) return null;
    const { getInterviewInfo } = await import("./public-site/info-page");
    return await getInterviewInfo(communityId);
  } catch (err) {
    console.error("[mailer] couldn't read the page for before an interview", err);
    return null;
  }
}

// The interview emails (docs/plans/admission-flow.md §6): the link to choose
// times, and the confirmed time. Both carry the person's own page.
export async function sendInterviewInviteEmail(email: string, input: { name: string; communityName: string; statusUrl: string }) {
  const info = await interviewInfo();
  return sendEmailOfKind(
    email,
    "interview_invited",
    {
      name: input.name,
      community: input.communityName,
      page_link: input.statusUrl,
      info_page_link: info?.href ?? "",
      info_note: info?.note ?? "",
    },
    { name: input.name, sections: info ? ["before_interview"] : [], logFallback: `interview invitation for ${email}:\n${input.statusUrl}` },
  );
}

export async function sendInterviewConfirmedEmail(
  email: string,
  input: { name: string; communityName: string; whenText: string; statusUrl: string; companions?: string[] },
) {
  const companions = input.companions ?? [];
  return sendEmailOfKind(
    email,
    "interview_confirmed",
    {
      name: input.name,
      community: input.communityName,
      when: input.whenText,
      companions: companions.join(" and "),
      page_link: input.statusUrl,
    },
    { name: input.name, sections: companions.length > 0 ? ["companions"] : [], logFallback: `interview confirmed for ${email}:\n${input.statusUrl}` },
  );
}

// The community would like a little more before it goes on
// (docs/plans/admission-flow.md §5). Says what is being asked for and nothing
// about why: a person is never told that someone raised a concern.
export async function sendAskedForMoreEmail(
  email: string,
  input: { name: string; communityName: string; statusUrl: string; application: boolean; interview: boolean },
) {
  // The community's own word for the interview, with its article: "an interview", "a call".
  const interview = (await communityVoice()).words.interview || "interview";
  const anInterview = `${/^[aeiou]/i.test(interview) ? "an" : "a"} ${interview}`;
  const wanted = [input.application && "an application", input.interview && anInterview].filter(Boolean).join(" and ");
  return sendEmailOfKind(
    email,
    "asked_for_more",
    { name: input.name, community: input.communityName, wanted, page_link: input.statusUrl },
    { name: input.name, logFallback: `asked for more for ${email}:\n${input.statusUrl}` },
  );
}

// A member's bug report or idea, sent to whoever runs this deployment
// (FEEDBACK_EMAIL, falling back to DOMAIN_EMAIL, which every deployment
// already has). Replying to the email answers the member directly: it carries
// their address as Reply-To when we have one, rather than as the sender,
// because mail "from" a member's address through our relay would fail SPF.
export async function sendFeedbackEmail(
  to: string,
  input: { subject: string; body: string; replyTo: string | null },
) {
  await deliverEmail(
    to,
    { subject: input.subject, text: input.body, replyTo: input.replyTo ?? undefined },
    `feedback for ${to}: "${input.subject}"\n${input.body}`,
  );
}

// To whoever runs the installation, when something failed (src/lib/error-alerts.ts).
export async function sendOperatorAlert(to: string, input: { subject: string; body: string }) {
  await deliverEmail(to, { subject: input.subject, text: input.body }, `error alert for ${to}: "${input.subject}"`);
}
