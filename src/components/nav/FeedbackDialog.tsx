"use client";

import { useActionState, useState } from "react";
import { usePathname } from "next/navigation";
import { Banner, BUTTON_PRIMARY, BUTTON_SECONDARY, INPUT, LABEL } from "@/components/ui/kit";
import { SubmitButton } from "@/components/ui/SubmitButton";
import Modal from "@/components/ui/Modal";
import { sendFeedbackAction, type FeedbackResult } from "@/app/(app)/nav-actions";

// Mirrors FEEDBACK_KINDS in src/lib/site-feedback.ts. Not imported from there:
// that file reads the database, and this one ships to the browser.
const KINDS = [
  { value: "bug", label: "Something's not working" },
  { value: "idea", label: "An idea" },
  { value: "other", label: "Something else" },
] as const;

const PLACEHOLDERS: Record<string, string> = {
  bug: "What were you trying to do, and what happened instead?",
  idea: "What would make this better for you?",
  other: "Whatever's on your mind.",
};

/**
 * The bug button in the sidebar: opens a small form instead of sending people
 * to GitHub, so someone with no account there can still tell us what's wrong.
 * What they write is emailed to whoever runs the site (see
 * src/lib/site-feedback.ts), with the page they were on and their name and
 * address attached, so they aren't asked for any of that.
 *
 * The body is a separate component, remounted (by `key`) each time the dialog
 * closes: the Modal keeps its children mounted, so without that a "Thank you"
 * left from last time would greet the next person who opens it.
 */
export default function FeedbackDialog({ triggerClassName, icon }: { triggerClassName: string; icon: React.ReactNode }) {
  const [session, setSession] = useState(0);
  return (
    <Modal
      trigger={icon}
      triggerClassName={triggerClassName}
      triggerLabel="Report a bug or share an idea"
      title="Tell us what's up"
      description="A bug, a rough edge or an idea: it goes straight to the person who looks after this site. No account elsewhere needed."
      dismissOnBackdrop={false}
      onClose={() => setSession((n) => n + 1)}
    >
      <FeedbackForm key={session} />
    </Modal>
  );
}

function FeedbackForm() {
  const pathname = usePathname();
  const [state, formAction] = useActionState(sendFeedbackAction, {} as FeedbackResult);
  const [kind, setKind] = useState("bug");
  const [message, setMessage] = useState("");
  // React resets a form's DOM state after its action finishes, and a radio
  // whose controlled value didn't change doesn't get put back. Re-keying the
  // fields after each result remounts them from state, which is the truth.
  const [results, setResults] = useState(0);

  // A refused send puts back what was typed; only a *new* result replaces it
  // (same identity check the recipe form uses).
  const [handled, setHandled] = useState(state);
  if (state !== handled) {
    setHandled(state);
    setResults((n) => n + 1);
    if (state.values) {
      setKind(state.values.kind || "bug");
      setMessage(state.values.message);
    }
    if (state.ok) setMessage("");
  }

  if (state.ok) {
    return (
      <div className="flex flex-col gap-3" role="status">
        <p className="text-[length:var(--text-body)]">
          Thank you, that&apos;s on its way. If it needs a reply, you&apos;ll hear back by email.
        </p>
        <div className="flex justify-end">
          <button
            type="button"
            className={BUTTON_SECONDARY}
            onClick={(e) => e.currentTarget.closest("dialog")?.close()}
          >
            Close
          </button>
        </div>
      </div>
    );
  }

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="path" value={pathname} />
      {state.error && <Banner tone="danger">{state.error}</Banner>}
      <fieldset key={`kind-${results}`} className="flex flex-col gap-1.5">
        <legend className={LABEL}>What is this about?</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {KINDS.map((k) => (
            <label key={k.value} className="flex items-center gap-1.5 text-[length:var(--text-body)]">
              <input type="radio" name="kind" value={k.value} checked={kind === k.value} onChange={() => setKind(k.value)} />
              {k.label}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex flex-col gap-1">
        <span className={LABEL}>Tell us more</span>
        <textarea
          key={`message-${results}`}
          name="message"
          required
          rows={6}
          maxLength={4000}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder={PLACEHOLDERS[kind]}
          className={INPUT}
        />
      </label>
      <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
        We&apos;ll send your name, your email and the page you&apos;re on along with it, so you don&apos;t have to say.
      </p>
      <div className="flex justify-end gap-2">
        <button
          type="button"
          className={BUTTON_SECONDARY}
          onClick={(e) => e.currentTarget.closest("dialog")?.close()}
        >
          Cancel
        </button>
        <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Sending…">
          Send
        </SubmitButton>
      </div>
    </form>
  );
}
