import type { tier as tierTable } from "@/db/schema";
import { PERMISSION_MODULE_KEYS, PERMISSION_MODULE_LABELS } from "@/lib/permissions";
import { CheckField } from "@/components/ui/kit";
import { SelectField } from "./ui";

/** The ways an audience can be named, side by side: a permission, a Tier, one task, or the accompanier.
 *  Used when a restricted question is created and when a group is added to one. `readAudienceFields` in
 *  ./actions reads whichever was filled, and the write path refuses anything but exactly one. */
export default function AudiencePickers({
  tiers,
  communityTasks,
}: {
  tiers: (typeof tierTable.$inferSelect)[];
  communityTasks: { id: string; title: string }[];
}) {
  return (
    <div className="flex flex-col gap-3">
      <SelectField
        label="Anyone holding a permission"
        name="unlockedByGrantModuleKey"
        options={[
          { value: "", label: "— none —" },
          ...PERMISSION_MODULE_KEYS.map((k) => ({ value: k, label: PERMISSION_MODULE_LABELS[k] })),
        ]}
      />
      <SelectField
        label="Or anyone in a tier"
        name="unlockedByTierId"
        options={[{ value: "", label: "— none —" }, ...tiers.map((t) => ({ value: t.id, label: t.name }))]}
      />
      <SelectField
        label="Or whoever holds one task"
        name="unlockedByTaskId"
        options={[{ value: "", label: "— none —" }, ...communityTasks.map((t) => ({ value: t.id, label: t.title }))]}
      />
      <CheckField label="Or the accompanier of the member who answered" name="unlockedByAccompaniment" />
    </div>
  );
}
