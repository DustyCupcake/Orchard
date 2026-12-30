import { notFound, redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { getViewingContext } from "@/lib/view-as";
import { listBranches, listCycleTypes } from "@/lib/settings";
import {
  getTaskPack,
  previewPackImportBranches,
} from "@/lib/task-packs";
import { NotFoundError } from "@/lib/errors";
import PackDatePreview from "./PackDatePreview";
import ReassignmentBulkSelect from "./ReassignmentBulkSelect";
import { decodeImportState } from "./state";
import { finalizePackImportAction, reviewPackImportAction } from "./actions";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import SelectField from "@/components/ui/SelectField";
import FlashBanner from "@/components/ui/FlashBanner";
import { Field, Fieldset, FormActions } from "@/components/ui/Form";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { BUTTON_PRIMARY, INPUT } from "@/components/ui/kit";

export const dynamic = "force-dynamic";

const BACK = { href: "/task-packs", label: "Task Packs" };

export default async function ImportTaskPackPage({
  params,
  searchParams,
}: {
  params: Promise<{ packId: string }>;
  searchParams: Promise<{
    error?: string;
    stage?: string;
    state?: string;
    cycleTypeId?: string;
    cycleName?: string;
    previewStart?: string;
    previewEnd?: string;
  }>;
}) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) {
    redirect(await loginUrl());
  }

  const { packId } = await params;
  const {
    error,
    stage,
    state: stateRaw,
    cycleTypeId: qCycleTypeId,
    cycleName: qCycleName,
    previewStart,
    previewEnd,
  } = await searchParams;

  let loaded: Awaited<ReturnType<typeof getTaskPack>>;
  try {
    loaded = await getTaskPack(viewing, packId);
  } catch (err) {
    if (err instanceof NotFoundError) notFound();
    throw err;
  }
  const { pack, items } = loaded;

  const decodedState = stateRaw ? decodeImportState(stateRaw) : null;

  if (stage === "reassign" && decodedState) {
    const declinedItems = items.filter((i) => decodedState.declinedHints.includes(i.branchNameHint));
    const branches = await listBranches(viewing);
    const declinedItemIds = declinedItems.map((i) => i.id);

    return (
      <Page width="form" header={<PageHeader title={<>Reassign declined branches from {pack.name}</>} back={BACK} />}>
        <FlashBanner error={error} />
        <p className="mb-6 text-[length:var(--text-body)] text-[var(--text-muted)]">
          You declined a branch for {decodedState.declinedHints.map((h) => `"${h}"`).join(", ")}, so each of those tasks
          needs an existing one. Nothing has been created yet.
        </p>

        <form action={finalizePackImportAction}>
          <input type="hidden" name="packId" value={packId} />
          <input type="hidden" name="state" value={stateRaw} />
          <input type="hidden" name="declinedItemIds" value={JSON.stringify(declinedItemIds)} />

          <ReassignmentBulkSelect
            items={declinedItems.map((item) => ({
              id: item.id,
              title: item.title,
              branchNameHint: item.branchNameHint,
            }))}
            branches={branches.map((branch) => ({ id: branch.id, name: branch.name }))}
          />

          <Fieldset legend="Each task">
            {declinedItems.map((item) => (
              <Field key={item.id} id={`item-branch-${item.id}`} label={item.title} hint={<>Was &ldquo;{item.branchNameHint}&rdquo;</>}>
                <select name={`itemBranch__${item.id}`} defaultValue="" className={INPUT}>
                  <option value="" disabled>
                    Pick a branch
                  </option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </Field>
            ))}
          </Fieldset>

          <FormActions cancelHref="/task-packs">
            <SubmitButton className={BUTTON_PRIMARY}>Create event</SubmitButton>
          </FormActions>
        </form>
      </Page>
    );
  }

  const [branchSuggestions, cycleTypes, existingBranches] = await Promise.all([
    previewPackImportBranches(viewing, packId),
    listCycleTypes(viewing),
    listBranches(viewing),
  ]);
  const distinctHints = branchSuggestions.map((s) => s.hint);

  return (
    <Page
      width="wide"
      header={<PageHeader title={<>New event from &ldquo;{pack.name}&rdquo;</>} description={pack.description} back={BACK} />}
    >
      <FlashBanner error={error} />
      <div className="grid gap-8 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)] lg:gap-12">
        <form action={reviewPackImportAction}>
          <Fieldset legend="Basics">
            <Field id="cycleName" label="Name">
              <input type="text" name="cycleName" required defaultValue={qCycleName ?? pack.name} className={INPUT} />
            </Field>
            {cycleTypes.length > 0 && (
              <Field id="cycleTypeId" label="Event type" optional>
                <SelectField name="cycleTypeId" defaultValue={qCycleTypeId ?? ""} className={INPUT}>
                  <option value="">No event type</option>
                  {cycleTypes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </SelectField>
              </Field>
            )}
          </Fieldset>

          {branchSuggestions.length > 0 && (
            <Fieldset legend="Branches" description="Where the pack's tasks go in your community.">
              {branchSuggestions.map(({ hint, suggestedBranchId, matchKind }, i) => (
                <Field
                  key={hint}
                  id={`resolution-${i}`}
                  label={hint}
                  hint={
                    matchKind === "similar" ? (
                      <span className="text-[var(--warning)]">A similar name, not the same one. Check it.</span>
                    ) : undefined
                  }
                >
                  <SelectField
                    name={`resolution__${hint}`}
                    defaultValue={suggestedBranchId ?? "__create_new__"}
                    className={INPUT}
                  >
                    <option value="__create_new__">Create a new branch &ldquo;{hint}&rdquo;</option>
                    <option value="__decline__">Decline, and pick a branch for each task next</option>
                    {existingBranches.map((b) => (
                      <option key={b.id} value={b.id}>
                        Use existing: {b.name}
                        {matchKind === "similar" && b.id === suggestedBranchId ? " (similar match)" : ""}
                      </option>
                    ))}
                  </SelectField>
                </Field>
              ))}
            </Fieldset>
          )}

          <FormActions cancelHref="/task-packs">
            <SubmitButton className={BUTTON_PRIMARY}>Continue</SubmitButton>
          </FormActions>
          <input type="hidden" name="packId" value={packId} />
          <input type="hidden" name="hints" value={JSON.stringify(distinctHints)} />
        </form>

        <PackDatePreview packId={packId} initialStart={previewStart ?? ""} initialEnd={previewEnd ?? ""} />
      </div>
    </Page>
  );
}
