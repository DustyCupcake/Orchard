import { checkContent } from "../content";
import { defaultTerms } from "../content/placeholders";
import { renderBlocksText } from "../content/render-text";
import { getCategory, type CategoryKey } from "../notifications/catalogue";
import { emailFieldKeys, getEmailKind, type EmailKindId } from "./kinds";

// A kind of email as it goes out (community-voice plan §4.2): its text in the
// §3.1 syntax, parsed first and then filled in, so a value is never read as
// markup. Until E3 the text is always the kind's default; E3 puts a community's
// published rewrite first, falling back to the default when it no longer
// checks out.

export type RenderedEmail = {
  subject: string;
  text: string;
  // The first paragraph, for a push that says what the email says
  // (`push: "from_email"`).
  lead: string;
};

export type EmailRenderOptions = {
  sections?: Iterable<string>;
  terms?: Readonly<Record<string, string>>;
  // Where a path such as /tasks/… is turned into an address an email can carry.
  baseUrl?: string;
};

export function renderEmail(id: EmailKindId, values: Readonly<Record<string, string>>, opts: EmailRenderOptions = {}): RenderedEmail {
  const kind = getEmailKind(id);
  const fields = emailFieldKeys(id);
  const shared = {
    values,
    terms: opts.terms ?? defaultTerms(),
    sections: new Set(opts.sections ?? []),
    baseUrl: opts.baseUrl,
  };
  const subject = renderBlocksText(checkContent(fields.subject, kind.subject), { ...shared, singleLine: true });
  const blocks = checkContent(fields.body, kind.body);
  const text = renderBlocksText(blocks, shared);
  const lead = blocks.length > 0 ? renderBlocksText(blocks.slice(0, 1), shared) : "";
  return { subject, text, lead };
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

/** The footer's lines, in order. */
export function footerLines(id: EmailKindId, frame: EmailFrame): string[] {
  const kind = getEmailKind(id);
  const community = frame.communityName;
  const lines: string[] = [];
  const from = kind.from === "writer" && frame.writer ? `Written by ${frame.writer} for ${community}.` : `Sent by ${community}.`;
  const categoryKey = frame.category ?? (typeof kind.delivery === "string" && kind.delivery !== "transactional" ? kind.delivery : undefined);
  const category = categoryKey ? getCategory(categoryKey) : undefined;
  if (category) {
    lines.push(`${from} You get these because: ${category.label}.`);
    lines.push(
      category.emailRequired
        ? "These can't be turned off by email, because they ask something of you."
        : `To change what ${community} emails you about: ${(frame.baseUrl ?? "").replace(/\/+$/, "")}/profile/notifications`,
    );
  } else if (kind.because === "joining") {
    lines.push(`${from} You get this because you asked to join ${community}.`);
  } else if (kind.because === "address") {
    lines.push(`${from} You get this because someone asked for it with this address.`);
  } else {
    lines.push(from);
  }
  const contact = frame.contactLine?.trim();
  if (contact) lines.push(contact);
  return lines;
}

/** The email's whole text: greeting, body, sign-off and footer. */
export function frameEmail(id: EmailKindId, body: string, frame: EmailFrame): string {
  const kind = getEmailKind(id);
  const parts: string[] = [];
  if (kind.greets) parts.push(frame.name?.trim() ? `Hello ${frame.name.trim()},` : "Hello,");
  parts.push(body);
  if (kind.signs) parts.push(frame.signature?.trim() || `— ${frame.communityName}`);
  // "-- " on a line of its own is the plain-text signature delimiter: mail
  // programs know to leave what follows out of a quoted reply.
  parts.push(["-- ", ...footerLines(id, frame)].join("\n"));
  return parts.join("\n\n");
}
