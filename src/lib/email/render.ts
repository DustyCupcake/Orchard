import { checkContent } from "../content";
import { defaultTerms } from "../content/placeholders";
import { renderBlocksText } from "../content/render-text";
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
