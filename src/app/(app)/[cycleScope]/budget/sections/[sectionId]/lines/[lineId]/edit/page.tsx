import { notFound, redirect } from "next/navigation";
import FlashBanner from "@/components/ui/FlashBanner";
import { BUTTON_PRIMARY } from "@/components/ui/kit";
import { FormActions } from "@/components/ui/Form";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { updateLineAction } from "../../../../../section-actions";
import LineFields from "../../../LineFields";
import { loadSection } from "../../../section-context";

export const dynamic = "force-dynamic";

// Change one line of a section, on its own screen. Same access as the section
// page used to give its inline "Change" card: the section's manager or the
// budget holder, while the budget is open.

export default async function EditLinePage({
  params,
  searchParams,
}: {
  params: Promise<{ cycleScope: string; sectionId: string; lineId: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { cycleScope, sectionId, lineId } = await params;
  const { error } = await searchParams;
  const { view, people, canManage, pageHref } = await loadSection(cycleScope, sectionId);
  if (!canManage) redirect(pageHref);
  const line = view.lines.find((l) => l.line.id === lineId)?.line;
  if (!line) notFound();

  return (
    <Page
      width="form"
      header={
        <PageHeader
          title={`Change \u201C${line.label}\u201D`}
          description={view.section.name}
          back={{ href: pageHref, label: view.section.name }}
        />
      }
    >
      <FlashBanner error={error} />
      <form action={updateLineAction}>
        <input type="hidden" name="cycleScope" value={cycleScope} />
        <input type="hidden" name="sectionId" value={sectionId} />
        <input type="hidden" name="lineId" value={line.id} />
        <LineFields defaults={line} people={people.counted} />
        <FormActions cancelHref={pageHref}>
          <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Saving…">
            Save changes
          </SubmitButton>
        </FormActions>
      </form>
    </Page>
  );
}
