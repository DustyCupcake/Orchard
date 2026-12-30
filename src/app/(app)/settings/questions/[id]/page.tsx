import { notFound } from "next/navigation";
import { listProfileQuestions } from "@/lib/profile-questions";
import { listSensitiveFieldAccessRules } from "@/lib/sensitive-data";
import { listTiers } from "@/lib/settings";
import { listTasks } from "@/lib/tasks";
import { toEditableFieldShape } from "@/lib/field-shape";
import { getViewerClock } from "@/lib/view-clock";
import CloseDialogWhenDone from "@/components/ui/CloseDialogWhenDone";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { Fieldset } from "@/components/ui/Form";
import Modal from "@/components/ui/Modal";
import Section from "@/components/ui/Section";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { BUTTON_GHOST, BUTTON_PRIMARY, BUTTON_SECONDARY, CheckField } from "@/components/ui/kit";
import {
  archiveProfileQuestionAction,
  createSensitiveFieldAccessRuleAction,
  deleteSensitiveFieldAccessRuleAction,
  unarchiveProfileQuestionAction,
  updateProfileQuestionAction,
} from "../../actions";
import AudiencePickers from "../../AudiencePickers";
import ProfileQuestionEditor from "../../ProfileQuestionEditor";
import { EmergencyToggle, IndicatorToggle } from "../../QuestionToggles";
import ScreenForm from "@/components/ui/ScreenForm";
import { audienceLine, ruleRoute } from "../../question-audience";
import { loadSettingsScreen, settingsHref, SettingsScreen } from "../../screen";
import { TextField } from "../../ui";

export const dynamic = "force-dynamic";

export default async function EditQuestionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const [{ id }, { error, notice }] = await Promise.all([params, searchParams]);
  const { viewing, authorized } = await loadSettingsScreen();
  const [questions, allRules, tiers, tasks, clock] = await Promise.all([
    listProfileQuestions(viewing, { includeArchived: true }),
    listSensitiveFieldAccessRules(viewing),
    listTiers(viewing),
    listTasks(viewing),
    getViewerClock(),
  ]);
  const q = questions.find((x) => x.id === id);
  if (!q) notFound();
  const rules = allRules.filter((r) => r.questionId === q.id);
  const maps = {
    ruleTaskNameById: new Map(tasks.map((t) => [t.id, t.title])),
    tierNameById: new Map(tiers.map((t) => [t.id, t.name])),
  };

  return (
    <SettingsScreen
      title={q.label}
      description={`${q.archivedAt ? "Archived. " : ""}${
        q.scope === "once_ever"
          ? "Asked once."
          : q.scope === "per_cycle"
            ? "Asked again for each event."
            : `Asked in the ${q.phaseNameHint} phase.`
      }`}
      tab="profile-privacy"
      anchor="profile-questions"
      width="content"
      authorized={authorized}
      error={error}
      notice={notice}
    >
      <ScreenForm
        action={updateProfileQuestionAction}
        submitLabel="Save question"
        cancelHref={settingsHref("profile-privacy", "profile-questions")}
        readOnly={!authorized}
      >
        <input type="hidden" name="questionId" value={q.id} />
        <ProfileQuestionEditor
          initial={toEditableFieldShape({
            label: q.label,
            helpText: q.helpText,
            responseType: q.responseType,
            options: q.options,
            required: q.required,
            multiline: q.multiline,
            validation: q.validation,
            allowOther: q.allowOther,
            min: q.min,
            max: q.max,
            step: q.step,
          })}
        />
        <Fieldset legend="Asking and answering">
          {q.scope === "phase" && (
            <CheckField label="Feeds the capacity signal" name="feedsCapacitySignal" defaultChecked={q.feedsCapacitySignal} />
          )}
          <CheckField
            label="Also ask during a new member's first-week onboarding"
            name="onboardingSurface"
            defaultChecked={q.surfaces.includes("onboarding")}
          />
          <CheckField label="Allow “I don’t know yet”" name="allowDeferral" defaultChecked={q.allowDeferral} />
          <CheckField label="Allow “prefer not to say”" name="allowPreferNotToSay" defaultChecked={q.allowPreferNotToSay} />
          {q.required && q.allowDeferral && (
            <TextField
              label="Needed by (optional)"
              name="requiredBy"
              type="date"
              defaultValue={q.requiredBy ?? ""}
              hint={
                q.requiredBy
                  ? `After ${clock.date(q.requiredBy)}, anyone who answered “I don’t know yet” counts as still owing an answer.`
                  : "After this date, “I don’t know yet” stops counting as an answer."
              }
            />
          )}
        </Fieldset>
        <Fieldset
          legend="Where answers are shown"
          description={
            q.sensitive
              ? "This question is restricted, and that can't be changed: un-restricting it would make every answer so far readable by the whole community. If it was filed wrongly, archive it and add it again."
              : "This question is readable by the whole community, and that can't be changed. To restrict it, archive it and add it again with an audience."
          }
        >
          <IndicatorToggle question={q} />
          {q.sensitive && <EmergencyToggle question={q} />}
        </Fieldset>
      </ScreenForm>

      {q.sensitive && (
        <Section title="Who can read this" description={audienceLine(q, rules, maps)}>
          <div className="flex flex-col gap-2">
            {rules.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-3 text-[length:var(--text-body)] text-[var(--text)]">
                <span>Readable by {ruleRoute(r, maps)}</span>
                {authorized && (
                  <ConfirmDialog
                    trigger="Remove"
                    triggerClassName={BUTTON_GHOST}
                    title="Remove this group?"
                    confirmLabel="Remove group"
                    action={deleteSensitiveFieldAccessRuleAction}
                    fields={{ ruleId: r.id, questionId: q.id }}
                  >
                    They stop being able to read the answers.
                    {rules.length === 1 && " It is the last group, so only the person who answered can read theirs."}
                  </ConfirmDialog>
                )}
              </div>
            ))}
            {authorized && (
              <Modal
                trigger="Add a group"
                triggerClassName={`${BUTTON_SECONDARY} w-fit`}
                title="Add a group that can read this"
                description="It reaches answers given from now on. Everyone who already answered is asked whether to share theirs, and until they say yes it stays with the audience that had it."
              >
                <form action={createSensitiveFieldAccessRuleAction} className="flex flex-col gap-4">
                  <CloseDialogWhenDone />
                  <input type="hidden" name="questionId" value={q.id} />
                  <p className="text-[length:var(--text-body)] text-[var(--text)]">Pick exactly one:</p>
                  <AudiencePickers tiers={tiers} communityTasks={tasks.map((t) => ({ id: t.id, title: t.title }))} />
                  <SubmitButton className={`${BUTTON_PRIMARY} w-fit`}>Add this group</SubmitButton>
                </form>
              </Modal>
            )}
          </div>
        </Section>
      )}

      {authorized && (
        <Section
          title={q.archivedAt ? "Bring it back" : "Archive"}
          description={
            q.archivedAt
              ? "It is asked again, and its past answers are still here."
              : "It stops being asked. The question and its past answers are kept, and you can bring it back."
          }
        >
          <form action={q.archivedAt ? unarchiveProfileQuestionAction : archiveProfileQuestionAction}>
            <input type="hidden" name="questionId" value={q.id} />
            <SubmitButton className={BUTTON_SECONDARY}>{q.archivedAt ? "Unarchive" : "Archive"}</SubmitButton>
          </form>
        </Section>
      )}
    </SettingsScreen>
  );
}
