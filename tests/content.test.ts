import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ContentView } from "@/components/content/ContentView";
import { ContentEditor } from "@/components/content/ContentEditor";
import { checkContent, ContentError, renderContentText } from "@/lib/content";
import { FIELDS, fieldDeclarationProblems, type FieldSpec } from "@/lib/content/fields";
import { isSafeHref, parseContent } from "@/lib/content/parse";
import { defaultTerms } from "@/lib/content/placeholders";
import { renderBlocksText, type RenderValues } from "@/lib/content/render-text";
import type { Block } from "@/lib/content/types";

// docs/plans/community-voice-plan.md §3.1–§3.3 and step F1. Pure: no database.
// The parser's one guarantee is that nothing typed, and no value a placeholder
// is given, comes out as markup, a link of its own, or a line break in a
// subject. Most of this file is that guarantee, checked by hand and then over
// a few thousand random inputs.

const spec = (over: Partial<FieldSpec> = {}): FieldSpec => ({
  key: "test.field",
  label: "the message",
  profile: "message",
  placeholders: [{ key: "name" }, { key: "writer" }, { key: "community" }, { key: "link" }],
  ...over,
});
const MESSAGE = spec();
const EMAIL = spec({ profile: "email", sections: [{ name: "accompaniment", when: "when someone is named" }] });
const LINE = spec({ profile: "line", label: "the subject", placeholders: [{ key: "name" }, { key: "community" }] });
const SITE = spec({ profile: "site_page", label: "the page", placeholders: [{ key: "community" }] });

const values = { name: "Dana", writer: "Sam", community: "Peach Please", link: "https://example.org/x/abc" };
const opts = { values, terms: defaultTerms() };

const problems = (source: string, s: FieldSpec = MESSAGE) => parseContent(source, s).problems.map((p) => p.message);
const text = (source: string, s: FieldSpec = MESSAGE, extra: Partial<RenderValues> = {}) => {
  const r = parseContent(source, s);
  expect(r.problems).toEqual([]);
  return renderBlocksText(r.blocks, { ...opts, ...extra, singleLine: s.profile === "line" });
};
const html = (source: string, s: FieldSpec = MESSAGE, v: Record<string, string> = values) =>
  renderToStaticMarkup(createElement(ContentView, { blocks: parseContent(source, s).blocks, values: v, terms: defaultTerms() }));

describe("the field declarations", () => {
  it("are all consistent with their profiles", () => {
    for (const f of Object.values(FIELDS)) expect(fieldDeclarationProblems(f)).toEqual([]);
  });

  it("catch a private placeholder offered on a public page", () => {
    expect(fieldDeclarationProblems(spec({ profile: "site_section", placeholders: [{ key: "name" }] }))).toEqual([
      "test.field: {name} isn't public",
    ]);
    expect(fieldDeclarationProblems(spec({ required: [{ key: "nope", why: "" }], placeholders: [] }))).toHaveLength(1);
  });
});

describe("the syntax", () => {
  it("reads paragraphs, keeping their line breaks, and blank lines between them", () => {
    expect(text("one\ntwo\n\n\n\nthree")).toBe("one\ntwo\n\nthree");
  });

  it("reads emphasis, but not inside words", () => {
    const blocks = checkContent("member_invite.body", "**bold** _it_ snake_case_name a_b@x.org {link}");
    expect(blocks[0]).toMatchObject({ kind: "paragraph" });
    expect(text("**bold** and _it_")).toBe("*bold* and _it_");
    expect(text("snake_case_name a_b@x.org 2*3*4")).toBe("snake_case_name a_b@x.org 2*3*4");
    expect(text("**unclosed and _also")).toBe("**unclosed and _also");
  });

  it("reads links, buttons, lists, notes and headings where the profile allows them", () => {
    expect(text("See [the site](https://example.org) or [https://a.org](https://a.org)")).toBe(
      "See the site (https://example.org) or https://a.org",
    );
    expect(text("[button: See your page]({link})")).toBe("See your page: https://example.org/x/abc");
    expect(text("- one\n- two\n1. first\n2. second")).toBe("- one\n- two\n\n1. first\n2. second");
    expect(text("> if this wasn't you, ignore it")).toBe("if this wasn't you, ignore it");
    expect(text("## About us\n\n### Smaller", SITE)).toBe("About us\n\nSmaller");
  });

  it("refuses what the profile doesn't allow, naming the line", () => {
    expect(parseContent("hello\n## Heading", MESSAGE).problems).toEqual([
      { line: 2, message: "Headings can't be used in the message" },
    ]);
    expect(problems("# Title", SITE)).toEqual(["The title is the only top-level heading: write ## for a heading"]);
    expect(problems("### Small", EMAIL)[0]).toBe("Use ## for a heading here");
    expect(problems("> note", SITE)).toEqual([`Quiet notes (a line starting "> ") can't be used in the page`]);
    expect(problems("[x](https://a.org)", LINE)).toEqual(["Links can't be used in the subject"]);
    expect(problems("one\ntwo", LINE)).toEqual(["The subject is one line"]);
    expect(problems("one\u2028two", LINE)).toEqual(["The subject is one line"]);
    expect(problems("Click [button: here](https://a.org) now")).toEqual(["A button goes on a line of its own"]);
    expect(problems("[](https://a.org)")).toEqual(["A link needs some words to click on, between the [ and the ]"]);
    // A "[" inside a label ends the outer one, so this is text around one link, never a link in a link.
    expect(problems("[a [b](https://a.org)](https://b.org)")).toEqual([]);
    expect(text("[a [b](https://a.org)](https://b.org)")).toBe("[a b (https://a.org)](https://b.org)");
  });

  it("takes \\ before a character that would otherwise mean something", () => {
    expect(text("\\{name\\} \\*\\*x\\*\\* \\[a\\](b)")).toBe("{name} **x** [a](b)");
    expect(text("\\- not a list\n\\## not a heading")).toBe("- not a list\n## not a heading");
  });
});

describe("links", () => {
  it("go only to http(s), mailto, a path on this site, or a link placeholder", () => {
    for (const ok of ["https://example.org/a?b=c#d", "http://example.org", "mailto:hi@example.org", "/apply", "/"]) {
      expect(isSafeHref(ok)).toBe(true);
    }
    for (const bad of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "data:text/html,x",
      "vbscript:x",
      "//evil.example",
      "/\\evil.example",
      "https://",
      "https:/x",
      "ftp://example.org",
      "https://a.org/\"onmouseover=x",
      "example.org",
      "",
    ]) {
      expect(isSafeHref(bad), bad).toBe(false);
    }
  });

  it("refuse a dangerous target when saved, saying why", () => {
    expect(problems("[x](javascript:alert(1))")).toEqual([`A link can't go to "javascript:" addresses`]);
    expect(problems("[x](www.example.org)")[0]).toMatch(/isn't a link that can be used/);
    expect(problems("[x]({name})")).toEqual(["{name} isn't a link, so a link can't go to it"]);
  });

  it("carry the site's full address in a face read away from the site", () => {
    expect(text("[apply](/apply) [x](https://a.org/b)", MESSAGE, { baseUrl: "https://orchard.example/" })).toBe(
      "apply (https://orchard.example/apply) x (https://a.org/b)",
    );
    expect(text("[apply](/apply)")).toBe("apply (/apply)");
  });

  it("render a placeholder whose value isn't a safe address as words only", () => {
    const evil = { ...values, link: "javascript:alert(1)" };
    expect(text("[button: Go]({link})", MESSAGE, { values: evil })).toBe("Go");
    expect(html("[Go]({link}) and {link}", MESSAGE, evil)).not.toContain("<a");
    // A name that looks like an address is still a name.
    expect(html("{name}", MESSAGE, { ...values, name: "https://evil.example" })).not.toContain("<a");
  });
});

describe("placeholders", () => {
  it("are filled in once, after the text is read", () => {
    expect(text("Hi {name}, from {writer} at {community}")).toBe("Hi Dana, from Sam at Peach Please");
    const tricky = { ...values, name: "{writer} **x** [y](javascript:z) <b>" };
    expect(text("Hi {name}", MESSAGE, { values: tricky })).toBe("Hi {writer} **x** [y](javascript:z) <b>");
    expect(html("Hi {name}", MESSAGE, tricky)).toBe(
      '<div class="flex flex-col gap-3 text-[length:var(--text-body)] text-[var(--text)]"><p>Hi {writer} **x** [y](javascript:z) &lt;b&gt;</p></div>',
    );
  });

  it("refuse one the field doesn't offer, with what it does", () => {
    expect(problems("{nope}")).toEqual(["There is no {nope}. The message can use {name}, {writer}, {community} and {link}"]);
    expect(problems("{name}", SITE)).toEqual(["{name} can't be used in the page"]);
    expect(problems("{sender}")).toEqual(["{sender} is called {writer} now"]);
    expect(problems("a { b")).toEqual(["A { starts a placeholder such as {name}. Write \\{ for a brace"]);
    expect(problems("closing } on its own is fine")).toEqual([]);
  });

  it("reads the community's words", () => {
    expect(text("Your {term.interview}")).toBe("Your interview");
    expect(text("Your {term.interview}", MESSAGE, { terms: { interview: "intro call" } })).toBe("Your intro call");
    expect(problems("{term.nope}")[0]).toMatch(/^There is no \{term\.nope\}/);
  });

  it("insist on the ones a field can't do without, outside any optional section", () => {
    const needsLink = spec({ required: [{ key: "link", why: "or nobody gets their link" }] });
    expect(problems("Hello", needsLink)).toEqual(["The message needs {link} in it, or nobody gets their link"]);
    expect(problems("[button: Go]({link})", needsLink)).toEqual([]);
    const emailNeedsLink = { ...EMAIL, required: needsLink.required };
    expect(problems("{#section accompaniment}\n{link}\n{/section}", emailNeedsLink)).toEqual([
      "The message needs {link} in it, or nobody gets their link",
    ]);
  });

  it("can't put a line break into a one-line field", () => {
    expect(text("Hi {name}", LINE, { values: { ...values, name: "a\r\nBcc: x@y\u2028z" } })).toBe("Hi a Bcc: x@y z");
  });
});

describe("optional sections", () => {
  const source = "Welcome.\n\n{#section accompaniment}\nSomeone will accompany you.\n{/section}\n\nBye.";

  it("are sent only when switched on", () => {
    expect(text(source, EMAIL)).toBe("Welcome.\n\nBye.");
    expect(text(source, EMAIL, { sections: new Set(["accompaniment"]) })).toBe("Welcome.\n\nSomeone will accompany you.\n\nBye.");
  });

  it("must be declared, closed, and not nested", () => {
    expect(problems("{#section other}\nx\n{/section}", EMAIL)[0]).toMatch(/no section called "other"/);
    expect(problems("{#section accompaniment}\nx", EMAIL)).toEqual([
      'The section "accompaniment" is never ended: finish it with {/section}',
    ]);
    expect(problems("{/section}", EMAIL)[0]).toBe("{/section} ends a section, and none was started");
    expect(problems("{#section accompaniment}\n{#section accompaniment}\n{/section}\n{/section}", EMAIL)).toEqual([
      "A section can't start inside another section",
    ]);
    expect(problems("{#section accompaniment}\nx\n{/section}")).toEqual(["The message has no optional sections"]);
  });

  it("can be reworded but not dropped, emptied, or left without what they are there to say", () => {
    const s = spec({ profile: "email", sections: [{ name: "extra", when: "when there is a link", needs: "link", only: ["link"] }] });
    expect(problems("Hi\n{#section extra}\nHere: {link}\n{/section}", s)).toEqual([]);
    expect(problems("Hi", s)).toEqual([
      'The message needs the section "extra", sent when there is a link: put its text between {#section extra} and {/section}',
    ]);
    expect(problems("{#section extra}\n{/section}", s)[0]).toMatch(/^The message needs the section "extra"/);
    expect(problems("{#section extra}\nHere\n{/section}", s)).toEqual(['The section "extra" needs {link} in it']);
    expect(problems("{link}\n{#section extra}\n{link}\n{/section}", s)).toEqual([
      '{link} can only be used inside the section "extra": it is empty when that isn\'t sent',
    ]);
  });
});

describe("checkContent and renderContentText", () => {
  it("throw a ContentError naming the field and line", () => {
    expect(() => checkContent("member_invite.body", "hi\n{nope}\n{link}")).toThrow(ContentError);
    expect(() => checkContent("member_invite.body", "hi\n{nope}\n{link}")).toThrow(/^Line 2 of the message: There is no \{nope\}/);
    expect(() => checkContent("member_invite.body", "hi")).toThrow("The message needs {link} in it, or nobody gets their personal link");
  });

  it("render with the default words", () => {
    expect(renderContentText("member_invite.subject", "{writer} invites you", { writer: "Sam" })).toBe("Sam invites you");
  });
});

describe("the web face", () => {
  it("renders each block as an element, opening outside links in a new tab", () => {
    const out = html("**b** _i_ [site](https://a.org) [here](/apply)\n\n- x\n\n[button: Go]({link})\n\n> quiet");
    expect(out).toContain("<strong>b</strong> <em>i</em>");
    expect(out).toContain('href="https://a.org" target="_blank" rel="noopener noreferrer"');
    expect(out).toContain('<a class="text-[var(--accent-1)] underline underline-offset-2" href="/apply">here</a>');
    expect(out).toContain("<ul");
    expect(out).toContain('href="https://example.org/x/abc"');
  });
});

describe("the editor", () => {
  it("draws the field, its placeholders, the cheat-sheet and the preview, with the problems it finds", () => {
    const out = renderToStaticMarkup(
      createElement(ContentEditor, {
        field: "member_invite.body",
        name: "body",
        id: "invite-body",
        label: "Message",
        defaultValue: "Hi {name}\n{nope}",
      }),
    );
    expect(out).toContain('name="body"');
    expect(out).toContain("{writer}");
    expect(out).toContain("Formatting");
    expect(out).toContain("[button: Words](https://…)");
    expect(out).not.toContain("## Heading");
    expect(out).toContain("Line 2: There is no {nope}");
    expect(out).toContain("The message needs {link} in it");
    expect(out).toContain('aria-invalid="true"');
    expect(out).toContain("Preview, with sample details");
  });
});

// ---------------------------------------------------------------------------
// The guarantee, over random input
// ---------------------------------------------------------------------------

// A small seeded generator, so a failure prints a seed that reproduces it.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PIECES = [
  "<", ">", "&", '"', "'", "<script>alert(1)</script>", "<a href=x>", "<img src=x onerror=y>", "javascript:", "data:",
  "{", "}", "{name}", "{link}", "{writer}", "{nope}", "{term.interview}", "\\", "\\{", "[", "]", "(", ")",
  "[x](https://a.org)", "[y](javascript:alert(1))", "[button: Go]({link})", "[z]({name})", "**", "_", "*",
  "## ", "### ", "# ", "- ", "1. ", "> ", "{#section accompaniment}", "{/section}", "\n", "\n\n", " ", "word",
  "https://e.org", "//evil", "\u2028", "\r\n", "é", "😀",
];

function randomSource(next: () => number): string {
  const n = 1 + Math.floor(next() * 30);
  let out = "";
  for (let i = 0; i < n; i++) out += PIECES[Math.floor(next() * PIECES.length)];
  return out;
}

function countLinks(blocks: Block[], v: Record<string, string>): number {
  let n = 0;
  const safe = (t: { kind: string; key?: string; href?: string }) =>
    t.kind === "url" ? true : isSafeHref(v[t.key as string]);
  const walk = (nodes: import("@/lib/content/types").Inline[]) => {
    for (const x of nodes) {
      if (x.kind === "link") {
        if (safe(x.target)) n++;
        walk(x.children);
      } else if (x.kind === "strong" || x.kind === "em") walk(x.children);
      else if (x.kind === "placeholder" && x.key === "link" && isSafeHref(v.link)) n++;
    }
  };
  for (const b of blocks) {
    if (b.kind === "paragraph" || b.kind === "note") b.lines.forEach(walk);
    else if (b.kind === "heading") walk(b.children);
    else if (b.kind === "list") b.items.forEach(walk);
    else if (b.kind === "button") {
      if (safe(b.target)) n++;
      walk(b.label);
    } else if (b.kind === "section") n += countLinks(b.blocks, v);
  }
  return n;
}

const ALLOWED_TAGS = new Set(["div", "p", "br", "strong", "em", "a", "ul", "ol", "li", "h2", "h3", "span"]);

describe("nothing typed or filled in becomes markup", () => {
  const SEEDS = 3000;

  it("over random text and random values, in every profile", () => {
    const specs = [MESSAGE, EMAIL, LINE, SITE, spec({ profile: "site_section", placeholders: [{ key: "community" }] })];
    for (let seed = 1; seed <= SEEDS; seed++) {
      const next = rng(seed);
      const s = specs[seed % specs.length];
      const source = randomSource(next);
      const v = {
        name: randomSource(next),
        writer: randomSource(next),
        community: randomSource(next),
        link: next() < 0.5 ? "https://example.org/x" : randomSource(next),
      };
      const sections = new Set(["accompaniment"]);
      const label = `seed ${seed}: ${JSON.stringify(source)}`;

      const parsed = parseContent(source, s);
      const out = renderToStaticMarkup(
        createElement(ContentView, { blocks: parsed.blocks, values: v, terms: defaultTerms(), sections, singleLine: s.profile === "line" }),
      );

      // Only the renderer's own tags, with only its own attributes.
      // Text is escaped, so every "<" in the output opens one of the renderer's tags.
      for (const [, tag, attrs] of out.matchAll(/<\/?([a-zA-Z0-9]+)([^>]*)>/g)) {
        expect(ALLOWED_TAGS.has(tag), `${label} tag ${tag}`).toBe(true);
        for (const [, attr] of attrs.matchAll(/\s([a-zA-Z-]+)="/g)) {
          expect(["class", "href", "target", "rel"].includes(attr), `${label} attr ${attr}`).toBe(true);
        }
        expect(attrs.replace(/\s[a-zA-Z-]+="[^"]*"/g, "").replace(/\/$/, "").trim(), `${label} stray ${attrs}`).toBe("");
      }
      // Every link the page has is one the parser made, to a safe address.
      for (const [, href] of out.matchAll(/href="([^"]*)"/g)) {
        const decoded = href.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
        expect(isSafeHref(decoded), `${label} href ${href}`).toBe(true);
      }
      expect((out.match(/<a /g) ?? []).length, label).toBe(countLinks(parsed.blocks, v));

      // The text face never throws, and a one-line field stays one line.
      const plain = renderBlocksText(parsed.blocks, { values: v, terms: defaultTerms(), sections, singleLine: s.profile === "line" });
      if (s.profile === "line") expect(/[\r\n\u2028\u2029\u0085]/.test(plain), label).toBe(false);
    }
  });
});
