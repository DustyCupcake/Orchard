import { redirect } from "next/navigation";
import { listBranches } from "@/lib/settings";
import { listLinkableTasks } from "@/lib/budget";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import FlashBanner from "@/components/ui/FlashBanner";
import { BUTTON_PRIMARY, BUTTON_SECONDARY, INPUT } from "@/components/ui/kit";
import { Field, FormActions } from "@/components/ui/Form";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import Section from "@/components/ui/Section";
import SelectField from "@/components/ui/SelectField";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { deleteSectionAction, updateSectionAction } from "../../../section-actions";
import { loadSection } from "../section-context";

export const dynamic = "force-dynamic";

// A section's settings, on their own screen. The budget holder may change all
// of it (name, branch, the task that manages it, description, contingency) and
// remove the section; a section's manager, who is not the holder, may change
// only its description and contingency.

export default async function SectionSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ cycleScope: string; sectionId: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { cycleScope, sectionId } = await params;
  const { error } = await searchParams;
  const { viewing, budget, view, canManage, canHold, pageHref } = await loadSection(cycleScope, sectionId);
  if (!canManage) redirect(pageHref);
  const [branches, tasks] = canHold
    ? await Promise.all([listBranches(viewing), listLinkableTasks(viewing, budget.id)])
    : [[], []];

  return (
    <Page
      width="form"
      header={
        <PageHeader
          title={canHold ? "Section settings" : "Description and contingency"}
          description={view.section.name}
          back={{ href: pageHref, label: view.section.name }}
        />
      }
    >
      <FlashBanner error={error} />
      <form action={updateSectionAction} className="flex flex-col gap-4">
        <input type="hidden" name="cycleScope" value={cycleScope} />
        <input type="hidden" name="sectionId" value={sectionId} />
        {canHold && (
          <>
            <input type="hidden" name="holderForm" value="1" />
            <Field id="section-name" label="Name">
              <input type="text" name="name" required defaultValue={view.section.name} className={INPUT} />
            </Field>
            <Field id="section-branch" label="Branch" optional>
              <SelectField name="branchId" defaultValue={view.section.branchId ?? ""} className={INPUT}>
                <option value="">None</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </SelectField>
            </Field>
            <Field
              id="section-task"
              label="Managed through a task"
              hint="Whoever holds the task can change this section’s lines."
            >
              <SelectField name="taskId" defaultValue={view.section.taskId ?? ""} className={INPUT}>
                <option value="">Nobody but the budget holder</option>
                {tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </SelectField>
            </Field>
          </>
        )}
        <Field id="section-description" label="Description" optional>
          <input type="text" name="description" defaultValue={view.section.description ?? ""} placeholder="Kitchen and food" className={INPUT} />
        </Field>
        <Field id="section-contingency" label="Contingency, %" hint="Added on top of the lines that aren’t known yet.">
          <input
            type="text"
            inputMode="decimal"
            name="contingency"
            defaultValue={String(view.section.contingencyBp / 100)}
            className={`${INPUT} w-24`}
          />
        </Field>
        <FormActions cancelHref={pageHref}>
          <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Saving…">
            Save changes
          </SubmitButton>
        </FormActions>
      </form>

      {canHold && (
        <div className="mt-10 border-t border-[var(--border)] pt-8">
          <Section
            title="Remove this section"
            description="Its lines go with it. Not possible once money has been entered against any of them."
          >
            <ConfirmDialog
              trigger="Remove section"
              triggerClassName={`${BUTTON_SECONDARY} text-[var(--danger)]`}
              title={`Remove \u201C${view.section.name}\u201D?`}
              confirmLabel="Remove section"
              action={deleteSectionAction}
              fields={{ cycleScope, sectionId }}
            >
              The section and all its lines are removed from the budget. This can&rsquo;t be undone.
            </ConfirmDialog>
          </Section>
        </div>
      )}
    </Page>
  );
}
