import type { ReactNode } from "react";

// The page frame every (app) route renders inside AppShell. It owns the two
// things every page used to type out for itself — the content width and the
// padding — so that a page picks one of three named widths instead of a
// number. Fourteen different max-widths (480 to 1180px) is what that freedom
// produced; see docs/ui-guidelines.md §3 for which screen type takes which.
//
// A <div>, not a <main>: AppShell already renders the one <main> (the
// skip-link target, and where its View-as guard looks for forms). Pages used
// to render a second <main> nested inside it, which HTML does not allow.

export type PageWidth = "form" | "content" | "wide";

export const PAGE_WIDTH_CLASS: Record<PageWidth, string> = {
  form: "max-w-[720px]",
  content: "max-w-[880px]",
  wide: "max-w-[1180px]",
};

export default function Page({
  width = "content",
  header,
  children,
}: {
  width?: PageWidth;
  /** Usually a <PageHeader>. Rendered first, inside the same column. */
  header?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={`mx-auto w-full ${PAGE_WIDTH_CLASS[width]} px-6 py-10 md:px-12 md:py-14`}>
      {header}
      {/* Its own box, so the body's first Section/Fieldset is `:first-child`
          and sits at the header's spacing instead of adding its own. */}
      <div>{children}</div>
    </div>
  );
}
