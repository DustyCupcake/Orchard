import Link from "next/link";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { branch } from "@/db/schema";
import ChipTypeahead from "@/components/ui/ChipTypeahead";
import SelectField from "@/components/ui/SelectField";
import { BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, INPUT, LABEL } from "@/components/ui/kit";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { LINKABLE_PERMISSION_MODULE_KEYS, listBranchPermissionLinks } from "@/lib/branch-permission-modules";
import { CONFIRMATION_SEAM_WIRED, listSetupPresets, SETUP_BROWSE_DAYS, SETUP_ENDORSEMENT_THRESHOLD } from "@/lib/founding-setup";
import { isModuleEnabled } from "@/lib/modules";
import { PERMISSION_MODULE_HINTS, PERMISSION_MODULE_LABELS } from "@/lib/permissions";
import SetupFrame from "../SetupFrame";
import { Field } from "../fields";
import { loadSetup, SAVED_MESSAGES } from "../context";
import { createSetupTasksAction, saveSetupBranchLinksAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function SetupWhoHoldsPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const { community, setup } = await loadSetup();
  const { error, saved } = await searchParams;
  const [presets, branches, links] = await Promise.all([
    listSetupPresets(community.id),
    db.select().from(branch).where(and(eq(branch.communityId, community.id), eq(branch.status, "confirmed"))).orderBy(asc(branch.name)),
    listBranchPermissionLinks(community.id),
  ]);
  const missing = presets.filter((p) => !p.present);
  const present = presets.filter((p) => p.present);

  // Modules the community has just switched on come first in the links
  // typeahead, as the suggestion; every linkable module is still offered.
  const suggested = LINKABLE_PERMISSION_MODULE_KEYS.filter((k) =>
    (
      [
        ["kitchen", "kitchen"],
        ["shifts", "shift_management"],
        ["recruitment", "recruitment"],
        ["spatial_planning", "spatial_planning"],
        ["event_scheduling", "event_scheduling_owner"],
      ] as const
    ).some(([mod, perm]) => perm === k && isModuleEnabled(community, mod)),
  );
  const orderedLinkable = [...suggested, ...LINKABLE_PERMISSION_MODULE_KEYS.filter((k) => !suggested.includes(k))];

  return (
    <SetupFrame
      setup={setup}
      current="who_holds"
      communityName={community.name}
      title="Who holds what"
      intro={
        <p>
          Nobody here holds a role. A person can do something because they hold a task that carries the permission. Below are the
          tasks that carry the basic ones. Untick any you do not want yet, and say how each is filled. You can change all of it on
          the task afterwards.
        </p>
      }
      saved={saved ? SAVED_MESSAGES[saved] ?? null : null}
      error={error ?? null}
    >
      {branches.length === 0 ? (
        <p className="text-[length:var(--text-body)] text-[var(--text)]">
          Add at least one branch on the <Link href="/setup/organisation" className="font-medium underline">organisation step</Link> first: every task sits in a branch.
        </p>
      ) : (
        <form action={createSetupTasksAction} className="flex flex-col gap-5">
          <Field
            id="setup-home-branch"
            label="Branch for the community-wide tasks"
            hint="Admins, community coordination and the module owners are for the whole community, but a task still sits in one branch. Nothing about their reach depends on which."
          >
            {(p) => (
              <SelectField {...p} name="homeBranchId" defaultValue={branches[0]?.id} className={INPUT}>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </SelectField>
            )}
          </Field>

          {missing.length === 0 ? (
            <p className="text-[length:var(--text-body)] text-[var(--text)]">Every suggested task already exists.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {missing.map((p) => (
                <li key={p.key}>
                  <fieldset className={`${CARD} flex flex-col gap-2`}>
                    <legend className="sr-only">{p.title}</legend>
                    <label className="flex items-center gap-2 text-[length:var(--text-body)] font-medium text-[var(--text)]">
                      <input type="checkbox" name="include" value={p.key} defaultChecked />
                      Create “{p.title}”{p.essential ? " (recommended)" : ""}
                    </label>
                    <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">{p.description}</p>
                    <div className="flex flex-col gap-1.5 pl-6">
                      <label className="flex items-center gap-2 text-[length:var(--text-body)] text-[var(--text)]">
                        <input type="checkbox" name="endorsed" value={p.key} defaultChecked={p.defaultEndorsed} />
                        Chosen by endorsement
                      </label>
                      <label className="flex items-center gap-2 text-[length:var(--text-body)] text-[var(--text)]">
                        {/* The confirmation seam: slice 7 wires it up
                            (src/lib/founding-setup.ts, CONFIRMATION_SEAM_WIRED). */}
                        <input type="checkbox" name="confirmation" value={p.key} disabled={!CONFIRMATION_SEAM_WIRED} />
                        Holders confirm each year that they are continuing
                        {!CONFIRMATION_SEAM_WIRED && <span className="text-[var(--text-muted)]">(not available yet)</span>}
                      </label>
                    </div>
                  </fieldset>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[length:var(--text-micro)] text-[var(--text-muted)]">
            Endorsement means a candidate needs {SETUP_ENDORSEMENT_THRESHOLD} endorsements from the community within {SETUP_BROWSE_DAYS} days
            to hold the task. Without it, people ask to join and whoever holds the task says yes. You claim your own first tasks on the
            step after this one.
          </p>
          {missing.length > 0 && (
            <div>
              <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Creating…">
                Create these tasks
              </SubmitButton>
            </div>
          )}
        </form>
      )}

      {present.length > 0 && (
        <section aria-labelledby="setup-present" className="flex flex-col gap-1">
          <h2 id="setup-present" className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">
            Already set up
          </h2>
          <ul className="list-disc pl-5 text-[length:var(--text-body)] text-[var(--text)]">
            {present.map((p) => (
              <li key={p.key}>{p.title}</li>
            ))}
          </ul>
        </section>
      )}

      {branches.length > 0 && (
        <section aria-labelledby="setup-links" className="flex flex-col gap-3">
          <h2 id="setup-links" className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">
            What each branch may hand out
          </h2>
          <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
            A branch&rsquo;s coordinators can always hand out branch coordination and task curation inside their branch. Add the other
            permissions you trust them to hand out on their own tasks: the modules you switched on are suggested first. Admin, Budget
            and the other sensitive ones are for admins only and cannot be linked.
          </p>
          {branches.map((b) => (
            <form key={b.id} action={saveSetupBranchLinksAction} className={`${CARD} flex flex-col gap-3`}>
              <input type="hidden" name="branchId" value={b.id} />
              <ChipTypeahead
                label={`Permissions ${b.name} may hand out`}
                name="moduleKeys"
                selected={links.filter((l) => l.branchId === b.id).map((l) => l.moduleKey)}
                options={orderedLinkable.map((k) => ({
                  value: k,
                  label: PERMISSION_MODULE_LABELS[k],
                  hint: PERMISSION_MODULE_HINTS[k],
                }))}
                placeholder="Add a permission…"
              />
              <div>
                <SubmitButton className={BUTTON_SECONDARY} pendingLabel="Saving…">
                  Save {b.name}
                </SubmitButton>
              </div>
            </form>
          ))}
        </section>
      )}

      <p className={LABEL}>
        <Link href="/setup/claim" className="font-medium text-[var(--accent-1)] underline">
          Next: claim your tasks
        </Link>
      </p>
    </SetupFrame>
  );
}
