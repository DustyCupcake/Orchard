"use client";

import Link from "next/link";
import { startTransition, useActionState, useState, type ComponentProps, type ReactNode } from "react";
import { Composer } from "@/components/Composer";
import { Banner, BUTTON_PRIMARY, BUTTON_SECONDARY } from "@/components/ui/kit";
import { sendMessageAction, testMessageAction, type ComposeResult } from "../actions";

// The composer screen's form (docs/plans/community-voice-plan.md §5.1). The audience
// controls arrive from the page as children, already drawn; this adds the
// composer, the reply choice and the two buttons.
//
// Submitted by hand rather than as a form action on purpose: React resets an
// uncontrolled form once its action returns, which would wipe the audience
// choice on every error and after every test send.

type Props = {
  scope: string;
  audience: ReactNode;
  composer: Omit<ComponentProps<typeof Composer>, "idPrefix">;
  // Where replies go when the writer doesn't take them: the community's address, or nowhere.
  repliesGoTo: string | null;
  sendLabel: string;
};

export default function MessageForm({ scope, audience, composer, repliesGoTo, sendLabel }: Props) {
  const [sent, send, sending] = useActionState<ComposeResult, FormData>(sendMessageAction, null);
  const [tested, test, testing] = useActionState<ComposeResult, FormData>(testMessageAction, null);
  // Only the outcome of the button pressed last: a test that went after a refused send clears the refusal.
  const [last, setLast] = useState<"send" | "test" | null>(null);
  const latest = last === "send" ? sent : last === "test" ? tested : null;
  const error = latest && "error" in latest ? latest.error : null;
  const testedTo = latest && "tested" in latest ? latest : null;

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        const intent = submitter?.value === "test" ? "test" : "send";
        setLast(intent);
        startTransition(() => (intent === "test" ? test(data) : send(data)));
      }}
    >
      <input type="hidden" name="scope" value={scope} />
      {error && <Banner tone="danger">{error}</Banner>}
      {testedTo && (
        <Banner tone={testedTo.logged ? "warning" : "success"}>
          {testedTo.logged
            ? "Mail isn't set up on this installation, so the test was only written to the server's log."
            : `A test is on its way to ${testedTo.tested}. Nobody else got anything.`}
        </Banner>
      )}

      {audience}

      <Composer idPrefix={`msg-${scope}`} {...composer} />

      <label className="flex items-start gap-2 text-[length:var(--text-body)] text-[var(--text)]">
        <input type="checkbox" name="repliesToWriter" className="mt-1" />
        <span>
          Replies come to me
          <span className="block text-[length:var(--text-meta)] text-[var(--text-muted)]">
            {repliesGoTo
              ? `Otherwise replies go to the community's address, ${repliesGoTo}.`
              : "Otherwise the email can't be replied to: the community has no reply address."}
          </span>
        </span>
      </label>

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" name="intent" value="send" disabled={sending || testing} className={BUTTON_PRIMARY}>
          {sending ? "Sending…" : sendLabel}
        </button>
        <button type="submit" name="intent" value="test" disabled={sending || testing} className={BUTTON_SECONDARY}>
          {testing ? "Sending a test…" : "Send me a test"}
        </button>
        <Link href="/messages" className="text-[length:var(--text-body)] text-[var(--accent-1)] hover:underline">
          Cancel
        </Link>
      </div>
    </form>
  );
}
