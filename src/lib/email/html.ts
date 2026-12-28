import { checkContent } from "../content";
import { defaultTerms } from "../content/placeholders";
import { EMAIL_MUTED, EMAIL_TEXT, escapeHtml, renderBlocksHtml, textToHtml, type HtmlStyle } from "../content/render-html";
import type { Block } from "../content/types";
import { defaultEmailWording, emailFieldKeys, type EmailKindId } from "./kinds";
import { footerParts, greetingLine, signOffLine, type EmailFrame, type EmailRenderOptions } from "./render";

// The HTML part of an email (docs/plans/community-voice-plan.md §3.4, step E2):
// the same blocks and the same frame as the text part (render.ts), in one shell
// that wears the community's theme. The shell is the platform's: a community
// sets fields, never HTML. Tables and inline styles, because that is what mail
// programs agree on.
//
// It is always light. Mail programs invert colours for dark mode each in their
// own way, and a logo or an accent chosen for white can vanish; declaring light
// leaves the well-behaved ones showing exactly what was previewed.
//
// Pure and free of the database, so the composer renders the preview with it.

export type EmailLook = HtmlStyle & {
  // A full address a mail program can fetch; null shows the community's name.
  logoUrl: string | null;
};

const SYSTEM_FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

/** The design system's own look, for when the community's can't be read. */
export const DEFAULT_EMAIL_LOOK: EmailLook = {
  primary: "#3a6cd9",
  primaryText: "#ffffff",
  link: "#8a3fa8",
  fontStack: SYSTEM_FONT,
  buttonRadius: "6px",
  logoUrl: null,
};

export { SYSTEM_FONT as EMAIL_SYSTEM_FONT };

/**
 * What a person wrote, for the kinds that only frame it (`{message}`): the
 * parsed text with this recipient's values, so its bold, links and buttons
 * reach the HTML part. The text part gets the same text already merged.
 */
export type WrittenBody = { blocks: Block[]; values: Readonly<Record<string, string>> };

export type EmailHtmlInput = {
  subject: string;
  values: Readonly<Record<string, string>>;
  written?: WrittenBody;
  frame: EmailFrame;
  look: EmailLook;
} & EmailRenderOptions;

/** A whole email as HTML: header, greeting, body, sign-off and footer. */
export function renderEmailHtml(id: EmailKindId, input: EmailHtmlInput): string {
  const { frame, look, written } = input;
  const body = renderBlocksHtml(written?.blocks ?? checkContent(emailFieldKeys(id).body, (input.wording ?? defaultEmailWording(id)).body), {
    values: written?.values ?? input.values,
    terms: input.terms ?? defaultTerms(),
    sections: new Set(input.sections ?? []),
    baseUrl: input.baseUrl,
    style: look,
  });

  const greeting = greetingLine(id, frame);
  const signOff = signOffLine(id, frame);
  const p = (s: string) => `<p style="margin:0 0 16px;">${textToHtml(s)}</p>`;
  const font = `font-family:${escapeHtml(look.fontStack)};`;
  const community = escapeHtml(frame.communityName);
  const nameStyle = `${font}font-size:20px;line-height:28px;font-weight:bold;color:${EMAIL_TEXT};`;
  // The logo's alt text is the name, styled like the name, for the many mail
  // programs that don't load images until asked.
  const header = look.logoUrl
    ? `<img src="${escapeHtml(look.logoUrl)}" alt="${community}" height="48" style="display:block;width:auto;height:auto;max-width:100%;max-height:48px;border:0;${nameStyle}">`
    : `<span style="${nameStyle}">${community}</span>`;
  const footer = footerParts(id, frame)
    .map((f) => {
      const text = textToHtml(f.text);
      return f.link
        ? `<a href="${escapeHtml(f.link.href)}" style="color:${EMAIL_MUTED};text-decoration:underline;">${escapeHtml(f.link.label)}</a>`
        : text;
    })
    .map((line) => `<p style="margin:0 0 6px;">${line}</p>`)
    .join("");

  return (
    `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only">` +
    `<title>${escapeHtml(input.subject)}</title></head>` +
    `<body style="margin:0;padding:0;background-color:#f4f4f1;">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f4f4f1"><tr><td align="center" style="padding:24px 12px;">` +
    // Outlook on Windows ignores max-width, so it alone gets a fixed column.
    `<!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;text-align:left;">` +
    `<tr><td style="padding:0 4px 16px;">${header}</td></tr>` +
    `<tr><td bgcolor="#ffffff" style="background-color:#ffffff;border:1px solid #e4e4de;border-radius:8px;padding:24px 24px 8px;${font}font-size:16px;line-height:24px;color:${EMAIL_TEXT};word-break:break-word;">` +
    `${greeting ? p(greeting) : ""}${body}${signOff ? p(signOff) : ""}</td></tr>` +
    `<tr><td style="padding:16px 4px 0;${font}font-size:13px;line-height:19px;color:${EMAIL_MUTED};word-break:break-word;">${footer}</td></tr>` +
    `</table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`
  );
}
