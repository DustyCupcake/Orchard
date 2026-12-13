import type { ReactNode } from "react";
import { CheckField } from "@/components/ui/kit";
import {
  describeGrantScope,
  isMisplacedCommunityGrant,
  PERMISSION_MODULE_LABELS,
  PERMISSION_MODULE_SECTIONS,
  type PermissionModuleKey,
} from "@/lib/permissions";

// The checkbox list every task-side grant editor uses. The settings panel
// lists all modules grouped by reach, and so does this: the same grouped list,
// so the rules read identically on both surfaces. A module the viewer may not
// attach or remove on this task (docs/plans/permissions-overhaul-plan.md §2.2)
// is shown disabled with the reason as its hint; the server leaves it exactly
// as it is whatever a forged form posts.
export default function PermissionGrantFields({
  name,
  grantedModuleKeys,
  elsewhereHolderByModule = {},
  cycle,
  noteByModule,
  disabledReasonByModule = {},
}: {
  name: string;
  /** What the task already grants, including modules the viewer cannot change. */
  grantedModuleKeys?: ReadonlySet<PermissionModuleKey>;
  elsewhereHolderByModule?: Partial<Record<PermissionModuleKey, string>>;
  /** Omit when the new task's placement isn't decided yet (proposals). */
  cycle?: { id: string | null; name: string | null };
  noteByModule?: Partial<Record<PermissionModuleKey, ReactNode>>;
  /** Modules the viewer cannot attach or remove here, with why. */
  disabledReasonByModule?: Partial<Record<PermissionModuleKey, string>>;
}) {
  return (
    <div className="flex flex-col gap-3">
      {PERMISSION_MODULE_SECTIONS.map((section) => (
        <fieldset key={section.key}>
          <legend className="text-[length:var(--text-meta)] font-medium text-[var(--text-muted)]">
            {section.title}
          </legend>
          <div className="mt-1 flex flex-col gap-2">
            {section.moduleKeys.map((moduleKey) => {
              const disabledReason = disabledReasonByModule[moduleKey];
              const granted = grantedModuleKeys?.has(moduleKey) ?? false;
              const heldElsewhere = elsewhereHolderByModule[moduleKey];
              return (
                <div key={moduleKey}>
                  <CheckField
                    label={PERMISSION_MODULE_LABELS[moduleKey]}
                    name={name}
                    value={moduleKey}
                    defaultChecked={granted}
                    disabled={disabledReason !== undefined}
                  />
                  {disabledReason !== undefined ? (
                    <p className="ml-6 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                      {disabledReason}
                      {granted ? " It is already set on this task." : ""}
                    </p>
                  ) : (
                    <>
                      {cycle && (
                        <p className="ml-6 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                          {describeGrantScope(moduleKey, cycle.id, cycle.name)}
                          {isMisplacedCommunityGrant(moduleKey, cycle.id) && (
                            <>
                              {" "}
                              &mdash; but this task sits in an event, which contradicts a community-wide
                              role. The grant still counts community-wide.
                            </>
                          )}
                        </p>
                      )}
                      {noteByModule?.[moduleKey] && (
                        <p className="ml-6 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                          {noteByModule[moduleKey]}
                        </p>
                      )}
                      {heldElsewhere && (
                        <p className="ml-6 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                          Currently held by &ldquo;{heldElsewhere}&rdquo; — checking this moves it here.
                        </p>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </fieldset>
      ))}
    </div>
  );
}
