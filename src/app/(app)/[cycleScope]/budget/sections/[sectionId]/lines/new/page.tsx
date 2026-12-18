import { redirect } from "next/navigation";
import FlashBanner from "@/components/ui/FlashBanner";
import { BUTTON_PRIMARY } from "@/components/ui/kit";
import { FormActions } from "@/components/ui/Form";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { createLineAction } from "../../../../section-actions";
import LineFields from "../../LineFields";
import { loadSection } from "../../section-context";

export const dynamic = "force-dynamic";

// Add a line to a section: its own screen rather than a card under the table
// (docs/ui-guidelines.md §4). Only who may change the section's lines gets the
// form; anyone else is sent back to the section they can read.

export default async function NewLinePage({
  params,
  searchParams,
}: {
  params: Promise<{ cycleScope: string; sectionId: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { cycleScope, sectionId } = await params;
  const { error } = await searchParams;
  const { view, people, canManage, pageHref } = await loadSection(cycleScope, sectionId);
  if (!canManage) redirect(pageHref);

  return (
    <Page
      width="form"
      header={<PageHeader title="Add a line" description={view.section.name} back={{ href: pageHref, label: view.section.name }} />}
    >
      <FlashBanner error={error} />
      <form action={createLineAction}>
        <input type="hidden" name="cycleScope" value={cycleScope} />
        <input type="hidden" name="sectionId" value={sectionId} />
        <LineFields people={people.counted} />
        <FormActions cancelHref={pageHref}>
          <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Adding…">
            Add line
          </SubmitButton>
        </FormActions>
      </form>
    </Page>
  );
}
