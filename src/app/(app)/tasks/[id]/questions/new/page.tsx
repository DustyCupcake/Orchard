import QuestionFields from "./QuestionFields";
import { createQuestionAction } from "../../actions";
import { loadTaskScreen, TaskScreen } from "../../screen";
import ScreenForm from "@/components/ui/ScreenForm";

export const dynamic = "force-dynamic";

export default async function NewTaskQuestionPage({ params }: { params: Promise<{ id: string }> }) {
  const { task } = await loadTaskScreen((await params).id);
  const taskPath = `/tasks/${task.id}`;
  return (
    <TaskScreen
      back={{ href: taskPath, label: task.title }}
      title="Ask a question"
      description="It queues silently and goes out with the next Input round. Nobody is pinged now."
    >
      <ScreenForm action={createQuestionAction} submitLabel="Ask" cancelHref={taskPath}>
        <input type="hidden" name="taskId" value={task.id} />
        <QuestionFields />
      </ScreenForm>
    </TaskScreen>
  );
}
