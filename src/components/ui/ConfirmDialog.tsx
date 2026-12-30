"use client";

import { useId, useRef, type ReactNode } from "react";
import { useBackdropDismiss } from "./useBackdropDismiss";
import CloseDialogWhenDone from "./CloseDialogWhenDone";
import { SubmitButton } from "./SubmitButton";
import { BUTTON_DESTRUCTIVE, BUTTON_SECONDARY } from "./kit";

/**
 * Confirmation for an action that can't be undone or that affects other
 * people (docs/ui-guidelines.md §9). Replaces window.confirm and the
 * per-page dialogs: the title names the object, the body says what happens
 * and whether it can be undone, the confirming button is the verb, and
 * Cancel has focus when it opens so Enter does not destroy anything.
 *
 * The confirm button submits a real Server Action form, so this works the
 * same as the plain form it replaces; `fields` become hidden inputs.
 */
export default function ConfirmDialog({
  trigger,
  triggerClassName,
  title,
  children,
  confirmLabel,
  action,
  fields,
}: {
  trigger: ReactNode;
  triggerClassName?: string;
  /** Names the object: "Delete Kitchen?" */
  title: string;
  /** The consequence, and whether it can be undone. */
  children: ReactNode;
  /** The verb: "Delete section". Never "OK" or "Yes". */
  confirmLabel: string;
  action: (formData: FormData) => void | Promise<void>;
  fields?: Record<string, string>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const bodyId = useId();
  const backdrop = useBackdropDismiss(ref);

  return (
    <>
      <button type="button" onClick={() => ref.current?.showModal()} className={triggerClassName}>
        {trigger}
      </button>
      <dialog
        ref={ref}
        role="alertdialog"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        {...backdrop}
        className="m-auto w-[calc(100vw-2rem)] max-w-md rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-5 text-[var(--text)] shadow-[var(--shadow-lg)] backdrop:bg-black/40"
      >
        <h2 id={titleId} className="text-[length:var(--text-heading)] font-semibold">
          {title}
        </h2>
        <div id={bodyId} className="mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">
          {children}
        </div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button type="button" autoFocus onClick={() => ref.current?.close()} className={BUTTON_SECONDARY}>
            Cancel
          </button>
          <form action={action}>
            <CloseDialogWhenDone />
            {fields &&
              Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
            <SubmitButton className={BUTTON_DESTRUCTIVE}>{confirmLabel}</SubmitButton>
          </form>
        </div>
      </dialog>
    </>
  );
}
