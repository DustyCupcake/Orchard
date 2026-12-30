import ScreenForm from "@/components/ui/ScreenForm";
import { addMilestoneAction } from "../../../actions";
import { loadTaskScreen, TaskScreen } from "../../../screen";
import MilestoneFields from "../MilestoneFields";

export const dynamic = "force-dynamic";

export default async function NewMilestonePage({ params }: { params: Promise<{ id: string }> }) {
  const { viewing, task } = await loadTaskScreen((await params).id);
  const back = `/tasks/${task.id}/edit#milestones`;
  return (
    <TaskScreen
      back={{ href: back, label: "Edit task" }}
      title="Add a milestone"
      description={`For ${task.title}. On a task somebody holds, it waits for a holder to confirm it.`}
    >
      <ScreenForm action={addMilestoneAction} submitLabel="Add milestone" cancelHref={back}>
        <MilestoneFields viewing={viewing} task={task} />
      </ScreenForm>
    </TaskScreen>
  );
}
