import { describe, expect, it } from "vitest";
import { checkContent } from "@/lib/content";
import { defaultTerms } from "@/lib/content/placeholders";
import { renderBlocksHtml } from "@/lib/content/render-html";
import { DEFAULT_EMAIL_LOOK, renderEmailHtml } from "@/lib/email/html";
import { EMAIL_KINDS, type EmailKindId } from "@/lib/email/kinds";
import { frameEmail, renderEmail } from "@/lib/email/render";
import { getField, sampleValuesFor } from "@/lib/content/fields";
import { emptyVoice } from "@/lib/voice/document";
import { contrastRatio, emailLook, readableOnWhite } from "@/lib/voice/theme";

// The HTML part of every email (docs/plans/community-voice-plan.md §3.2 and
// §3.4, step E2): nothing anybody writes becomes markup, it carries exactly the
// links the text part does, and it wears the community's look.

const BASE = "https://example.org";
const EVIL = `<script>alert(1)</script>"><img src=x onerror=alert(1)> & 'quoted'`;
const frame = { communityName: "Peach Please", name: "Dana", baseUrl: BASE };
const look = DEFAULT_EMAIL_LOOK;

const render = (source: string, values: Record<string, string> = {}) =>
  renderBlocksHtml(checkContent("decline.body", source), {
    values: { name: "Dana", community: "Peach Please", page_link: `${BASE}/admission/x`, ...values },
    terms: defaultTerms(),
    baseUrl: BASE,
    style: look,
  });

const unescape = (s: string) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => unescape(m[1]));
const tags = (html: string) => new Set([...html.matchAll(/<\/?([a-z0-9]+)/gi)].map((m) => m[1].toLowerCase()));

describe("written content as HTML", () => {
  it("never lets typed text or a value become markup", () => {
    for (const html of [render(EVIL), render("Hello {name}", { name: EVIL }), render(`**${EVIL}**`), render(`- ${EVIL}`), render(`> ${EVIL}`)]) {
      expect(html).not.toMatch(/<script|<img/i);
      expect(html).toContain("&lt;script&gt;");
    }
  });

  it("escapes an address inside its attribute, and links nothing unsafe", () => {
    const html = render("[button: Go]({page_link})", { page_link: `${BASE}/?a=1&b="onmouseover=x` });
    expect(html).not.toContain('"onmouseover');
    expect(hrefs(render("[Go]({page_link})", { page_link: "javascript:alert(1)" }))).toEqual([]);
  });

  it("keeps formatting, line breaks and buttons", () => {
    const html = render("**Bold** and _soft_\nnext line\n\n[button: Your page]({page_link})");
    expect(html).toContain("<strong>Bold</strong> and <em>soft</em><br>next line");
    expect(html).toMatch(new RegExp(`<a href="${BASE}/admission/x" style="display:inline-block[^"]*">Your page</a>`));
  });

  it("keeps the line breaks of a value", () => {
    expect(render("{name}", { name: "one\ntwo" })).toContain("one<br>two");
  });

  it("links a link placeholder on its own, and never a name that looks like one", () => {
    expect(hrefs(render("{page_link}"))).toEqual([`${BASE}/admission/x`]);
    expect(hrefs(render("{name}", { name: "https://evil.example" }))).toEqual([]);
  });
});

describe("every kind of email as HTML", () => {
  for (const kind of EMAIL_KINDS) {
    const id = kind.id as EmailKindId;
    const field = getField(`email.${id}.body`);

    it(`${id}: carries the links its text part carries, and no other`, () => {
      const values = { community: "Peach Please", ...sampleValuesFor(field) };
      const sections = (kind.sections ?? []).map((s) => s.name);
      const category = kind.id === "member_message" ? ("community_announcement" as const) : undefined;
      const f = { ...frame, writer: "Sam", category };
      const mail = renderEmail(id, values, { sections, baseUrl: BASE });
      const text = frameEmail(id, mail.text, f);
      const html = renderEmailHtml(id, { subject: mail.subject, values, sections, baseUrl: BASE, frame: f, look });
      const inText = [...text.matchAll(/https?:\/\/[^\s)]+/g)].map((m) => m[0]);
      expect(hrefs(html).sort()).toEqual(inText.sort());
    });

    it(`${id}: no value can add markup`, () => {
      const values = Object.fromEntries(kind.placeholders.map((k) => [k, EVIL]));
      const input = { values, sections: (kind.sections ?? []).map((s) => s.name), baseUrl: BASE, look };
      const clean = renderEmailHtml(id, { ...input, values: sampleValuesFor(field), subject: "S", frame });
      const html = renderEmailHtml(id, { ...input, subject: EVIL, frame: { ...frame, communityName: EVIL, name: EVIL, signature: EVIL, contactLine: EVIL } });
      expect([...tags(html)].filter((t) => !tags(clean).has(t))).toEqual([]);
      expect(html).not.toMatch(/<script|<img/i);
    });
  }
});

describe("what a person wrote", () => {
  it("reaches the HTML part with its formatting and this person's own values", () => {
    const blocks = checkContent("message.body", "Hello **{name}**,\n\n[button: The board](/board)");
    const html = renderEmailHtml("member_message", {
      subject: "Hi",
      values: { writer: "Sam", subject: "Hi", message: "unused" },
      written: { blocks, values: { name: "Bo <b>", writer: "Sam", community: "Peach Please" } },
      frame: { ...frame, writer: "Sam", category: "targeted_message" },
      look,
      baseUrl: BASE,
    });
    expect(html).toContain("Hello <strong>Bo &lt;b&gt;</strong>,");
    expect(hrefs(html)[0]).toBe(`${BASE}/board`);
    expect(html).toContain("Written by Sam for Peach Please.");
    expect(html).not.toContain("unused");
  });
});

describe("the community's look", () => {
  const voice = { ...emptyVoice(), colours: { primary: "#ffe680", secondary: "#ffd0dd" }, buttonShape: "pill" as const };

  it("puts readable text on any button and any link", () => {
    const l = emailLook(voice, BASE);
    expect(l.primary).toBe("#ffe680");
    expect(contrastRatio(l.primary, l.primaryText)).toBeGreaterThan(4.5);
    for (const c of ["#ffffff", "#ffd0dd", "#00ff00", "#808080", "#000000"]) {
      expect(contrastRatio(readableOnWhite(c), "#ffffff")).toBeGreaterThanOrEqual(4.5);
    }
    expect(readableOnWhite("#8a3fa8")).toBe("#8a3fa8");
  });

  it("never sends a CSS variable or a double quote, which a mail program would drop or break on", () => {
    for (const font of ["system", "humanist", "serif", "rounded"] as const) {
      expect(emailLook({ ...voice, font }, BASE).fontStack).not.toMatch(/var\(|"/);
    }
  });

  it("shows an uploaded logo from its full address, an older one from where it is, and the name without one", () => {
    const id = "11111111-2222-3333-4444-555555555555";
    const withLogo = (light: string | null) => emailLook({ ...voice, logos: { light, dark: null } }, `${BASE}/`);
    expect(withLogo(id).logoUrl).toBe(`${BASE}/api/files/${id}/email`);
    expect(withLogo("https://cdn.example/logo.png").logoUrl).toBe("https://cdn.example/logo.png");
    const html = (l: typeof look) => renderEmailHtml("login_link", { subject: "S", values: { community: "Peach Please", login_link: BASE }, frame, look: l });
    expect(html(withLogo(id))).toContain(`<img src="${BASE}/api/files/${id}/email" alt="Peach Please"`);
    expect(html(withLogo(null))).not.toContain("<img");
    expect(html(withLogo(null))).toMatch(/<span [^>]*>Peach Please<\/span>/);
  });
});
