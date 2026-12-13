import { Banner, BUTTON_PRIMARY, BUTTON_SECONDARY, INPUT, Tag } from "@/components/ui/kit";
import type { MyObjection, ObjectionToHandle } from "@/lib/tasks";
import {
  pauseHolderGrantsAction,
  raiseObjectionAction,
  resolveObjectionAction,
  resumeHolderGrantsAction,
  withdrawObjectionAction,
} from "./actions";

// Concerns about a task's holders (permissions overhaul plan §2.8), kept to the
// minimum: a disclosure beside each holder to raise one, a banner while an
// endorsement round is open, a notice to a holder whose grants are paused, the
// objector's own concerns, and the handlers' list. Nobody but the objector and
// whoever settles a concern ever sees who raised it.

export function RaiseConcern({ taskId, holderMemberId, holderName }: { taskId: string; holderMemberId: string; holderName: string }) {
  return (
    <details className="w-full text-[length:var(--text-meta)]">
      <summary className="cursor-pointer text-[var(--text-muted)] hover:text-[var(--text)]">Raise a concern about this holder</summary>
      <form action={raiseObjectionAction} className="mt-2 flex max-w-[480px] flex-col gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-3">
        <input type="hidden" name="taskId" value={taskId} />
        <input type="hidden" name="holderMemberId" value={holderMemberId} />
        <fieldset className="flex flex-col gap-1">
          <legend className="text-[var(--text-muted)]">What is it about?</legend>
          <label className="flex items-start gap-2">
            <input type="radio" name="kind" value="work" defaultChecked className="mt-1" />
            <span>
              The work: {holderName} isn&rsquo;t doing it, or isn&rsquo;t a good fit. Enough of these and the community is asked
              whether it still backs them; they keep the task meanwhile.
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input type="radio" name="kind" value="conduct" className="mt-1" />
            <span>
              Conduct or safety. It goes to the people who handle those (the conflict team, or whoever is next if nobody holds it),
              who can pause what this task grants {holderName} while it is looked into.
            </span>
          </label>
        </fieldset>
        <textarea name="reason" required rows={3} maxLength={2000} placeholder="Why, briefly (required)" className={INPUT} />
        <p className="text-[var(--text-muted)]">
          Who raised it is seen by whoever settles it, and by you. {holderName} is not told, and nor is anyone else.
        </p>
        <button type="submit" className={`${BUTTON_SECONDARY} w-fit`}>
          Raise it
        </button>
      </form>
    </details>
  );
}

export function ObjectionsPanel({
  taskId,
  round,
  holderPausedAt,
  mine,
  toHandle,
  holderNames,
  formatDate,
}: {
  taskId: string;
  round: { closesAt: Date; threshold: number } | null;
  holderPausedAt: Date | null;
  mine: MyObjection[];
  toHandle: ObjectionToHandle[];
  holderNames: Map<string, string>;
  formatDate: (d: Date) => string;
}) {
  const myOpen = mine.filter((o) => o.status === "open");
  return (
    <>
      {round && (
        <div className="mt-4">
          <Banner tone="warning">
            An endorsement round is open on this task because of concerns raised about its holders. It closes {formatDate(round.closesAt)};
            whoever holds the task keeps it, and what it grants, until then.
          </Banner>
        </div>
      )}
      {holderPausedAt && (
        <div className="mt-4">
          <Banner tone="danger">
            What this task grants you has been paused since {formatDate(holderPausedAt)} while a concern is looked into. You keep the task.
            Talk to whoever is handling it.
          </Banner>
        </div>
      )}
      {myOpen.length > 0 && (
        <ul className="mt-4 flex flex-col gap-1.5 text-[length:var(--text-meta)] text-[var(--text-muted)]">
          {myOpen.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center gap-2">
              <Tag tone="neutral">{o.kind === "work" ? "concern about the work" : "concern about conduct"}</Tag>
              <span>
                You raised one about {holderNames.get(o.holderMemberId) ?? "a holder"} ({o.routedTo === "round" ? "counts toward an endorsement round" : "with the people who handle it"}).
              </span>
              <form action={withdrawObjectionAction}>
                <input type="hidden" name="taskId" value={taskId} />
                <input type="hidden" name="objectionId" value={o.id} />
                <button type="submit" className="text-[var(--accent-1)] hover:underline">
                  Withdraw
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
      {toHandle.length > 0 && (
        <section className="mt-6">
          <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">Concerns you are handling</h2>
          <div className="mt-2 flex flex-col gap-3">
            {toHandle.map((o) =>
              o.liftOnly ? (
                <div key={o.id} className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-3">
                  <p className="text-[length:var(--text-body)] text-[var(--text)]">
                    {o.holderName}&rsquo;s grants on this task are paused while a concern is looked into. As an admin you can lift the pause at any time; it also lifts by itself after the community&rsquo;s limit.
                  </p>
                  <form action={resumeHolderGrantsAction} className="mt-2">
                    <input type="hidden" name="taskId" value={taskId} />
                    <input type="hidden" name="objectionId" value={o.id} />
                    <button type="submit" className={BUTTON_SECONDARY}>
                      Resume their grants
                    </button>
                  </form>
                </div>
              ) : (
              <div key={o.id} className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-3">
                <p className="text-[length:var(--text-body)] text-[var(--text)]">
                  About {o.holderName}, raised by {o.raisedByName} ({o.routedTo === "conflict_team" ? "conflict team" : o.routedTo === "mediation" ? "mediation body" : "admins"}):
                </p>
                <p className="mt-1 text-[length:var(--text-body)] text-[var(--text)]">{o.reason}</p>
                {o.paused ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Tag tone="danger">grants paused</Tag>
                    {o.pausedReason && <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">{o.pausedReason}</span>}
                    <form action={resumeHolderGrantsAction}>
                      <input type="hidden" name="taskId" value={taskId} />
                      <input type="hidden" name="objectionId" value={o.id} />
                      <button type="submit" className={BUTTON_SECONDARY}>
                        Resume their grants
                      </button>
                    </form>
                  </div>
                ) : (
                  <form action={pauseHolderGrantsAction} className="mt-2 flex flex-wrap gap-2">
                    <input type="hidden" name="taskId" value={taskId} />
                    <input type="hidden" name="objectionId" value={o.id} />
                    <input type="text" name="reason" required placeholder="Why pause (they keep the task)" className={INPUT} />
                    <button type="submit" className={BUTTON_PRIMARY}>
                      Pause {o.holderName}&rsquo;s grants
                    </button>
                  </form>
                )}
                {o.routedTo === "conflict_team" ? (
                  <p className="mt-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                    Settle it by marking its conflict report resolved, on the conflict reports page; that also lifts the pause.
                  </p>
                ) : (
                  <form action={resolveObjectionAction} className="mt-2 flex flex-wrap gap-2">
                    <input type="hidden" name="taskId" value={taskId} />
                    <input type="hidden" name="objectionId" value={o.id} />
                    <input type="text" name="note" required placeholder="How it was settled" className={INPUT} />
                    <button type="submit" className={BUTTON_SECONDARY}>
                      Mark settled
                    </button>
                  </form>
                )}
              </div>
              ),
            )}
          </div>
        </section>
      )}
    </>
  );
}
