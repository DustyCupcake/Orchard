import type { ComponentProps } from "react";
import MilestoneDateFields from "@/components/tasks/MilestoneDateFields";
import { Field } from "@/components/ui/Form";
import { CheckField, INPUT } from "@/components/ui/kit";
import type { member } from "@/db/schema";
import { getCycle } from "@/lib/cycles";
import type { getTask } from "@/lib/tasks";

export default async function MilestoneFields({
  viewing,
  task,
  milestone,
}: {
  viewing: typeof member.$inferSelect;
  task: Awaited<ReturnType<typeof getTask>>;
  milestone?: ComponentProps<typeof MilestoneDateFields>["milestone"];
}) {
  const cycle = task.cycleId ? await getCycle(viewing, task.cycleId) : null;
  return (
    <>
      <input type="hidden" name="taskId" value={task.id} />
      {milestone && <input type="hidden" name="milestoneId" value={milestone.id} />}
      <Field id="milestone-label" label="Name" hint={milestone ? undefined : "For example, “Deposit due”."}>
        <input type="text" name="label" required defaultValue={milestone?.label} className={INPUT} />
      </Field>
      <MilestoneDateFields
        milestone={milestone}
        phases={cycle?.phases ?? []}
        cycleStartDate={cycle?.startDate ?? null}
        cycleEndDate={cycle?.endDate ?? null}
        taskPhaseId={task.phaseId}
      />
      <CheckField name="isDeadline" defaultChecked={milestone?.isDeadline} label="This is the deadline" />
    </>
  );
}
