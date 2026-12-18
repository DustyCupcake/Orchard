import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Field } from "@/components/ui/Form";
import FlashBanner, { noticeText } from "@/components/ui/FlashBanner";
import { PAGE_WIDTH_CLASS } from "@/components/ui/Page";

// children go in createElement's third argument (react/no-children-prop).
type FieldProps = Parameters<typeof Field>[0];

// The page-frame primitives of docs/ui-guidelines.md (slice A of
// docs/plans/ui-consistency-plan.md).

describe("Field", () => {
  it("gives its control the id and points it at the hint and the error", () => {
    const html = renderToStaticMarkup(
      createElement(
        Field,
        { id: "name", label: "Name", hint: "What people call it.", error: "Taken." } as FieldProps,
        createElement("input", { name: "name" }),
      ),
    );
    expect(html).toContain('<label for="name"');
    expect(html).toMatch(/<input[^>]*id="name"/);
    expect(html).toMatch(/<input[^>]*aria-describedby="name-hint name-error"/);
    expect(html).toMatch(/<input[^>]*aria-invalid="true"/);
    expect(html).toContain('id="name-hint"');
    expect(html).toContain('id="name-error"');
  });

  it("leaves aria-describedby off a control with nothing to describe it", () => {
    const html = renderToStaticMarkup(createElement(Field, { id: "x", label: "X", optional: true } as FieldProps, createElement("input", {})));
    expect(html).not.toContain("aria-describedby");
    expect(html).not.toContain("aria-invalid");
    expect(html).toContain("(optional)");
  });
});

describe("FlashBanner", () => {
  it("announces an error as an alert and a notice as a status", () => {
    expect(renderToStaticMarkup(createElement(FlashBanner, { error: "Nope." }))).toContain('role="alert"');
    expect(renderToStaticMarkup(createElement(FlashBanner, { notice: "saved" }))).toContain('role="status"');
  });

  it("prefers the error, and shows nothing for an unknown notice key", () => {
    const both = renderToStaticMarkup(createElement(FlashBanner, { error: "Nope.", notice: "saved" }));
    expect(both).toContain("Nope.");
    expect(both).not.toContain("Saved.");
    expect(renderToStaticMarkup(createElement(FlashBanner, { notice: "<script>" }))).toBe("");
    expect(noticeText("saved")).toBe("Saved.");
    expect(noticeText(undefined)).toBeNull();
  });
});

describe("Page", () => {
  it("has exactly the three named widths", () => {
    expect(PAGE_WIDTH_CLASS).toEqual({ form: "max-w-[720px]", content: "max-w-[880px]", wide: "max-w-[1180px]" });
  });
});
