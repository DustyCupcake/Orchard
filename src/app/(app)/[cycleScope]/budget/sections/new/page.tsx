import { notFound, redirect } from "next/navigation";
import { getViewingContext } from "@/lib/view-as";
import { loginUrl } from "@/lib/login-destination";
import { getCommunity, listBranches } from "@/lib/settings";
import { isModuleEnabled } from "@/lib/modules";
import { ensureEventBudget, isBudgetOwner, listLinkableTasks } from "@/lib/budget";
import { resolveSingleCycleScope } from "@/lib/cycles";
import { BUTTON_PRIMARY, INPUT } from "@/components/ui/kit";
import { Field, FormActions } from "@/components/ui/Form";
import FlashBanner from "@/components/ui/FlashBanner";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import SelectField from "@/components/ui/SelectField";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { budgetPath, COMMUNITY_BUDGET_SCOPE } from "../../paths";
import { createSectionAction } from "../../section-actions";

export const dynamic = "force-dynamic";

// "Add a section" used to be a disclosure under the sections table; it is its
// own screen now (docs/ui-guidelines.md §5: a form of more than a few fields
// gets a route). Only the budget holder, on a budget still open, has anything
// to do here, so anyone else gets a 404 rather than a form that would be
// refused. createSectionAction re-checks all of it.
export default async function NewSectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ cycleScope: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { cycleScope } = await params;
  const { error } = await searchParams;
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());

  const backHref = budgetPath(cycleScope);
  if (!isModuleEnabled(await getCommunity(viewing), "budget")) redirect(backHref);
  // The community's own budget has no sections.
  if (cycleScope === COMMUNITY_BUDGET_SCOPE) notFound();
  const resolution = await resolveSingleCycleScope(viewing, cycleScope);
  if (resolution.kind !== "resolved") notFound();

  const budget = await ensureEventBudget(viewing, resolution.cycle.id);
  if (!budget || budget.status !== "proposals_open") notFound();
  if (!(await isBudgetOwner(viewing, { cycleId: resolution.cycle.id }))) notFound();

  const [branches, tasks] = await Promise.all([listBranches(viewing), listLinkableTasks(viewing, budget.id)]);

  return (
    <Page width="form" header={<PageHeader title="Add a section" back={{ href: backHref, label: "Budget" }} />}>
      <FlashBanner error={error} />
      <form action={createSectionAction} className="flex flex-col gap-4">
        <input type="hidden" name="budgetCycleId" value={budget.id} />
        <input type="hidden" name="cycleScope" value={cycleScope} />
        <Field id="section-name" label="Name">
          <input type="text" name="name" required placeholder="Barrio support, Marketing, Last year's loans…" className={INPUT} />
        </Field>
        <Field id="section-branch" label="Branch" optional>
          <SelectField name="branchId" defaultValue="" className={INPUT}>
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
          optional
          hint="Whoever holds the task can change this section’s lines."
        >
          <SelectField name="taskId" defaultValue="" className={INPUT}>
            <option value="">Nobody but you</option>
            {tasks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </SelectField>
        </Field>
        <Field
          id="section-contingency"
          label="Contingency, %"
          optional
          hint="Added on top of the lines that aren’t known yet."
        >
          <input type="text" inputMode="decimal" name="contingency" placeholder="0" className={`${INPUT} w-24`} />
        </Field>
        <FormActions cancelHref={backHref}>
          <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Adding…">Add section</SubmitButton>
        </FormActions>
      </form>
    </Page>
  );
}
