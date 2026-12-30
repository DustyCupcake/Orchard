import CloseDialogWhenDone from "@/components/ui/CloseDialogWhenDone";
import { Field, FormActions } from "@/components/ui/Form";
import { BUTTON_PRIMARY, INPUT } from "@/components/ui/kit";
import Modal from "@/components/ui/Modal";
import { SubmitButton } from "@/components/ui/SubmitButton";

/** Park a task until a check-in date. The board card and the task page each pass their own action. */
export default function ParkDialog({
  taskId,
  action,
  triggerClassName,
}: {
  taskId: string;
  action: (formData: FormData) => Promise<void>;
  triggerClassName: string;
}) {
  return (
    <Modal trigger="Park…" triggerClassName={triggerClassName} title="Park this task" description="It stays yours, and comes back to you on the check-in date.">
      <form action={action} className="flex flex-col gap-4">
        <CloseDialogWhenDone />
        <input type="hidden" name="taskId" value={taskId} />
        <Field id={`park-date-${taskId}`} label="Check in on">
          <input type="date" name="nextCheckinAt" required className={INPUT} />
        </Field>
        <Field id={`park-note-${taskId}`} label="Waiting on" optional>
          <input type="text" name="waitingNote" className={INPUT} />
        </Field>
        <FormActions>
          <SubmitButton className={BUTTON_PRIMARY}>Park</SubmitButton>
        </FormActions>
      </form>
    </Modal>
  );
}
