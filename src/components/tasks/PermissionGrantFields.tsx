import ChipTypeahead, { type ChipOption } from "@/components/ui/ChipTypeahead";
import {
  describeGrantScope,
  isMisplacedCommunityGrant,
  PERMISSION_MODULE_HINTS,
  PERMISSION_MODULE_KEYS,
  PERMISSION_MODULE_LABELS,
  type PermissionModuleKey,
} from "@/lib/permissions";

// The "Permissions" field every task-side grant editor uses: chips with a
// typeahead (docs/plans/permissions-overhaul-plan.md §2.4). It offers only the
// modules the viewer may attach on this task (§2.2), each with its hint. A
// module the viewer may not attach or remove is not offered; if the task
// already grants it, it shows as a locked chip with the reason. It posts one
// `name` value per chip, so applyTaskGrantSelection (which keeps what the
// viewer cannot touch, whatever a forged form posts) works as it did with
// checkboxes. Every grant is additive: adding one here never moves another.
export default function PermissionGrantFields({
  name,
  grantedModuleKeys,
  cycle,
  noteByModule,
  disabledReasonByModule = {},
}: {
  name: string;
  /** What the task already grants, including modules the viewer cannot change. */
  grantedModuleKeys?: ReadonlySet<PermissionModuleKey>;
  /** Omit when the new task's placement isn't decided yet (proposals). */
  cycle?: { id: string | null; name: string | null };
  noteByModule?: Partial<Record<PermissionModuleKey, string>>;
  /** Modules the viewer cannot attach or remove here, with why. */
  disabledReasonByModule?: Partial<Record<PermissionModuleKey, string>>;
}) {
  const granted = PERMISSION_MODULE_KEYS.filter((k) => grantedModuleKeys?.has(k));
  const options: ChipOption[] = [];
  const lockedValues: string[] = [];
  const lockedReasonByValue: Record<string, string> = {};
  for (const moduleKey of PERMISSION_MODULE_KEYS) {
    const reason = disabledReasonByModule[moduleKey];
    if (reason !== undefined) {
      // Not the viewer's to attach. Listed only so a chip that is already on
      // the task can say why it is locked.
      if (grantedModuleKeys?.has(moduleKey)) {
        lockedValues.push(moduleKey);
        lockedReasonByValue[moduleKey] = reason;
        options.push({ value: moduleKey, label: PERMISSION_MODULE_LABELS[moduleKey], disabled: true, disabledReason: reason });
      }
      continue;
    }
    const parts = [PERMISSION_MODULE_HINTS[moduleKey]];
    if (cycle) {
      parts.push(`Reach: ${describeGrantScope(moduleKey, cycle.id, cycle.name)}.`);
      if (isMisplacedCommunityGrant(moduleKey, cycle.id)) {
        parts.push("This task sits in an event, which contradicts a community-wide role; it still counts community-wide.");
      }
    }
    const note = noteByModule?.[moduleKey];
    if (note) parts.push(note);
    options.push({ value: moduleKey, label: PERMISSION_MODULE_LABELS[moduleKey], hint: parts.join(" ") });
  }

  return (
    <ChipTypeahead
      label="Permissions"
      name={name}
      options={options}
      selected={granted}
      lockedValues={lockedValues}
      lockedReasonByValue={lockedReasonByValue}
      helper="A task grants what it sits in. Type to find a permission and press Enter to add it; adding one never takes it from another task. Backspace removes the last chip."
      placeholder="Add a permission…"
      emptyText="No permission left that you can attach here."
    />
  );
}
