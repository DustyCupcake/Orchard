import { BUTTON_PRIMARY, BUTTON_SECONDARY } from "@/components/ui/kit";
import CloseDialogWhenDone from "@/components/ui/CloseDialogWhenDone";
import { signUpForShiftAction, withdrawFromShiftAction } from "./actions";

/**
 * A shift's Sign up / Withdraw. `full` is the capacity reached without the
 * viewer signed up; `signupsOpen` is the D11 window state: a collecting roster
 * is visible-but-closed (the button renders disabled).
 */
export default function ShiftActions({
  occurrenceId,
  iAmSignedUp,
  full,
  signupsOpen,
  scope,
  rotaDay,
}: {
  occurrenceId: string;
  iAmSignedUp: boolean;
  full: boolean;
  signupsOpen: boolean;
  /** The tab the viewer is on, so the action lands back on it. */
  scope: string;
  /** Set on the rota: the first day it shows, so the action lands back there. */
  rotaDay?: string;
}) {
  const hidden = (
    <>
      <CloseDialogWhenDone />
      <input type="hidden" name="occurrenceId" value={occurrenceId} />
      <input type="hidden" name="scope" value={scope} />
      {rotaDay && <input type="hidden" name="rotaDay" value={rotaDay} />}
    </>
  );
  if (iAmSignedUp) {
    return (
      <form action={withdrawFromShiftAction}>
        {hidden}
        <button type="submit" className={BUTTON_SECONDARY}>
          Withdraw
        </button>
      </form>
    );
  }
  return (
    <form action={signUpForShiftAction}>
      {hidden}
      <button type="submit" disabled={full || !signupsOpen} className={BUTTON_PRIMARY}>
        {!signupsOpen ? "Not open yet" : full ? "Full" : "Sign up"}
      </button>
    </form>
  );
}
