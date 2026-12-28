import { checkContent } from "../content";
import { defaultTerms } from "../content/placeholders";
import { renderBlocksText } from "../content/render-text";
import { getCategory, type CategoryKey } from "../notifications/catalogue";
import { defaultEmailWording, emailFieldKeys, getEmailKind, type EmailKindId, type EmailWording } from "./kinds";

// A kind of email as it goes out (community-voice plan §4.2): its text in the
// §3.1 syntax, parsed first and then filled in, so a value is never read as
// markup. The text is the kind's default unless the caller has the community's
// own (`wording`, from src/lib/voice/emails.ts, which only hands over one that
// still checks out).

export type RenderedEmail = {
  subject: string;
  text: string;
};

export type RenderedPush = { title: string; body: string };

export type EmailRenderOptions = {
  sections?: Iterable<string>;
  terms?: Readonly<Record<string, string>>;
  // Where a path such as /tasks/… is turned into an address an email can carry.
  baseUrl?: string;
  // The community's own wording, in place of the kind's default.
  wording?: EmailWording;
};

export function renderEmail(id: EmailKindId, values: Readonly<Record<string, string>>, opts: EmailRenderOptions = {}): RenderedEmail {
  const wording = opts.wording ?? defaultEmailWording(id);
  const fields = emailFieldKeys(id);
  const shared = {
    values,
    terms: opts.terms ?? defaultTerms(),
    sections: new Set(opts.sections ?? []),
    baseUrl: opts.baseUrl,
  };
  const subject = renderBlocksText(checkContent(fields.subject, wording.subject), { ...shared, singleLine: true });
  return { subject, text: renderBlocksText(checkContent(fields.body, wording.body), shared) };
}

/**
 * What a kind's push says: its own two lines, or the email's subject and first
 * paragraph for a kind whose push says what the email says. Words only, with no
 * emphasis marks or addresses. Null for a kind with no push, or whose caller
 * writes it.
 */
export function renderPush(id: EmailKindId, values: Readonly<Record<string, string>>, opts: EmailRenderOptions = {}): RenderedPush | null {
  const { push } = getEmailKind(id);
  if (push === "none" || push === "caller") return null;
  const wording = opts.wording ?? defaultEmailWording(id);
  const fields = emailFieldKeys(id);
  const shared = { values, terms: opts.terms ?? defaultTerms(), bare: true, singleLine: true };
  if (push !== "from_email") {
    return {
      title: renderBlocksText(checkContent(fields.pushTitle, wording.pushTitle ?? push.title), shared),
      body: renderBlocksText(checkContent(fields.pushBody, wording.pushBody ?? push.body), shared),
    };
  }
  const lead = checkContent(fields.body, wording.body).find((b) => b.kind === "paragraph");
  return {
    title: renderBlocksText(checkContent(fields.subject, wording.subject), shared),
    body: lead ? renderBlocksText([lead], shared) : "",
  };
}

// ── The frame (§3.6) ──
//
// Every email the platform sends wears the same frame, which no rewrite can
// touch: a greeting by name, the community's sign-off, and a footer saying who
// sent it, why the person got it, and how to change that.

export type EmailFrame = {
  communityName: string;
  // The person's name, for the greeting. Without one it is "Hello,".
  name?: string | null;
  // The community's sign-off (Settings → Voice); "— {community}" when it has none.
  signature?: string;
  // How to reach a person, from the voice settings; left out when empty.
  contactLine?: string;
  // For a member's message: who wrote it.
  writer?: string;
  // The category it was sent under, for a kind with more than one.
  category?: CategoryKey;
  // Where the member's notification settings are.
  baseUrl?: string;
};

// One footer line. With a link, the text part ends in its address and the HTML
// part shows the label as the link.
export type FooterPart = { text: string; link?: { href: string; label: string } };

/** The footer, in order, for either part of an email. */
export function footerParts(id: EmailKindId, frame: EmailFrame): FooterPart[] {
  const kind = getEmailKind(id);
  const community = frame.communityName;
  const lines: FooterPart[] = [];
  const say = (text: string) => lines.push({ text });
  const from = kind.from === "writer" && frame.writer ? `Written by ${frame.writer} for ${community}.` : `Sent by ${community}.`;
  const categoryKey = frame.category ?? (typeof kind.delivery === "string" && kind.delivery !== "transactional" ? kind.delivery : undefined);
  const category = categoryKey ? getCategory(categoryKey) : undefined;
  if (category) {
    say(`${from} You get these because: ${category.label}.`);
    if (category.emailRequired) say("These can't be turned off by email, because they ask something of you.");
    else
      lines.push({
        text: `To change what ${community} emails you about:`,
        link: {
          href: `${(frame.baseUrl ?? "").replace(/\/+$/, "")}/profile/notifications`,
          label: `Change what ${community} emails you about`,
        },
      });
  } else if (kind.because === "joining") {
    say(`${from} You get this because you asked to join ${community}.`);
  } else if (kind.because === "address") {
    say(`${from} You get this because someone asked for it with this address.`);
  } else {
    say(from);
  }
  const contact = frame.contactLine?.trim();
  if (contact) say(contact);
  return lines;
}

/** The footer's lines as the text part writes them. */
export function footerLines(id: EmailKindId, frame: EmailFrame): string[] {
  return footerParts(id, frame).map((f) => (f.link ? `${f.text} ${f.link.href}` : f.text));
}

export function greetingLine(id: EmailKindId, frame: EmailFrame): string | null {
  if (!getEmailKind(id).greets) return null;
  return frame.name?.trim() ? `Hello ${frame.name.trim()},` : "Hello,";
}

export function signOffLine(id: EmailKindId, frame: EmailFrame): string | null {
  return getEmailKind(id).signs ? frame.signature?.trim() || `— ${frame.communityName}` : null;
}

/** The text part, whole: greeting, body, sign-off and footer. */
export function frameEmail(id: EmailKindId, body: string, frame: EmailFrame): string {
  const parts = [greetingLine(id, frame), body, signOffLine(id, frame)].filter((x): x is string => x !== null);
  // "-- " on a line of its own is the plain-text signature delimiter: mail
  // programs know to leave what follows out of a quoted reply.
  parts.push(["-- ", ...footerLines(id, frame)].join("\n"));
  return parts.join("\n\n");
}
