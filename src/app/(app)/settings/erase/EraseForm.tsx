"use client";

import { startTransition, useActionState, type FormEvent } from "react";
import { Field, FormActions } from "@/components/ui/Form";
import SelectField from "@/components/ui/SelectField";
import { Banner, BUTTON_DESTRUCTIVE, BUTTON_PRIMARY, CARD, CheckField, INPUT } from "@/components/ui/kit";
import type { FoundKind } from "@/lib/members/erase";
import { eraseAction, type EraseState } from "./actions";

const BACK = "/settings?tab=profile-privacy#erasure";

const WHAT: Record<FoundKind, { label: string; happens: string }> = {
  member: {
    label: "Member",
    happens:
      "They leave the community. Their sign-in, contact details, profile answers, application and forms are deleted, and their tasks are free again. What they wrote and did stays, without their name.",
  },
  applicant: { label: "Application", happens: "Deleted, with everything written about it, even if it is still open." },
  application: { label: "Form sent from outside", happens: "Deleted." },
  invitation: { label: "Invitation", happens: "Deleted, and the link stops working." },
  inquiry: { label: "Message", happens: "Deleted." },
  sign_in: { label: "Sign-in without an account", happens: "Their name and address are deleted. If you turned them away, they stay turned away." },
};

/** Two steps in one place: find what is kept, then erase what is ticked. */
export default function EraseForm({ members }: { members: { id: string; name: string }[] }) {
  const [state, submit, pending] = useActionState<EraseState, FormData>(eraseAction, {});
  const send = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => submit(data));
  };
  const problem = state.error && (
    <div role="alert">
      <Banner tone="danger">{state.error}</Banner>
    </div>
  );

  if (state.done) {
    return (
      <div role="status" className="flex flex-col gap-4 text-[length:var(--text-body)] text-[var(--text)]">
        <Banner tone="success">Erased. Now tell the person: they have a right to an answer.</Banner>
        {!state.done.signInRevoked && (
          <Banner tone="warning">Their account at the sign-in service couldn&rsquo;t be closed. Do that there.</Banner>
        )}
        <p className="text-[var(--text-muted)]">
          Texts that name them aren&rsquo;t searched, and backup copies keep their data until they are replaced. If they ask about a
          particular text, change it by hand.
        </p>
      </div>
    );
  }

  if (state.found && state.who) {
    return (
      <form key="erase" onSubmit={send} className="flex flex-col gap-5">
        <input type="hidden" name="step" value="erase" />
        <input type="hidden" name="email" value={state.who.email} />
        <input type="hidden" name="memberId" value={state.who.memberId} />
        {state.found.length === 0 ? (
          <p className="text-[length:var(--text-body)] text-[var(--text)]">
            Nothing is kept under {state.who.email || "that name"}. Ask whether they used another address, or choose them from the members.
          </p>
        ) : (
          <>
            <ul className="flex flex-col gap-2">
              {state.found.map((f) => (
                <li key={f.key} className={CARD}>
                  <CheckField
                    name="key"
                    value={f.key}
                    defaultChecked={f.theirs}
                    label={
                      <span>
                        <span className="font-medium">
                          {WHAT[f.kind].label}: {f.title}
                        </span>{" "}
                        <span className="text-[var(--text-muted)]">
                          ({new Date(f.at).toISOString().slice(0, 10)})
                          <br />
                          {WHAT[f.kind].happens}
                          {!f.theirs && (
                            <>
                              <br />
                              This may be somebody else&rsquo;s, because it only mentions the address. Tick it only if you are sure.
                            </>
                          )}
                        </span>
                      </span>
                    }
                  />
                </li>
              ))}
            </ul>
            <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
              Money, comments, pages and concerns about safety stay. The settings history shows every member that you erased somebody&rsquo;s
              data, and not whose.
            </p>
            <CheckField name="sure" required label="I made sure it is really them asking, and I know this can't be undone." />
          </>
        )}
        {problem}
        <FormActions cancelHref={BACK}>
          {state.found.length > 0 && (
            <button type="submit" disabled={pending} className={BUTTON_DESTRUCTIVE}>
              {pending ? "Erasing…" : "Erase what is ticked"}
            </button>
          )}
        </FormActions>
      </form>
    );
  }

  return (
    <form key="find" onSubmit={send} className="flex flex-col gap-5">
      <Field id="erase-email" label="Email address" hint="Finds members, applications, invitations, messages and sign-ins." optional>
        <input type="email" name="email" autoComplete="off" className={INPUT} />
      </Field>
      <Field id="erase-member" label="Or a member" hint="If you don't know which address they used." optional>
        <SelectField name="memberId" defaultValue="" className={INPUT}>
          <option value="">Choose a member</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </SelectField>
      </Field>
      {problem}
      <FormActions cancelHref={BACK}>
        <button type="submit" disabled={pending} className={BUTTON_PRIMARY}>
          {pending ? "Looking…" : "Show what is kept"}
        </button>
      </FormActions>
    </form>
  );
}
