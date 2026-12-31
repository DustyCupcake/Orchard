import { notFound } from "next/navigation";
import ScreenForm from "@/components/ui/ScreenForm";
import { listTaskMilestones } from "@/lib/tasks";
import { updateMilestoneAction } from "../../../actions";
import { loadTaskScreen, TaskScreen } from "../../../screen";
import MilestoneFields from "../MilestoneFields";

export const dynamic = "force-dynamic";

// Only a current holder changes a milestone, the same rule updateTaskMilestone enforces.
export default async function EditMilestonePage({ params }: { params: Promise<{ id: string; milestoneId: string }> }) {
  const { id, milestoneId } = await params;
  const { viewing, task, holds } = await loadTaskScreen(id);
  const milestone = holds ? (await listTaskMilestones(viewing, id)).find((m) => m.id === milestoneId) : undefined;
  if (!milestone) notFound();
  const back = `/tasks/${task.id}/edit#milestones`;
  return (
    <TaskScreen back={{ href: back, label: "Edit task" }} title={`Edit ${milestone.label}`} description={`For ${task.title}.`}>
      <ScreenForm action={updateMilestoneAction} submitLabel="Save changes" cancelHref={back}>
        <MilestoneFields viewing={viewing} task={task} milestone={milestone} />
      </ScreenForm>
    </TaskScreen>
  );
}
