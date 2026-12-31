import Modal from "@/components/ui/Modal";
import CloseDialogWhenDone from "@/components/ui/CloseDialogWhenDone";
import { Field } from "@/components/ui/Form";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { BUTTON_GHOST, BUTTON_PRIMARY, INPUT } from "@/components/ui/kit";

// Asking named members to vouch for somebody on their way in, from
// /applications (a recruitment holder) and /invites (whoever invited them).
export default function AskMembersToSupport({
  arrivalId,
  link,
  members,
  action,
}: {
  arrivalId: string;
  link: string;
  members: { id: string; name: string }[];
  action: (formData: FormData) => Promise<void>;
}) {
  return (
    <div className="-ml-2.5">
      <Modal
        trigger="Ask members who might know them"
        triggerClassName={BUTTON_GHOST}
        title="Ask members who might know them"
        description="Each gets their own email with the link. Nobody else hears anything, and if none answer nothing happens to them."
      >
        <form action={action} className="flex flex-col gap-4">
          <CloseDialogWhenDone />
          <input type="hidden" name="arrivalId" value={arrivalId} />
          <Field id={`ask-${arrivalId}`} label="Members" hint="Hold Ctrl or Cmd to pick several.">
            <select name="memberId" multiple required size={6} className={INPUT}>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </Field>
          <SubmitButton className={`${BUTTON_PRIMARY} w-fit`}>Ask them</SubmitButton>
        </form>
        <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
          Or hand over the link yourself: <span className="break-all">{link}</span>
        </p>
      </Modal>
    </div>
  );
}
