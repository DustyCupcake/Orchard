import { notFound } from "next/navigation";
import PermissionGrantFields from "@/components/tasks/PermissionGrantFields";
import ScreenForm from "@/components/ui/ScreenForm";
import { getCycle } from "@/lib/cycles";
import { resolveGrantAttach } from "@/lib/grant-attach";
import { listGrantsWithTaskInfo, listModuleKeysGrantedByTask, type PermissionModuleKey } from "@/lib/permissions";
import { updateTaskPermissionGrantsAction } from "../../actions";
import { loadTaskScreen, TaskScreen } from "../../screen";

export const dynamic = "force-dynamic";

export default async function TaskPermissionsPage({ params }: { params: Promise<{ id: string }> }) {
  const { viewing, task } = await loadTaskScreen((await params).id);
  // "Permissions granted by this task" reads/writes the exact same
  // PermissionGrant rows the settings panel's Access & permissions tab does.
  // Who may attach or remove which module is per module and per task
  // (resolveGrantAttach, plan §2.2): the field shows to anyone who can change
  // at least one module here, and the rest render disabled with the reason.
  // The server re-checks every module regardless (updateTaskPermissionGrantsAction).
  const grantDecisions = await resolveGrantAttach(viewing, {
    communityId: task.communityId,
    branchId: task.branchId,
    cycleId: task.cycleId,
  });
  if (![...grantDecisions.values()].some((d) => d.allowed)) notFound();
  const disabledReasonByModule: Partial<Record<PermissionModuleKey, string>> = {};
  for (const [moduleKey, d] of grantDecisions) {
    if (!d.allowed) disabledReasonByModule[moduleKey] = d.reason;
  }
  const [communityGrants, grantedByThisTask, cycle] = await Promise.all([
    listGrantsWithTaskInfo(task.communityId),
    listModuleKeysGrantedByTask(task.communityId, task.id),
    task.cycleId ? getCycle(viewing, task.cycleId) : null,
  ]);
  // Plain heads-up under a module another task in this task's own scope
  // (task.cycleId — the one scope read) already grants: adding it here
  // does not move it, both tasks will hold it (plan §2.3).
  const alsoGrantedBy: Partial<Record<PermissionModuleKey, string[]>> = {};
  for (const g of communityGrants) {
    if (g.taskId === task.id || g.cycleId !== task.cycleId) continue;
    (alsoGrantedBy[g.moduleKey] ??= []).push(g.title);
  }
  const noteByModule: Partial<Record<PermissionModuleKey, string>> = {};
  for (const [moduleKey, titles] of Object.entries(alsoGrantedBy) as [PermissionModuleKey, string[]][]) {
    noteByModule[moduleKey] = `Already granted by ${titles.map((t) => `\u201c${t}\u201d`).join(", ")}; both tasks will hold it.`;
  }

  const back = `/tasks/${task.id}/edit#permissions`;
  return (
    <TaskScreen
      back={{ href: back, label: "Edit task" }}
      title="Edit permissions"
      description={`What holding ${task.title} lets someone do.`}
    >
      <ScreenForm action={updateTaskPermissionGrantsAction} submitLabel="Save changes" cancelHref={back}>
        <input type="hidden" name="taskId" value={task.id} />
        <PermissionGrantFields
          name="moduleKeys"
          grantedModuleKeys={grantedByThisTask}
          noteByModule={noteByModule}
          cycle={{ id: task.cycleId, name: cycle?.name ?? null }}
          disabledReasonByModule={disabledReasonByModule}
        />
      </ScreenForm>
    </TaskScreen>
  );
}
