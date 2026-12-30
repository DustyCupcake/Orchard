import CloseDialogWhenDone from "@/components/ui/CloseDialogWhenDone";
import { Field } from "@/components/ui/Form";
import Modal from "@/components/ui/Modal";
import { SubmitButton } from "@/components/ui/SubmitButton";
import type { profileQuestion as profileQuestionTable } from "@/db/schema";
import { KITCHEN_SIGNALS, type KitchenSignal } from "@/db/schema";
import { kitchenSignalBlocker } from "@/lib/profile-questions/questions";
import { BUTTON_GHOST, BUTTON_PRIMARY, BUTTON_SECONDARY, SELECT, Tag } from "@/components/ui/kit";
import SelectField from "@/components/ui/SelectField";
import { SettingsPanel } from "./ui";
import { addKitchenStarterQuestionAction, setKitchenSignalAction } from "./actions";
import { answerShapeLabel, kitchenPanelSummary } from "./kitchen-copy";

type Question = typeof profileQuestionTable.$inferSelect;

// What each signal means to a cook, in the words the Kitchen will use. They
// are asked separately because the kitchen does something different with each,
// and this is the one place an Admin decides which question is which — see
// docs/plans/archive/kitchen-redesign-plan.md D2/D3. Diet, like dislike, is
// counted rather than named.
const COPY: Record<KitchenSignal, { title: string; what: string }> = {
  allergy: {
    title: "Allergies",
    what: "What a cook has to keep safe. Shown in red and by name, and checked against each dish's allergen flags.",
  },
  intolerance: {
    title: "Intolerances",
    what: "Makes someone unwell but isn't dangerous. Shown in amber and by name, and checked where a dish can declare it (lactose, gluten).",
  },
  dislike: {
    title: "Dislikes",
    what: "Foods people would rather avoid. Counted, never named — menu input, not a safety check.",
  },
  diet: {
    title: "Diet",
    what: "Veggie, vegan or omni. Counted, never named — menu input, not a safety check.",
  },
};

/** How many of the kitchen signals have no live question wired to
 *  them. Shared with the Modules tab, which prompts when this is non-zero. */
export function unwiredKitchenSignals(questions: Question[]): KitchenSignal[] {
  return KITCHEN_SIGNALS.filter((s) => !questions.some((q) => q.kitchenSignal === s && !q.archivedAt));
}

/**
 * The Kitchen's dietary questions, one row each: which question is
 * wired, or a one-click add of the starter question, or pick one you
 * already have.
 *
 * Shown only while the Kitchen module is on. Wiring grants no access and
 * widens nobody's audience — it names which answers the kitchen interprets,
 * and the kitchen still reads them only through the question's own audience
 * and each member's consent — so there is no consent step here.
 */
export default function KitchenQuestionsPanel({ questions }: { questions: Question[] }) {
  const live = questions.filter((q) => !q.archivedAt);
  const unwired = unwiredKitchenSignals(questions);

  return (
    <div id="kitchen-questions" className="scroll-mt-6">
      <SettingsPanel
        title="Kitchen questions"
        description={kitchenPanelSummary(unwired.length)}
      >
        {KITCHEN_SIGNALS.map((signal) => {
          const wired = live.find((q) => q.kitchenSignal === signal) ?? null;
          // Anything that could carry this signal and isn't already carrying
          // another one. The rules are the library's, so this list can't
          // offer a question the action would then refuse.
          const eligible = live.filter(
            (q) => q.id !== wired?.id && !q.kitchenSignal && kitchenSignalBlocker(signal, q) === null,
          );
          return (
            <div
              key={signal}
              className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[length:var(--text-body)] font-medium text-[var(--text)]">
                  {COPY[signal].title}
                </span>
                {wired ? <Tag tone="success">set up</Tag> : <Tag tone="warning">not set up</Tag>}
              </div>
              <p className="max-w-[640px] text-[length:var(--text-meta)] leading-relaxed text-[var(--text-muted)]">
                {COPY[signal].what}
              </p>

              {wired ? (
                <>
                  <p className="text-[length:var(--text-body)] text-[var(--text)]">
                    Answers to <strong>{wired.label}</strong>{" "}
                    <span className="text-[var(--text-muted)]">
                      ({wired.sensitive ? "restricted" : "public"},{" "}
                      {answerShapeLabel(wired.responseType)})
                    </span>
                  </p>
                  {wired.responseType === "text" && signal !== "dislike" && (
                    <p className="text-[length:var(--text-meta)] leading-relaxed text-[var(--text-muted)]">
                      This is a written answer. The kitchen will show it as written but can&rsquo;t check it against
                      a menu. Add the starter question for ticks the kitchen can check, then move this over to it
                      below.
                    </p>
                  )}
                </>
              ) : null}

              <div className="flex flex-wrap items-end gap-2">
                {!wired && (
                  <form action={addKitchenStarterQuestionAction}>
                    <input type="hidden" name="signal" value={signal} />
                    <button type="submit" className={BUTTON_PRIMARY}>
                      Add the starter question
                    </button>
                  </form>
                )}
                {eligible.length > 0 && (
                  <Modal
                    trigger={wired ? "Use a different question" : "Use one you already have"}
                    triggerClassName={BUTTON_SECONDARY}
                    title={COPY[signal].title}
                    description="Choose which question's answers the kitchen reads for this."
                  >
                    <form action={setKitchenSignalAction} className="flex flex-col gap-4">
                      <CloseDialogWhenDone />
                      <input type="hidden" name="signal" value={signal} />
                      <Field id={`kitchen-${signal}`} label="Question">
                        <SelectField name="questionId" className={SELECT} required>
                          <option value="" disabled>
                            Choose…
                          </option>
                          {eligible.map((q) => (
                            <option key={q.id} value={q.id}>
                              {q.label}
                            </option>
                          ))}
                        </SelectField>
                      </Field>
                      <SubmitButton className={`${BUTTON_PRIMARY} w-fit`}>Use this one</SubmitButton>
                    </form>
                  </Modal>
                )}
                {wired && (
                  <form action={setKitchenSignalAction}>
                    <input type="hidden" name="signal" value={signal} />
                    <input type="hidden" name="clear" value="1" />
                    <button type="submit" className={BUTTON_GHOST}>
                      Stop using it
                    </button>
                  </form>
                )}
              </div>
            </div>
          );
        })}
      </SettingsPanel>
    </div>
  );
}
