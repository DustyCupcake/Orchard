import { notFound } from "next/navigation";
import EffortFields from "@/components/EffortFields";
import { Field } from "@/components/ui/Form";
import { CheckField, INPUT, LABEL } from "@/components/ui/kit";
import ScreenForm from "@/components/ui/ScreenForm";
import { isCuratorFor } from "@/lib/curation";
import { splitSubtaskAction } from "../../actions";
import { loadTaskScreen, TaskScreen } from "../../screen";

export const dynamic = "force-dynamic";

// Splitting a task is for the people holding it, the same rule splitSubtask enforces.
export default async function NewSubtaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { viewing, task, holds } = await loadTaskScreen((await params).id);
  if (!holds) notFound();
  const canCurate = await isCuratorFor(viewing, { branchId: task.branchId, cycleId: task.cycleId });
  const back = `/tasks/${task.id}`;
  return (
    <TaskScreen back={{ href: back, label: task.title }} title="Split off a subtask">
      <ScreenForm action={splitSubtaskAction} submitLabel="Split off subtask" cancelHref={back}>
        <input type="hidden" name="taskId" value={task.id} />
        <Field id="subtask-title" label="Title">
          <input type="text" name="title" required className={INPUT} />
        </Field>
        <Field id="subtask-description" label="Description" optional>
          <textarea name="description" rows={3} className={INPUT} />
        </Field>
        <fieldset>
          <legend className={`${LABEL} mb-1.5`}>Effort</legend>
          <div className="flex flex-wrap items-center gap-2">
            <EffortFields defaultEffort={task.effort} />
          </div>
        </fieldset>
        <Field id="subtask-capacity" label="How many people">
          <input type="number" name="capacity" defaultValue={1} min={1} className={`${INPUT} w-24`} />
        </Field>
        {canCurate && <CheckField name="critical" label="Critical" />}
      </ScreenForm>
    </TaskScreen>
  );
}
