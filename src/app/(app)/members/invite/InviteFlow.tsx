"use client";

import { useRouter } from "next/navigation";
import { startTransition, useActionState, useEffect, useState } from "react";
import { Composer, MessagePreview, type ComposerEnvelope } from "@/components/Composer";
import { Field } from "@/components/ui/Form";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { Banner, BUTTON_PRIMARY, BUTTON_SECONDARY, INPUT, Tag } from "@/components/ui/kit";
import SelectField from "@/components/ui/SelectField";
import type { InviteOutcome, ReviewedRecipient } from "@/lib/member-invites";
import {
  reviewInvitesAction,
  sendInvitesAction,
  testInviteAction,
  type ReviewResult,
  type SendResult,
  type TestResult,
} from "./actions";

// docs/plans/archive/existing-member-invites-plan.md D10: who, what to say, review, send.
// One component because the three steps share a draft, and none of it belongs in
// the URL: a message body and a few hundred addresses don't fit there. The compose
// form stays mounted (only hidden) while the review is showing, so "Back" gives
// the administrator exactly what they typed, file choice included.
//
// The review form is submitted by hand rather than as a form action on purpose:
// React resets an uncontrolled form once its action returns, which would wipe the
// draft on every error and when going back.

type Props = {
  subjectDefault: string;
  bodyDefault: string;
  // Real values for the preview where the page knows them: the community, the writer.
  sampleValues: Record<string, string>;
  // The site's public address, for links to its pages in the email preview.
  baseUrl: string;
  terms: Record<string, string>;
  // The community's frame around the email: its sender name, signature and contact line.
  envelope: Omit<ComposerEnvelope, "kind" | "toLabel">;
  expiryChoices: { days: number; label: string }[];
  expiryDefault: number;
  maxPerSend: number;
};

export default function InviteFlow(props: Props) {
  // Bumping the key throws the whole draft away: "Invite more people" starts clean.
  const [round, setRound] = useState(0);
  return <Flow key={round} {...props} startAgain={() => setRound((r) => r + 1)} />;
}

function Flow({ startAgain, ...props }: Props & { startAgain: () => void }) {
  const [reviewed, review, reviewing] = useActionState<ReviewResult | null, FormData>(reviewInvitesAction, null);
  const [result, send] = useActionState<SendResult | null, FormData>(sendInvitesAction, null);
  const [tested, test, testing] = useActionState<TestResult, FormData>(testInviteAction, null);
  // Only the outcome of the button pressed last on the compose form.
  const [last, setLast] = useState<"review" | "test" | null>(null);
  const testOutcome = last === "test" ? tested : null;
  // The review the administrator stepped back from. Compared by identity, since
  // submitting again produces a new result object.
  const [steppedBack, setSteppedBack] = useState<ReviewResult | null>(null);

  const readyReview = reviewed && "stage" in reviewed && reviewed !== steppedBack ? reviewed : null;
  const sent = result && "stage" in result ? result : null;
  const composing = !readyReview && !sent;

  // A row action above (Resend, Revoke) leaves its outcome in the address. Once
  // this flow has an outcome of its own, that old banner would sit above it
  // contradicting it, so drop it. The page re-renders and this state is kept.
  const router = useRouter();
  const hasOutcome = Boolean(reviewed || result);
  useEffect(() => {
    if (hasOutcome && window.location.search) router.replace(window.location.pathname, { scroll: false });
  }, [hasOutcome, router]);

  return (
    <div>
      <div hidden={!composing}>
        <form
          className="flex max-w-[640px] flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
            const intent = submitter?.value === "test" ? "test" : "review";
            setLast(intent);
            startTransition(() => (intent === "test" ? test(data) : review(data)));
          }}
        >
          {last === "review" && reviewed && "error" in reviewed && reviewed.error && <Banner tone="danger">{reviewed.error}</Banner>}
          {testOutcome && "error" in testOutcome && <Banner tone="danger">{testOutcome.error}</Banner>}
          {testOutcome && "tested" in testOutcome && (
            <Banner tone={testOutcome.logged ? "warning" : "success"}>
              {testOutcome.logged
                ? "Mail isn't set up on this installation, so the test was only written to the server's log."
                : `A test is on its way to ${testOutcome.tested}. Its link is a sample and leads nowhere.`}
            </Banner>
          )}

          <Field
            id="invite-who"
            label="Who to invite"
            optional
            hint={
              <>
                Email addresses, separated by commas, semicolons or new lines. <code>Name &lt;email&gt;</code> works
                too, and the name is used for <code>{"{name}"}</code>. Up to {props.maxPerSend} at a time.
              </>
            }
          >
            <textarea name="pastedText" rows={6} className={INPUT} placeholder="Alex Doyle <alex@example.com>, sam@example.com" />
          </Field>
          <Field id="invite-file" label="…or a list from a file" optional hint="A .txt or .csv with one address per line.">
            <input type="file" name="file" accept=".csv,.txt,text/csv,text/plain" className={INPUT} />
          </Field>

          <Composer
            idPrefix="invite"
            fields={{ subject: "member_invite.subject", body: "member_invite.body" }}
            subjectDefault={props.subjectDefault}
            bodyDefault={props.bodyDefault}
            bodyRows={11}
            bodyHint="Each person’s own details are filled in where you write a placeholder."
            sampleValues={props.sampleValues}
            baseUrl={props.baseUrl}
            terms={props.terms}
            envelope={{ ...props.envelope, kind: "member_invite", toLabel: "Each person, by name (Dana in this example)" }}
            arrival={
              <>
                Sent as {props.envelope.sender}, one email each. Every person gets a link of their own, made for their
                address, and nobody sees who else was invited.
              </>
            }
          />

          <Field id="invite-expiry" label="How long the links work">
            <SelectField name="expiresInDays" defaultValue={props.expiryDefault} className={`${INPUT} w-fit`}>
              {props.expiryChoices.map((c) => (
                <option key={c.days} value={c.days}>
                  {c.label}
                </option>
              ))}
            </SelectField>
          </Field>

          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" name="intent" value="review" disabled={reviewing || testing} className={BUTTON_PRIMARY}>
              {reviewing ? "Checking…" : "Review before sending"}
            </button>
            <button type="submit" name="intent" value="test" disabled={reviewing || testing} className={BUTTON_SECONDARY}>
              {testing ? "Sending a test…" : "Send me a test"}
            </button>
          </div>
        </form>
      </div>

      {readyReview && !sent && (
        <ReviewStep
          review={readyReview}
          error={result && "error" in result ? result.error : null}
          send={send}
          back={() => setSteppedBack(readyReview)}
        />
      )}

      {sent && <SentStep result={sent} startAgain={startAgain} />}
    </div>
  );
}

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

function RecipientList({ title, items, empty }: { title: string; items: string[]; empty?: string }) {
  if (items.length === 0 && !empty) return null;
  return (
    <div>
      <h3 className="text-[length:var(--text-heading)] font-medium text-[var(--text)]">{title}</h3>
      {items.length === 0 ? (
        <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">{empty}</p>
      ) : (
        <ul className="mt-1 list-inside list-disc text-[length:var(--text-body)] text-[var(--text-muted)]">
          {items.map((line, i) => (
            <li key={`${line}-${i}`}>{line}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

const who = (r: { email: string; name: string | null }) => (r.name ? `${r.name} — ${r.email}` : r.email);

function ReviewStep({
  review,
  error,
  send,
  back,
}: {
  review: Extract<ReviewResult, { stage: "review" }>;
  error: string | null;
  send: (formData: FormData) => void;
  back: () => void;
}) {
  const { preview } = review;
  const by = (status: ReviewedRecipient["status"]) => preview.recipients.filter((r) => r.status === status);
  const fresh = by("new");
  const again = by("resend");
  const skipped = [...by("member"), ...by("in_process")];

  return (
    <div className="flex max-w-[640px] flex-col gap-5">
      <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
        Nothing has been sent. Check who will get an invitation and how the message reads.
      </p>
      {error && <Banner tone="danger">{error}</Banner>}

      <RecipientList
        title={`Will be invited (${fresh.length})`}
        items={fresh.map(who)}
        empty={again.length === 0 ? "Nobody — there is nothing to send." : undefined}
      />
      <RecipientList
        title={`Already invited, will be sent a new link (${again.length})`}
        items={again.map(who)}
      />
      <RecipientList
        title={`Skipped (${skipped.length})`}
        items={skipped.map((r) => `${r.email} — ${r.note}`)}
      />
      <RecipientList
        title={`Couldn’t read, skipped (${preview.malformed.length})`}
        items={preview.malformed}
      />
      <RecipientList
        title={`Listed more than once, counted once (${preview.repeated.length})`}
        items={preview.repeated}
      />

      {preview.example && (
        <div>
          <h3 className="mb-2 text-[length:var(--text-heading)] font-medium text-[var(--text)]">
            How the first message reads
          </h3>
          <MessagePreview
            to={preview.example.to}
            subject={preview.example.subject}
            text={preview.example.text}
            html={preview.example.html}
            footer={`Each person gets their own link in place of the one shown. Links work for ${review.expiresInDays} days.`}
          />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <form action={send}>
          <input type="hidden" name="raw" value={review.raw} />
          <input type="hidden" name="subject" value={review.subject} />
          <input type="hidden" name="body" value={review.body} />
          <input type="hidden" name="expiresInDays" value={review.expiresInDays} />
          <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Sending…" disabled={preview.toSend === 0}>
            Send {plural(preview.toSend, "invitation", "invitations")}
          </SubmitButton>
        </form>
        <button type="button" onClick={back} className={BUTTON_SECONDARY}>
          Back to edit
        </button>
      </div>
    </div>
  );
}

function OutcomeLine({ outcome }: { outcome: InviteOutcome }) {
  switch (outcome.outcome) {
    case "sent":
      return <Tag tone="success">{outcome.renewed ? "Sent again" : "Sent"}</Tag>;
    case "not_sent":
      return <Tag tone="danger">Not sent</Tag>;
    case "already_member":
      return <Tag>Already a member</Tag>;
    case "in_process":
      return <Tag>Applying already</Tag>;
  }
}

function SentStep({ result, startAgain }: { result: Extract<SendResult, { stage: "sent" }>; startAgain: () => void }) {
  const count = (kind: InviteOutcome["outcome"]) => result.outcomes.filter((o) => o.outcome === kind).length;
  const sentCount = count("sent");
  const notSent = result.outcomes.filter((o): o is Extract<InviteOutcome, { outcome: "not_sent" }> => o.outcome === "not_sent");
  const skipped = count("already_member") + count("in_process");

  return (
    <div className="flex max-w-[640px] flex-col gap-4" role="status">
      <Banner tone={notSent.length > 0 ? "warning" : "success"}>
        {plural(sentCount, "invitation", "invitations")} sent.
        {notSent.length > 0 && ` ${notSent.length} could not be sent — see below.`}
        {skipped > 0 && ` ${plural(skipped, "address was", "addresses were")} skipped.`}
      </Banner>
      {notSent.length > 0 && (
        <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
          The ones that didn&rsquo;t go are kept in the list of invitations below. Once the problem is fixed, use
          Resend on each.
        </p>
      )}
      <ul className="flex flex-col divide-y divide-[var(--border)] rounded-[var(--radius-md)] border border-[var(--border)]">
        {result.outcomes.map((o) => (
          <li key={o.email} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-[length:var(--text-body)]">
            <OutcomeLine outcome={o} />
            <span className="text-[var(--text)]">{who(o)}</span>
            {o.outcome === "not_sent" && <span className="text-[var(--danger)]">{o.error}</span>}
            {o.outcome === "in_process" && <span className="text-[var(--text-muted)]">{o.note}</span>}
          </li>
        ))}
      </ul>
      {result.malformed.length > 0 && (
        <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
          Couldn&rsquo;t read, skipped: {result.malformed.join(", ")}
        </p>
      )}
      <div>
        <button type="button" onClick={startAgain} className={BUTTON_SECONDARY}>
          Invite more people
        </button>
      </div>
    </div>
  );
}
