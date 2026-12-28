"use client";

import { useEffect, useRef, useState } from "react";

// An email as a mail program shows it (docs/plans/community-voice-plan.md §3.2,
// step E2): the very HTML that is sent, in a frame of its own so neither the
// app's styles nor its dark mode touch it. The sandbox has no allow-scripts and
// no allow-popups, so nothing in it can run and its links go nowhere;
// allow-same-origin is only so the frame can be measured and filled from here.
//
// It is written into rather than given a new `srcDoc` on every keystroke, which
// would reload the frame, flash, and add an entry to the back button each time.
export function EmailPreview({ html, text }: { html: string; text: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(320);

  useEffect(() => {
    const doc = ref.current?.contentDocument;
    if (!doc) return;
    doc.open();
    // Links open in a new window, which the sandbox refuses: a click does nothing.
    doc.write(html.replace("<head>", '<head><base target="_blank">'));
    doc.close();
    const content = doc.body?.firstElementChild;
    if (!content) return;
    const measure = () => setHeight(Math.ceil(content.getBoundingClientRect().height));
    measure();
    // Catches the logo arriving and the column narrowing.
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => observer.disconnect();
  }, [html]);

  return (
    <>
      <iframe
        ref={ref}
        title="The email as it will arrive"
        sandbox="allow-same-origin"
        style={{ height }}
        className="block w-full rounded-[var(--radius-md)] border border-[var(--border)] bg-white"
      />
      <details className="mt-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
        <summary className="cursor-pointer underline underline-offset-2">As plain text, for mail programs that don&rsquo;t show formatting</summary>
        <p className="mt-2 whitespace-pre-wrap break-words text-[length:var(--text-body)] text-[var(--text)]">{text}</p>
      </details>
    </>
  );
}
