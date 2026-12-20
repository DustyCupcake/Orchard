import { notFound, redirect } from "next/navigation";
import { ContentEditor } from "@/components/content/ContentEditor";
import { SiteForm } from "@/components/public-site/SiteForm";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { defaultWording, WORDING_PAGES } from "@/lib/voice/pages";
import { savePageWordingAction } from "../actions";
import { loadWordingEditor, PAGES_HREF } from "../context";

export const dynamic = "force-dynamic";

// One joining page's pieces of wording (community-voice plan §3.12, step O2),
// each in the shared editor with its preview. Saving changes the draft;
// nothing reaches the page until it is published.
export default async function PageWordingScreen({ params }: { params: Promise<{ page: string }> }) {
  const { page: pageKey } = await params;
  const page = WORDING_PAGES.find((p) => p.key === pageKey);
  if (!page) notFound();
  const { community, view, draft, terms } = await loadWordingEditor();
  if (!view.mayDraft) redirect(PAGES_HREF);
  const standard = defaultWording();

  return (
    <Page width="form">
      <PageHeader
        title={page.label}
        description={`The community's own words on ${page.path}. Leave a piece empty to show nothing there${
          page.pieces.some((p) => p.key === "applyClosed" || p.key === "applyThanks" || p.key === "inquiryThanks")
            ? " (a closed or thanks message empty shows the standard wording)"
            : ""
        }.`}
        back={{ href: PAGES_HREF, label: "Voice" }}
      />
      <SiteForm action={savePageWordingAction.bind(null, page.key)} revision={view.revision} cancelHref={PAGES_HREF} submitLabel="Save to the draft">
        {page.pieces.map((p) => (
          <ContentEditor
            key={p.key}
            field="page.text"
            name={p.key}
            label={p.label}
            hint={`${p.hint}${standard[p.key] ? ` The standard wording: “${standard[p.key]}”` : " Empty as standard."}`}
            defaultValue={draft[p.key]}
            rows={4}
            faces={["web"]}
            sampleValues={{ community: community.name }}
            terms={terms}
          />
        ))}
      </SiteForm>
    </Page>
  );
}
