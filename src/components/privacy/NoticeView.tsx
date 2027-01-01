import { ContentView } from "@/components/content/ContentView";
import { getField } from "@/lib/content/fields";
import { parseContent } from "@/lib/content/parse";
import { NOTICE_SECTIONS, type PrivacyNotice } from "@/lib/privacy/document";

/** The whole notice as people read it: each section under its fixed heading. */
export function NoticeView({ notice, community, terms }: { notice: PrivacyNotice; community: string; terms: Record<string, string> }) {
  return (
    <div className="flex flex-col gap-8">
      {NOTICE_SECTIONS.map((s) => (
        <section key={s.key} aria-labelledby={`notice-${s.key}`}>
          <h2 id={`notice-${s.key}`} className="mb-3 text-[length:var(--text-title)] font-semibold text-[var(--text)]">
            {s.label}
          </h2>
          <ContentView blocks={parseContent(notice[s.key], getField("privacy.section")).blocks} values={{ community }} terms={terms} />
        </section>
      ))}
    </div>
  );
}
