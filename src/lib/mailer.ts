import nodemailer from "nodemailer";
import { db } from "@/db";
import { community } from "@/db/schema";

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
async function sendViaBrevoApi(from: Sender, to: string, subject: string, text: string, replyTo?: string) {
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
async function sendPlainTextEmail(
  to: string,
  subject: string,
  text: string,
  logFallback: string,
  replyTo?: string,
): Promise<"sent" | "logged"> {
  const from = await emailSender();

  if (process.env.BREVO_API_KEY) {
    await sendViaBrevoApi(from, to, subject, text, replyTo);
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
    ...(replyTo ? { replyTo } : {}),
  });
  return "sent";
}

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

/** Whether this installation can actually deliver mail (a provider is configured). */
export function isMailConfigured(): boolean {
  return Boolean(process.env.BREVO_API_KEY || process.env.SMTP_HOST);
}

export async function sendMagicLinkEmail(email: string, url: string) {
  const subject = "Your Orchard login link";
  const text = `Click to log in to Orchard:\n\n${url}\n\nThis link expires in 15 minutes and works once.`;
  await sendPlainTextEmail(email, subject, text, `magic link for ${email}:\n${url}`);
}

// "[Coordinator] thinks this is a fit for you: [task]. A yes, no, or
// not-now are all fine — reply within [N days]." — see docs/spec.md's
// Task assignment notification. The first real click-to-act email this
// app sends — every prior notification stayed a visible in-app flag,
// deliberately, since nothing needed one-click action before this (see
// docs/plans/development-plan.md's Phase 51). Each of the three URLs already
// carries its own single-use, single-action token — see
// src/lib/notifications/action-tokens.ts — so clicking one needs no
// login and can't be repurposed into a different response.
export async function sendTaskNominationEmail(
  email: string,
  input: {
    nominatorName: string;
    taskTitle: string;
    message: string | null;
    responseDays: number;
    acceptUrl: string;
    declineUrl: string;
    notNowUrl: string;
  },
) {
  const subject = `${input.nominatorName} thinks "${input.taskTitle}" is a fit for you`;
  const text = [
    `${input.nominatorName} thinks this is a fit for you: ${input.taskTitle}`,
    input.message ? `\n"${input.message}"` : null,
    `\nA yes, no, or not-now are all fine — reply within ${input.responseDays} day${input.responseDays === 1 ? "" : "s"}.`,
    `\nAccept: ${input.acceptUrl}`,
    `Not for me: ${input.declineUrl}`,
    `Not right now: ${input.notNowUrl}`,
    `\nNo response by the deadline releases it back to Unclaimed automatically — no penalty either way.`,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");

  await sendPlainTextEmail(
    email,
    subject,
    text,
    `task nomination for ${email} ("${input.taskTitle}"):\nAccept: ${input.acceptUrl}\nNot for me: ${input.declineUrl}\nNot right now: ${input.notNowUrl}`,
  );
}

// The halfway reminder for a nomination nobody has answered yet — spec's
// "a reminder goes out partway through the window". It carries no answer links:
// the original email's links are single-use tokens that can't be reissued from
// what is stored, and the Dashboard has the same three answers.
export async function sendNominationReminderEmail(
  email: string,
  input: { nominatorName: string; taskTitle: string; dashboardUrl: string },
) {
  const subject = `Still waiting on your answer: "${input.taskTitle}"`;
  const text = [
    `${input.nominatorName} asked if you could take on ${input.taskTitle}, and hasn't had an answer yet.`,
    ``,
    `A yes, no, or not-now are all fine. You can answer from your dashboard, or with the buttons in the first email.`,
    ``,
    `${input.dashboardUrl}`,
    ``,
    `If there is no answer by the deadline it goes back to Unclaimed automatically, no penalty either way.`,
  ].join("\n");
  await sendPlainTextEmail(email, subject, text, `nomination reminder for ${email} ("${input.taskTitle}")`);
}

// A holder asked to say they are still doing a task (permissions overhaul plan
// §2.6): the month-before reminder and the due-date one. One link, to the task,
// where "Still doing this" is one click.
export async function sendTaskConfirmationEmail(
  email: string,
  input: { taskTitle: string; dueLabel: string; due: boolean; taskUrl: string },
) {
  const subject = input.due
    ? `Please confirm you are still doing "${input.taskTitle}"`
    : `"${input.taskTitle}" needs your confirmation by ${input.dueLabel}`;
  const text = [
    input.due
      ? `Your confirmation for ${input.taskTitle} was due on ${input.dueLabel}.`
      : `Your community asks holders of ${input.taskTitle} to say, now and then, that they are still doing it. Yours is due on ${input.dueLabel}.`,
    ``,
    `One click on the task, "Still doing this", is all it takes:`,
    input.taskUrl,
    ``,
    input.due
      ? `If it isn't confirmed within a day you stay on the task, but you stop having what it grants and it opens up for others. You can still confirm after that, as long as nobody else has taken your place.`
      : `If it isn't confirmed by then you stay on the task, but you stop having what it grants and it opens up for others.`,
  ].join("\n");
  await sendPlainTextEmail(email, subject, text, `task confirmation for ${email} ("${input.taskTitle}")`);
}

// A holder told what became of a concern about a task they hold, or a handler told
// one reached them (permissions overhaul plan §2.8). Never says who raised it.
export async function sendObjectionNoticeEmail(
  email: string,
  input: { subject: string; body: string; url: string },
) {
  const text = [input.body, ``, input.url].join("\n");
  await sendPlainTextEmail(email, input.subject, text, `objection notice for ${email} ("${input.subject}")`);
}

// "Confirm this address receives mail" — the last step before a member
// points their delivery at it, and therefore everything
// `contact_method.verified_at` is asserting. One action, one URL, and no
// login needed to read it: the token carries the member id, so this points
// at /profile/contact?verify=… rather than a route of its own, and that screen
// consumes the token on arrival.
export async function sendEmailVerificationEmail(email: string, url: string) {
  const subject = "Confirm this email address";
  const text = [
    `Someone asked to make ${email} the address Orchard emails them at.`,
    ``,
    `Confirm it here:`,
    url,
    ``,
    `The link works once and lasts a day. If you didn't ask for this, ignore it — the address stays exactly as it was.`,
  ].join("\n");
  await sendPlainTextEmail(email, subject, text, `email verification for ${email}:\n${url}`);
}

// A plain outbound message (targeted or community-wide announcement) —
// see docs/spec.md's Outbound communications and
// docs/plans/development-plan.md's Phase 53. One-way, no action tokens: "a
// plain message has nothing to click," unlike the task-nomination
// email above.
export async function sendOutboundMessageEmail(
  email: string,
  input: { senderName: string; subject: string; body: string },
) {
  const text = `From ${input.senderName}:\n\n${input.body}`;
  await sendPlainTextEmail(email, input.subject, text, `outbound message for ${email}: "${input.subject}"`);
}

// D7 (docs/plans/archive/cycle-scope-remediation-plan.md §4.7) — the one backstop
// notification: a critical task in the backstop's scope has hard-flagged.
// Informational, no action token: the backstop's own job is to get it
// moving, which the ordinary claim path already lets them do; this email
// just tells them it happened.
export async function sendBackstopHardFlagEmail(
  email: string,
  input: { taskTitle: string; taskUrl: string },
) {
  const subject = `Critical task hard-flagged: ${input.taskTitle}`;
  const text = [
    `A critical task in your backstop scope has hard-flagged — no owner, past the point its deadline tolerates:`,
    `\n${input.taskTitle}`,
    `\nAs this scope's backstop, getting it moving is yours: claim it yourself or find it an owner. It stays open and claimable by anyone until then.`,
    `\n${input.taskUrl}`,
  ].join("\n");
  await sendPlainTextEmail(email, subject, text, `backstop hard flag ("${input.taskTitle}"):\n${input.taskUrl}`);
}

// Sent when somebody asks a named member to look at a support link
// (docs/plans/admission-flow.md §2): one email each, never a broadcast, because
// nothing should announce a person's existence beyond who was asked. No action
// token and no per-person state — the link has exactly one action (open it, say
// how you know them) and recording a support is idempotent by construction. It
// promises nothing about a deadline, because there isn't one: support is a
// shortcut alongside the person's own path, not something they wait on.
export async function sendSupportRequestEmail(
  email: string,
  input: { askerName: string; communityName: string; supportUrl: string },
) {
  const subject = `${input.askerName} asked you to vouch for someone joining ${input.communityName}`;
  const text = [
    `${input.askerName} has asked you to support someone's request to join ${input.communityName}.`,
    ``,
    `If you know them, or you'd expect them to fit, this link is all it takes:`,
    `${input.supportUrl}`,
    ``,
    `You'll be asked to say how you know them. Nothing about this is broadcast. If you don't know them, you can ignore this — nothing happens to them either way, they just carry on with the process they're already in.`,
  ].join("\n");
  await sendPlainTextEmail(email, subject, text, `support request for ${email}:\n${input.supportUrl}`);
}

// An administrator's invitation to somebody the community already knows
// (docs/plans/archive/existing-member-invites-plan.md). The subject and text arrive
// fully merged — the person's own link is already in the text — so this adds
// nothing of its own. Returns whether it was delivered or only logged, because
// the administrator's screen has to say so rather than report success for mail
// that never left (D9, §4).
export async function sendMemberInviteEmail(
  email: string,
  input: { subject: string; text: string },
): Promise<"sent" | "logged"> {
  return sendPlainTextEmail(email, input.subject, input.text, `existing-member invitation for ${email}:\n${input.text}`);
}

// The two emails a person in the admission funnel always gets
// (docs/plans/admission-flow.md §6): that we have them, with the private link to
// follow where they are, and that they are in. Nothing else is sent to
// someone who is not yet a member, so these are deliberately plain and each
// carries only what that moment needs. The link is the arrival's own token
// (§4) — the one place they can see where they are, and nobody else can.
export async function sendAdmissionReceivedEmail(
  email: string,
  input: { name: string; communityName: string; statusUrl: string },
) {
  const subject = `We have your application to ${input.communityName}`;
  const text = [
    `Hello ${input.name},`,
    ``,
    `${input.communityName} has your request to join. You don't need to do anything now unless the page below says so.`,
    ``,
    `This link is yours — it shows where things are, and what happens next:`,
    `${input.statusUrl}`,
    ``,
    `Please keep it to yourself; anyone who has it can see your progress.`,
  ].join("\n");
  await sendPlainTextEmail(email, subject, text, `admission received for ${email}:\n${input.statusUrl}`);
}

export async function sendAdmissionAcceptedEmail(
  email: string,
  input: { name: string; communityName: string; statusUrl: string; loginUrl: string; signInInvited?: boolean; accompaniment?: boolean },
) {
  const subject = `You're in — welcome to ${input.communityName}`;
  const text = [
    `Hello ${input.name},`,
    ``,
    `You've been accepted into ${input.communityName}.`,
    ``,
    ...(input.signInInvited
      ? [
          `You'll get a separate email from the community's sign-in service, asking you to set up how you sign in. Do that first, then come back here:`,
          `${input.loginUrl}`,
        ]
      : [`To sign in, request a login link here with this email address:`, `${input.loginUrl}`]),
    ...(input.accompaniment
      ? [
          ``,
          `Someone from ${input.communityName} will be named to accompany you: a person you can ask questions of and check in with while you find your feet. You'll see who it is on your dashboard, and you'll get an email when it's settled. If it isn't a good fit, you can ask for someone else there, and nobody will mind.`,
        ]
      : []),
    ``,
    `Your progress page, if you want to look back at it:`,
    `${input.statusUrl}`,
  ].join("\n");
  await sendPlainTextEmail(email, subject, text, `admission accepted for ${email}:\n${input.statusUrl}`);
}

// Sent once each time somebody takes on accompanying a new member (see src/lib/accompaniment.ts).
export async function sendAccompanierNamedEmail(
  email: string,
  input: { name: string; communityName: string; accompanierName: string; dashboardUrl: string },
) {
  const subject = `${input.accompanierName} will accompany you in ${input.communityName}`;
  const text = [
    `Hello ${input.name},`,
    ``,
    `${input.accompanierName} has taken on accompanying you in ${input.communityName}: someone you can ask questions of and check in with while you find your feet.`,
    ``,
    `You can see who they are on your dashboard, ask for someone else if it isn't a good fit, and choose whether they can see a little more about you, such as your working style. By default they can't.`,
    ``,
    `${input.dashboardUrl}`,
  ].join("\n");
  await sendPlainTextEmail(email, subject, text, `accompanier named for ${email}: ${input.accompanierName}`);
}

// docs/plans/getting-started-plan.md slice C: an event has opened. The link is
// the walkthrough's step for it, which asks whether you're coming and then
// what you'd like to do.
export async function sendEventOpenedEmail(
  email: string,
  input: { communityName: string; eventName: string; dates: string | null; url: string },
) {
  const subject = `${input.eventName} is open in ${input.communityName}`;
  const text = [
    `${input.eventName}${input.dates ? ` (${input.dates})` : ""} is now open in ${input.communityName}.`,
    ``,
    `Let everyone know whether you're coming, and pick something to do while there's plenty to choose from:`,
    ``,
    input.url,
    ``,
    `You can turn these emails off under Notifications on your profile.`,
  ].join("\n");
  await sendPlainTextEmail(email, subject, text, `event opened for ${email}: ${input.eventName}`);
}

// The interview emails (docs/plans/admission-flow.md §6): the link to choose times, and
// the confirmed time. Both carry the person's own page, which is where they pick
// availability and where the confirmed time is shown.
export async function sendInterviewInviteEmail(
  email: string,
  input: { name: string; communityName: string; statusUrl: string },
) {
  const subject = `Choose times for your conversation with ${input.communityName}`;
  const text = [
    `Hello ${input.name},`,
    ``,
    `${input.communityName} would like to talk with you. Please paint the times you're free on your page — nobody sees anyone else's times until one is confirmed:`,
    `${input.statusUrl}`,
    ``,
    `Once a time suits you and the people who'll be on the call, we'll confirm it and tell you.`,
  ].join("\n");
  await sendPlainTextEmail(email, subject, text, `interview invitation for ${email}:\n${input.statusUrl}`);
}

export async function sendInterviewConfirmedEmail(
  email: string,
  input: { name: string; communityName: string; whenText: string; statusUrl: string; companions?: string[] },
) {
  const subject = `Your conversation with ${input.communityName} is booked`;
  const text = [
    `Hello ${input.name},`,
    ``,
    `Your conversation with ${input.communityName} is booked for ${input.whenText}.`,
    ...(input.companions && input.companions.length > 0
      ? [``, `${input.companions.join(" and ")} will be there too, as you asked.`]
      : []),
    ``,
    `Your page, in case you need it:`,
    `${input.statusUrl}`,
  ].join("\n");
  await sendPlainTextEmail(email, subject, text, `interview confirmed for ${email}:\n${input.statusUrl}`);
}

// The community would like a little more before it goes on (docs/plans/admission-flow.md
// §5, "ask for more"). Says what is being asked for and nothing about why: a person
// is never told that someone raised a concern, who it was, or what it said.
export async function sendAskedForMoreEmail(
  email: string,
  input: { name: string; communityName: string; statusUrl: string; application: boolean; interview: boolean },
) {
  const wanted = [input.application && "an application", input.interview && "a conversation"].filter(Boolean).join(" and ");
  const subject = `${input.communityName} would like to know a little more`;
  const text = [
    `Hello ${input.name},`,
    ``,
    `Before ${input.communityName} goes any further, it would like ${wanted} from you.`,
    ``,
    `Your page says what to do, and lets you do it:`,
    `${input.statusUrl}`,
    ``,
    `You can stop at any time, without giving a reason.`,
  ].join("\n");
  await sendPlainTextEmail(email, subject, text, `asked for more for ${email}:\n${input.statusUrl}`);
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
  await sendPlainTextEmail(
    to,
    input.subject,
    input.body,
    `feedback for ${to}: "${input.subject}"\n${input.body}`,
    input.replyTo ?? undefined,
  );
}
