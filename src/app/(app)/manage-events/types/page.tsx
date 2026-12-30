import { redirect } from "next/navigation";
import { listCycles } from "@/lib/cycles";
import { loginUrl } from "@/lib/login-destination";
import { isAdmin, listCycleTypes } from "@/lib/settings";
import { listTaskPacks } from "@/lib/task-packs";
import { getViewingContext } from "@/lib/view-as";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import FlashBanner from "@/components/ui/FlashBanner";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { BUTTON_SECONDARY } from "@/components/ui/kit";
import {
  ReadOnlyNote,
  SettingsCard,
  SettingsPanel,
  TextField,
  SelectField as SettingsSelectField,
} from "../../settings/ui";
import { createCycleTypeAction, deleteCycleTypeAction, updateCycleTypeAction } from "../../settings/actions";

export const dynamic = "force-dynamic";

export default async function EventTypesPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  const { error, notice } = await searchParams;
  const [cycles, cycleTypes, taskPacks, authorized] = await Promise.all([
    listCycles(viewing),
    listCycleTypes(viewing),
    listTaskPacks(viewing),
    isAdmin(viewing),
  ]);

  return (
    <Page
      width="content"
      header={
        <PageHeader
          title="Event types"
          description="What kind of thing an event is: a season, a weekend, a rehearsal."
          back={{ href: "/manage-events", label: "Manage events" }}
        />
      }
    >
      <FlashBanner error={error} notice={notice} />
      <ReadOnlyNote authorized={authorized} />
      {/* Same read-only shape as /settings: everyone can read what an event
          type means, but only an Admin can change one. The actions still
          call requireAdmins — the fieldset just stops the buttons being
          offered to someone who would be refused. */}
      <fieldset disabled={!authorized} className="mt-4 flex min-w-0 flex-col gap-3 first:mt-0">
        {cycleTypes.length === 0 && (
          <SettingsPanel>
            <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
              None yet. Event types are optional — an event can simply be an event.
            </p>
          </SettingsPanel>
        )}
        {cycleTypes.map((t) => (
          <SettingsCard
            key={t.id}
            action={updateCycleTypeAction}
            submitLabel="Save type"
            title={t.name}
            stateLabel={`${t.name}, an event type. What a new one of this type is proposed from`}
            state={
              t.defaultPackId
                ? `A new one is proposed from the saved pack "${taskPacks.find((p) => p.id === t.defaultPackId)?.name ?? "a pack that no longer exists"}".`
                : t.defaultSourceCycleId
                  ? `A new one is proposed as a copy of "${cycles.find((c) => c.id === t.defaultSourceCycleId)?.name ?? "an event that no longer exists"}".`
                  : "A new one starts from nothing."
            }
            aside={
              <ConfirmDialog
                trigger="Delete"
                triggerClassName={BUTTON_SECONDARY}
                title={`Delete ${t.name}?`}
                confirmLabel="Delete type"
                action={deleteCycleTypeAction}
                fields={{ cycleTypeId: t.id }}
              >
                This can&rsquo;t be undone. A type that events still use can&rsquo;t be deleted.
              </ConfirmDialog>
            }
          >
            <input type="hidden" name="cycleTypeId" value={t.id} />
            <TextField label="Name" name="name" defaultValue={t.name} required />
            <SettingsSelectField
              label="Start from a copy of"
              name="defaultSourceCycleId"
              defaultValue={t.defaultSourceCycleId ?? ""}
              wide
              options={[
                { value: "", label: "— start from nothing —" },
                ...cycles.map((c) => ({ value: c.id, label: c.name })),
              ]}
              hint="Which existing event a new one of this type is proposed as a copy of. A starting point, not a template you can rely on — everything in it is editable."
            />
            <SettingsSelectField
              label="And from this saved pack"
              name="defaultPackId"
              defaultValue={t.defaultPackId ?? ""}
              wide
              options={[
                { value: "", label: "— no pack —" },
                ...taskPacks.map((p) => ({ value: p.id, label: p.name })),
              ]}
              hint="A Task Pack carries the tasks and structure across, which is usually a better starting point than a copy of one event."
            />
          </SettingsCard>
        ))}
        <SettingsCard
          action={createCycleTypeAction}
          submitLabel="Create type"
          title="Add an event type"
          affordance="Create"
        >
          <TextField label="Name" name="name" required />
          <SettingsSelectField
            label="Start from a copy of"
            name="defaultSourceCycleId"
            defaultValue=""
            wide
            options={[{ value: "", label: "— start from nothing —" }, ...cycles.map((c) => ({ value: c.id, label: c.name }))]}
          />
          <SettingsSelectField
            label="And from this saved pack"
            name="defaultPackId"
            defaultValue=""
            wide
            options={[{ value: "", label: "— no pack —" }, ...taskPacks.map((p) => ({ value: p.id, label: p.name }))]}
          />
        </SettingsCard>
      </fieldset>
    </Page>
  );
}
