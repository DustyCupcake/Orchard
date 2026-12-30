import { eq } from "drizzle-orm";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { db } from "@/db";
import { branch, member } from "@/db/schema";
import { getViewerClock } from "@/lib/view-clock";
import { getViewingContext } from "@/lib/view-as";
import {
  describeRequirement,
  getTask,
  getTaskConfirmationState,
  listRequirements,
  listTaskDependencies,
  listTaskMilestones,
  listTasks,
  tierNameLookup,
} from "@/lib/tasks";
import { isCuratorFor } from "@/lib/curation";
import { getCommunity, isAdmin, listBranches } from "@/lib/settings";
import { resolveGrantAttach } from "@/lib/grant-attach";
import {
  listModuleKeysGrantedByTask,
  PERMISSION_MODULE_KEYS,
  taskCarriesSensitiveGrant,
  PERMISSION_MODULE_LABELS,
  type PermissionModuleKey,
} from "@/lib/permissions";
import { getCycle, listCycles } from "@/lib/cycles";
import PageHeader from "@/components/ui/PageHeader";
import EffortFields from "@/components/EffortFields";
import { CheckField, BUTTON_PRIMARY, BUTTON_SECONDARY, BUTTON_GHOST, INPUT, Tag } from "@/components/ui/kit";
import {
  addDependencyAction,
  addRequirementAction,
  deleteMilestoneAction,
  deleteRequirementAction,
  removeDependencyAction,
  updateRequirementAction,
  updateTaskAction,
  updateTaskConfirmationAction,
} from "../actions";
import CloseDialogWhenDone from "@/components/ui/CloseDialogWhenDone";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import FlashBanner from "@/components/ui/FlashBanner";
import { Field } from "@/components/ui/Form";
import Modal from "@/components/ui/Modal";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { NewRequirementFields, RequirementValueField } from "./RequirementFields";
import Page from "@/components/ui/Page";
import SelectField from "@/components/ui/SelectField";
import { NotFoundError } from "@/lib/errors";

export const dynamic = "force-dynamic";

function SectionHeading({ children }: { children: React.ReactNode }) {
  return <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">{children}</h2>;
}

// The task's one edit screen (docs/plans/task-interface-plan.md D1):
// every piece of task *config* — the core details form, requirements,
// dependencies, milestone add/edit/remove, and the permission
// grants the viewer may attach — lives here, reached via the read page's ⋯ menu
// ("Edit task…"). The read page keeps state actions (milestone
// mark-done, confirm/reject-pending) and content (wiki, comments,
// resources). Open to any member for everything but the permissions
// section, the same posture the forms had when they were disclosures
// on the task page — the actions re-check server-side regardless.
export default async function TaskEditPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) {
    redirect(await loginUrl());
  }

  const clock = await getViewerClock();

  const { id } = await params;
  const { error, notice } = await searchParams;

  let taskRow: Awaited<ReturnType<typeof getTask>>;
  try {
    taskRow = await getTask(viewing, id);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const [
    branchRow,
    branches,
    requirements,
    tierNames,
    dependencies,
    allCommunityTasks,
    communityRow,
    taskCycle,
    milestones,
    communityMembers,
  ] = await Promise.all([
    db.select().from(branch).where(eq(branch.id, taskRow.branchId)).then((r) => r[0]),
    listBranches(viewing),
    listRequirements(viewing, id),
    tierNameLookup(viewing.communityId),
    listTaskDependencies(viewing, id),
    listTasks(viewing),
    getCommunity(viewing),
    taskRow.cycleId ? getCycle(viewing, taskRow.cycleId) : Promise.resolve(null),
    listTaskMilestones(viewing, id),
    db.select().from(member).where(eq(member.communityId, viewing.communityId)),
  ]);
  const cyclePhases = taskCycle?.phases ?? [];
  const allCycles = communityRow.cyclesEnabled ? await listCycles(viewing) : [];

  const memberNameById = new Map(communityMembers.map((m) => [m.id, m.name]));
  const tierOptions = [...tierNames.entries()].map(([tId, name]) => ({ id: tId, name }));
  const communityTasks = allCommunityTasks
    .filter((t) => t.id !== taskRow.id)
    .map((t) => ({ id: t.id, title: t.title }));
  const dependencyOptions = communityTasks.filter(
    (t) => !dependencies.some((d) => d.dependsOnTaskId === t.id),
  );

  // Who may attach or remove which module is per module and per task
  // (resolveGrantAttach, plan §2.2): the section shows to anyone who can
  // change at least one module here. Changing them is its own screen.
  const grantDecisions = await resolveGrantAttach(viewing, {
    communityId: taskRow.communityId,
    branchId: taskRow.branchId,
    cycleId: taskRow.cycleId,
  });
  const canGrantPermissions = [...grantDecisions.values()].some((d) => d.allowed);
  // Structure (placement, criticality, requirements, dependencies) is a
  // curation act (docs/plans/permissions-overhaul-plan.md §2.1); the server
  // refuses it for anyone else, so this only decides what the page offers.
  // Title, description, effort, capacity and tags stay with the task's holders
  // and its curators (updateTask refuses anyone else).
  const canCurate = await isCuratorFor(viewing, { branchId: taskRow.branchId, cycleId: taskRow.cycleId });
  // The two confirmation settings are structural too: curation, and an admin for
  // a task that carries a sensitive grant (setTaskConfirmation re-checks).
  const confirmationState = await getTaskConfirmationState(taskRow.communityId, taskRow.id);
  const carriesSensitive = await taskCarriesSensitiveGrant(taskRow.communityId, taskRow.id);
  const canSetConfirmation = canCurate && (!carriesSensitive || (await isAdmin(viewing)));
  const placementLabels = {
    branch: branchRow?.name ?? "—",
    event: taskCycle?.name ?? "No event (unscoped)",
    phase: cyclePhases.find((p) => p.id === taskRow.phaseId)?.name ?? "No phase",
  };
  const grantedByThisTask = canGrantPermissions
    ? await listModuleKeysGrantedByTask(taskRow.communityId, taskRow.id)
    : new Set<PermissionModuleKey>();

  const taskPath = `/tasks/${taskRow.id}`;
  const editPath = `${taskPath}/edit`;

  // Editing or removing a milestone is a current holder's act (the same
  // rule updateTaskMilestone / deleteTaskMilestone enforce), unlike adding
  // one, which anyone may propose. The old task page only showed these
  // controls to holders; so does this screen, rather than offering a form
  // that can only answer "Only a current holder of this task can…".
  const viewerHolds = taskRow.assignments.some((a) => a.memberId === viewing.id && !a.isShadow);

  return (
    <Page width="form">
      <PageHeader
        back={{ href: taskPath, label: taskRow.title }}
        title="Edit task"
        description={
          <>
            Config for{" "}
            <Link href={taskPath} className="font-medium text-[var(--accent-1)] hover:underline">
              {taskRow.title}
            </Link>
            {branchRow ? ` (${branchRow.name})` : ""}. Saving the details returns to the task page; the
            sections below stay here so several changes can be made in a row.
          </>
        }
      />
      <div className="mt-4 empty:hidden">
        <FlashBanner error={error} notice={notice} />
      </div>

      {/* Details — the core fields. updateTaskAction redirects back to
          the read page on success. */}
      <form action={updateTaskAction} className="mt-6 flex flex-col gap-3">
        <input type="hidden" name="taskId" value={taskRow.id} />
        <input type="hidden" name="returnTo" value={editPath} />
        {!canCurate && <input type="hidden" name="structureLocked" value="1" />}
        <label className="flex flex-col gap-1">
          <span className="text-[length:var(--text-meta)] font-medium text-[var(--text-muted)]">Title</span>
          <input type="text" name="title" defaultValue={taskRow.title} className={INPUT} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[length:var(--text-meta)] font-medium text-[var(--text-muted)]">Description</span>
          <textarea name="description" rows={3} defaultValue={taskRow.description ?? ""} className={INPUT} />
        </label>

        {!canCurate && (
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-end gap-x-6 gap-y-1 text-[length:var(--text-body)] text-[var(--text)]">
              <span>
                <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Branch </span>
                {placementLabels.branch}
              </span>
              {communityRow.cyclesEnabled && (
                <span>
                  <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Event </span>
                  {placementLabels.event}
                </span>
              )}
              <span>
                <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Phase </span>
                {placementLabels.phase}
              </span>
              <span>
                <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Critical </span>
                {taskRow.critical ? "Yes" : "No"}
              </span>
            </div>
            <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
              Where a task sits, whether it is critical, its requirements and its dependencies are changed by
              whoever curates this part of the community.
            </p>
          </div>
        )}
        {canCurate && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-[length:var(--text-meta)] font-medium text-[var(--text-muted)]">Branch</span>
            <SelectField name="branchId" defaultValue={taskRow.branchId} className={INPUT}>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </SelectField>
          </label>
          {communityRow.cyclesEnabled && (
            <label className="flex flex-col gap-1">
              <span className="text-[length:var(--text-meta)] font-medium text-[var(--text-muted)]">Event</span>
              <SelectField name="cycleId" defaultValue={taskRow.cycleId ?? ""} className={INPUT}>
                <option value="">No event (unscoped)</option>
                {allCycles.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </SelectField>
            </label>
          )}
          <label className="flex flex-col gap-1">
            <span className="text-[length:var(--text-meta)] font-medium text-[var(--text-muted)]">Phase</span>
            <SelectField name="phaseId" defaultValue={taskRow.phaseId ?? ""} className={INPUT}>
              <option value="">No phase</option>
              {cyclePhases.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </SelectField>
          </label>
        </div>
        )}

        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <span className="text-[length:var(--text-meta)] font-medium text-[var(--text-muted)]">Effort</span>
            <div className="flex flex-wrap items-center gap-2">
              <EffortFields
                defaultEffort={taskRow.effort}
                defaultDuration={(taskRow.effortMagnitude as { duration?: string } | null | undefined)?.duration}
                defaultHoursPerWeek={
                  (taskRow.effortMagnitude as { hours_per_week?: number } | null | undefined)?.hours_per_week
                }
              />
            </div>
          </div>
          <label className="flex flex-col gap-1">
            <span className="text-[length:var(--text-meta)] font-medium text-[var(--text-muted)]">Capacity (blank = uncapped)</span>
            <input type="number" name="capacity" min={1} defaultValue={taskRow.capacity ?? ""} className={`${INPUT} w-24`} />
          </label>
          {canCurate && (
            <CheckField name="critical" defaultChecked={taskRow.critical} label="Critical" />
          )}
        </div>

        <label className="flex flex-col gap-1">
          <span className="text-[length:var(--text-meta)] font-medium text-[var(--text-muted)]">Tags (comma-separated)</span>
          <input type="text" name="tags" defaultValue={(taskRow.tags ?? []).join(", ")} className={INPUT} />
        </label>

        <button type="submit" className={`${BUTTON_PRIMARY} w-fit`}>
          Save changes
        </button>
      </form>

      <section className="mt-8">
        <SectionHeading>Confirmation</SectionHeading>
        <p className="mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
          Some tasks carry more weight if their holders say, every so often, that they are still doing them. When this is
          on, each holder confirms with one click ({confirmationState?.effectiveMonths ?? communityRow.defaultConfirmationPeriodMonths}{" "}
          month{(confirmationState?.effectiveMonths ?? communityRow.defaultConfirmationPeriodMonths) === 1 ? "" : "s"} at
          a time here). They are reminded a month before and on the day. If they miss it they keep the task but lose
          what it grants, and it opens up for others.
        </p>
        {canSetConfirmation ? (
          <form action={updateTaskConfirmationAction} className="mt-3 flex flex-wrap items-end gap-4">
            <input type="hidden" name="taskId" value={taskRow.id} />
            <input type="hidden" name="returnTo" value={editPath} />
            <CheckField name="confirmationRequired" defaultChecked={taskRow.confirmationRequired} label="Holders confirm they are continuing" />
            <label className="flex flex-col gap-1">
              <span className="text-[length:var(--text-meta)] font-medium text-[var(--text-muted)]">
                Every how many months (blank = the community&rsquo;s {communityRow.defaultConfirmationPeriodMonths})
              </span>
              <input
                type="number"
                name="confirmationPeriodMonths"
                min={1}
                max={120}
                defaultValue={taskRow.confirmationPeriodMonths ?? ""}
                className={`${INPUT} w-24`}
              />
            </label>
            <button type="submit" className={BUTTON_SECONDARY}>
              Save confirmation
            </button>
          </form>
        ) : (
          <p className="mt-2 text-[length:var(--text-body)] text-[var(--text)]">
            {taskRow.confirmationRequired ? "Holders confirm they are continuing." : "Holders are not asked to confirm."}
            <span className="text-[var(--text-muted)]">
              {" "}
              {canCurate
                ? "This task carries a permission only an admin can hand out, so only an admin changes this."
                : "Whoever curates this part of the community changes this."}
            </span>
          </p>
        )}
      </section>

      <section className="mt-8">
        <SectionHeading>Requirements</SectionHeading>
        {requirements.length === 0 && <p className="mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">None yet.</p>}
        <ul className="mt-2 flex flex-col gap-2">
          {requirements.map((r) => {
            const value = r.value as { tierId?: string; language?: string; taskId?: string; flag?: string };
            return (
              <li key={r.id} className="flex flex-wrap items-center gap-3 text-[length:var(--text-body)] text-[var(--text)]">
                <span>{describeRequirement(r, tierNames)}</span>
                {canCurate && (
                <Modal trigger="Edit" triggerClassName={BUTTON_GHOST} title="Edit requirement">
                  <form action={updateRequirementAction} className="flex flex-col gap-4">
                    <CloseDialogWhenDone />
                    <input type="hidden" name="taskId" value={taskRow.id} />
                    <input type="hidden" name="returnTo" value={editPath} />
                    <input type="hidden" name="requirementId" value={r.id} />
                    <input type="hidden" name="requirementType" value={r.type} />
                    <RequirementValueField idPrefix={r.id} type={r.type} value={value} tiers={tierOptions} tasks={communityTasks} />
                    <SubmitButton className={`${BUTTON_PRIMARY} w-fit`}>Save changes</SubmitButton>
                  </form>
                </Modal>
                )}
                {canCurate && (
                <form action={deleteRequirementAction}>
                  <input type="hidden" name="taskId" value={taskRow.id} />
                  <input type="hidden" name="returnTo" value={editPath} />
                  <input type="hidden" name="requirementId" value={r.id} />
                  <button type="submit" className={BUTTON_GHOST}>
                    Remove
                  </button>
                </form>
                )}
              </li>
            );
          })}
        </ul>

        {canCurate && (
        <div className="mt-3">
          <Modal trigger="Add a requirement" triggerClassName={BUTTON_SECONDARY} title="Add a requirement">
            <form action={addRequirementAction} className="flex flex-col gap-4">
              <CloseDialogWhenDone />
              <input type="hidden" name="taskId" value={taskRow.id} />
              <input type="hidden" name="returnTo" value={editPath} />
              <NewRequirementFields tiers={tierOptions} tasks={communityTasks} />
              <SubmitButton className={`${BUTTON_PRIMARY} w-fit`}>Add requirement</SubmitButton>
            </form>
          </Modal>
        </div>
        )}
      </section>

      <section className="mt-8">
        <SectionHeading>Dependencies</SectionHeading>
        {dependencies.length === 0 && <p className="mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">None.</p>}
        <ul className="mt-2 flex flex-col gap-1.5">
          {dependencies.map((d) => (
            <li key={d.dependsOnTaskId} className="flex flex-wrap items-center gap-2 text-[length:var(--text-body)] text-[var(--text)]">
              <Link href={`/tasks/${d.dependsOnTaskId}`} className="font-medium text-[var(--accent-1)] hover:underline">
                {d.title}
              </Link>
              <span className="text-[var(--text-muted)]">({d.status})</span>
              {canCurate && (
              <form action={removeDependencyAction}>
                <input type="hidden" name="taskId" value={taskRow.id} />
                <input type="hidden" name="returnTo" value={editPath} />
                <input type="hidden" name="dependsOnTaskId" value={d.dependsOnTaskId} />
                <button type="submit" className={BUTTON_GHOST}>
                  Remove
                </button>
              </form>
              )}
            </li>
          ))}
        </ul>

        {canCurate && dependencyOptions.length > 0 && (
          <div className="mt-3">
            <Modal trigger="Add dependencies" triggerClassName={BUTTON_SECONDARY} title="Add dependencies">
              <form action={addDependencyAction} className="flex flex-col gap-4">
                <CloseDialogWhenDone />
                <input type="hidden" name="taskId" value={taskRow.id} />
                <input type="hidden" name="returnTo" value={editPath} />
                <Field id="dependencies" label="Tasks that have to be done first" hint="Hold Ctrl or Cmd to pick more than one.">
                  <select name="dependsOnTaskIds" multiple required className={`${INPUT} h-48`}>
                    {dependencyOptions.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                  </select>
                </Field>
                <SubmitButton className={`${BUTTON_PRIMARY} w-fit`}>Add</SubmitButton>
              </form>
            </Modal>
          </div>
        )}
      </section>

      <section id="milestones" className="mt-8 scroll-mt-24">
        <SectionHeading>Milestones</SectionHeading>
        <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
          Anyone&rsquo;s addition lands pending until a current holder confirms it on the task page (an
          unclaimed task confirms immediately either way).
          {!viewerHolds && " Only a current holder can edit or remove an existing milestone."}
        </p>
        {milestones.length === 0 && <p className="mt-3 text-[length:var(--text-body)] text-[var(--text-muted)]">None yet.</p>}
        <div className="mt-3">
          {milestones.map((m) => (
            <div key={m.id} className="mb-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-3.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[length:var(--text-body)] font-medium text-[var(--text)]">{m.label}</span>
                {m.isDeadline && <Tag tone="accent">deadline</Tag>}
                {m.checkIn && <Tag tone="neutral">check-in</Tag>}
                {m.completedAt && <Tag tone="success">done {clock.date(m.completedAt)}</Tag>}
                {m.status === "pending" && (
                  <Tag tone="warning">pending — proposed by {memberNameById.get(m.proposedBy) ?? "—"}</Tag>
                )}
              </div>

              {viewerHolds && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <Link href={`${editPath}/milestones/${m.id}`} className={BUTTON_SECONDARY}>
                    Edit
                  </Link>
                  <ConfirmDialog
                    trigger="Remove"
                    triggerClassName={BUTTON_SECONDARY}
                    title={`Remove ${m.label}?`}
                    confirmLabel="Remove milestone"
                    action={deleteMilestoneAction}
                    fields={{ taskId: taskRow.id, returnTo: editPath, milestoneId: m.id }}
                  >
                    It goes from the task and from the calendar. This can&rsquo;t be undone.
                  </ConfirmDialog>
                </div>
              )}
            </div>
          ))}
        </div>

        <Link href={`${editPath}/milestones/new`} className={`${BUTTON_SECONDARY} mt-3 inline-block`}>
          Add a milestone
        </Link>
      </section>

      {canGrantPermissions && (
        <section id="permissions" className="mt-8 scroll-mt-24">
          <SectionHeading>Permissions granted by this task</SectionHeading>
          <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
            A grant&rsquo;s scope comes from this task&rsquo;s own placement. You can add and remove the
            permissions your role covers; any other the task already grants shows as a locked chip, with why.
            Settings &rarr; Access &amp; permissions lists who holds each one.
          </p>
          <p className="mt-2 text-[length:var(--text-body)] text-[var(--text)]">
            <span className="text-[var(--text-muted)]">Grants:</span>{" "}
            {grantedByThisTask.size === 0
              ? "nothing"
              : PERMISSION_MODULE_KEYS.filter((k) => grantedByThisTask.has(k))
                  .map((k) => PERMISSION_MODULE_LABELS[k])
                  .join(", ")}
          </p>
          <Link href={`${editPath}/permissions`} className={`${BUTTON_SECONDARY} mt-3 inline-block`}>
            Edit permissions
          </Link>
        </section>
      )}
    </Page>
  );
}
