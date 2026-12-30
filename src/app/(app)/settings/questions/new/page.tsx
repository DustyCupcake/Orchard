import { listTasks } from "@/lib/tasks";
import { listTiers } from "@/lib/settings";
import { toEditableFieldShape } from "@/lib/field-shape";
import { Fieldset } from "@/components/ui/Form";
import { CheckField } from "@/components/ui/kit";
import { createProfileQuestionAction } from "../../actions";
import AudiencePickers from "../../AudiencePickers";
import ProfileQuestionEditor from "../../ProfileQuestionEditor";
import ScreenForm from "@/components/ui/ScreenForm";
import { loadSettingsScreen, settingsHref, SettingsScreen } from "../../screen";
import { SelectField, TextField } from "../../ui";

export const dynamic = "force-dynamic";

export default async function NewQuestionPage() {
  const { viewing, authorized } = await loadSettingsScreen({ adminOnly: true });
  const [tiers, tasks] = await Promise.all([listTiers(viewing), listTasks(viewing)]);
  return (
    <SettingsScreen
      title="Add a question"
      description="Everyone it applies to is asked, and sees it with their outstanding questions."
      tab="profile-privacy"
      anchor="profile-questions"
      width="content"
      authorized={authorized}
    >
      <ScreenForm
        action={createProfileQuestionAction}
        submitLabel="Add question"
        cancelHref={settingsHref("profile-privacy", "profile-questions")}
      >
        <ProfileQuestionEditor initial={toEditableFieldShape({ label: "", responseType: "text", required: false })} />
        <Fieldset legend="When it's asked">
          <SelectField
            label="Asked"
            name="scope"
            defaultValue="once_ever"
            options={[
              { value: "once_ever", label: "Once ever" },
              { value: "per_cycle", label: "Per event" },
              { value: "phase", label: "Tied to one phase name" },
            ]}
          />
          <TextField label="Phase name" name="phaseNameHint" placeholder="e.g. Build" hint="Only for a question tied to a phase." />
          <CheckField label="Feeds the capacity signal (only for a question tied to a phase)" name="feedsCapacitySignal" />
          <CheckField label="Also ask during a new member's first-week onboarding" name="onboardingSurface" />
        </Fieldset>
        <Fieldset legend="Not answering">
          <CheckField label="Allow “I don’t know yet”" name="allowDeferral" defaultChecked />
          <CheckField label="Allow “prefer not to say”" name="allowPreferNotToSay" />
          <TextField
            label="Needed by (optional)"
            name="requiredBy"
            type="date"
            hint="Only applies if the question is required and allows “I don’t know yet”: after this date, that stops counting as an answer."
          />
        </Fieldset>
        {/* Restricted, with its audience, in the same form: it can't be
            changed once the question exists, so this is the only moment it
            can be set. */}
        <Fieldset
          legend="Who can read the answers"
          description="Restricted or not can't be changed once the question exists. The audience can be widened later, which only reaches answers given from then on unless each person who already answered says yes."
        >
          <CheckField label="Restricted: only the audience below can read it" name="sensitive" />
          <p className="text-[length:var(--text-body)] text-[var(--text)]">If it is restricted, pick exactly one audience:</p>
          <AudiencePickers tiers={tiers} communityTasks={tasks.map((t) => ({ id: t.id, title: t.title }))} />
          <CheckField label="Reachable through Emergency access" name="emergencyAccess" />
          <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
            To show the answers on the community page as a collective figure, add the question first, then edit it. Only
            a public, once-ever question with a countable answer type can be one.
          </p>
        </Fieldset>
      </ScreenForm>
    </SettingsScreen>
  );
}
