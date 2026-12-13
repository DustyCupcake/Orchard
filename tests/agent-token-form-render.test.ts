import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import CreateTokenForm from "@/app/(app)/profile/agents/CreateTokenForm";

// A render check for the one client component S2 changed: the repo has no
// browser-level tests, so this renders the form on the server the way the page
// first sends it and reads the HTML. What it pins is the part that matters
// (docs/plans/mcp-interface-plan.md D3): writing is a separate, unticked box,
// and a community that is Read-only is not offered it at all.

const area = { value: "tasks", label: "Tasks", reads: "Read tasks.", writes: "Propose tasks and comment." };
const props = { notice: "A notice.", noticeVersion: 1, mcpUrl: "https://example.test/api/mcp" };

describe("the connect-an-agent form", () => {
  it("offers write as its own box, unticked, where the community allows writing", () => {
    const html = renderToStaticMarkup(createElement(CreateTokenForm, { ...props, areas: [area], canWrite: true }));
    expect(html).toContain('name="areas"');
    const write = html.match(/<input[^>]*name="writeAreas"[^>]*>/)?.[0] ?? "";
    expect(write).toContain('value="tasks"');
    expect(write).not.toContain("checked");
    expect(html).toContain("Propose tasks and comment.");
    expect(html).toContain("off unless you tick it");
  });

  it("offers no write box in a read-only community, and says why", () => {
    const html = renderToStaticMarkup(createElement(CreateTokenForm, { ...props, areas: [{ ...area, writes: null }], canWrite: false }));
    expect(html).not.toContain("writeAreas");
    expect(html).toContain("read but not write");
  });
});
