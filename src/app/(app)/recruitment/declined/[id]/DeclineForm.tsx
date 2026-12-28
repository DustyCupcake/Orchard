"use client";

import Link from "next/link";
import { startTransition, useActionState, useState, type ComponentProps } from "react";
import { Composer } from "@/components/Composer";
import { Banner, BUTTON_PRIMARY, BUTTON_SECONDARY } from "@/components/ui/kit";
import { markHandledAction, sendDeclineAction, testDeclineAction, type DeclineResult } from "./actions";

// The decline message's form (docs/plans/community-voice-plan.md §5.2): the one
// composer, then Send, a test to oneself, and "told them another way", which
// takes it off the to-do list without sending anything.
//
// Submitted by hand, as the other composer screens are, so what was typed
// survives an error or a test.

type Props = {
  arrivalId: string;
  name: string;
  composer: Omit<ComponentProps<typeof Composer>, "idPrefix">;
};

export default function DeclineForm({ arrivalId, name, composer }: Props) {
  const [sent, send, sending] = useActionState<DeclineResult, FormData>(sendDeclineAction.bind(null, arrivalId), null);
  const [tested, test, testing] = useActionState<DeclineResult, FormData>(testDeclineAction.bind(null, arrivalId), null);
  const [handled, handle, handling] = useActionState<DeclineResult, FormData>(markHandledAction.bind(null, arrivalId), null);
  // Only the outcome of the button pressed last.
  const [last, setLast] = useState<"send" | "test" | "handled" | null>(null);
  const latest = last === "send" ? sent : last === "test" ? tested : last === "handled" ? handled : null;
  const error = latest && "error" in latest ? latest.error : null;
  const testedTo = latest && "tested" in latest ? latest : null;
  const busy = sending || testing || handling;

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        const intent = submitter?.value === "test" ? "test" : submitter?.value === "handled" ? "handled" : "send";
        setLast(intent);
        startTransition(() => (intent === "test" ? test(data) : intent === "handled" ? handle(data) : send(data)));
      }}
    >
      {error && <Banner tone="danger">{error}</Banner>}
      {testedTo && (
        <Banner tone={testedTo.logged ? "warning" : "success"}>
          {testedTo.logged
            ? "Mail isn't set up on this installation, so the test was only written to the server's log."
            : `A test is on its way to ${testedTo.tested}. Its page link is a sample and leads nowhere.`}
        </Banner>
      )}

      <Composer idPrefix="decline" {...composer} />

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" name="intent" value="send" disabled={busy} className={BUTTON_PRIMARY}>
          {sending ? "Sending…" : `Send to ${name}`}
        </button>
        <button type="submit" name="intent" value="test" disabled={busy} className={BUTTON_SECONDARY}>
          {testing ? "Sending a test…" : "Send me a test"}
        </button>
        <Link href="/recruitment" className="text-[length:var(--text-body)] text-[var(--accent-1)] hover:underline">
          Cancel
        </Link>
      </div>
      <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
        Told them in person or by phone?{" "}
        <button
          type="submit"
          name="intent"
          value="handled"
          disabled={busy}
          formNoValidate
          className="text-[var(--accent-1)] underline underline-offset-2 hover:no-underline"
        >
          {handling ? "Marking…" : "Mark them as told"}
        </button>{" "}
        and nothing is sent.
      </p>
    </form>
  );
}
