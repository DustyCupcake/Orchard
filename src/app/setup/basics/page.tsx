import TimeZoneInput from "@/components/TimeZoneInput";
import SelectField from "@/components/ui/SelectField";
import { BUTTON_PRIMARY, INPUT } from "@/components/ui/kit";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { PLACEHOLDER_COMMUNITY_NAME } from "@/lib/founding-setup";
import SetupFrame from "../SetupFrame";
import { Field, TextInput } from "../fields";
import { loadSetup, SAVED_MESSAGES } from "../context";
import { saveBasicsAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function SetupBasicsPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const { community, setup } = await loadSetup();
  const { error, saved } = await searchParams;
  const needsName = community.name === PLACEHOLDER_COMMUNITY_NAME;

  return (
    <SetupFrame
      setup={setup}
      current="basics"
      communityName={community.name}
      title="The basics"
      intro={<p>What the community is called, the clock its events run on, and how dates read. All of it can be changed later in Settings.</p>}
      saved={saved ? SAVED_MESSAGES[saved] ?? null : null}
      error={error ?? null}
    >
      <form action={saveBasicsAction} className="flex flex-col gap-5">
        <TextInput
          id="setup-name"
          name="name"
          label="Community name"
          defaultValue={community.name}
          required
          hint={needsName ? "It still has the placeholder name. Members see this everywhere." : "Members see this everywhere."}
        />
        <Field
          id="setup-timeZone"
          label="Time zone"
          hint="The clock every event's times are read in: what someone types as 14:00 is shown back as 14:00. Each event can override it. Try something like Europe/London."
        >
          {(p) => <TimeZoneInput {...p} defaultValue={community.timeZone} />}
        </Field>
        <Field
          id="setup-dates"
          label="How dates read by default"
          hint="Anyone can override this for themselves. There is no community language setting yet."
        >
          {(p) => (
            <SelectField {...p} name="defaultDateDisplayMode" defaultValue={community.defaultDateDisplayMode} className={INPUT}>
              <option value="exact">Exact: always the real date</option>
              <option value="period">Period: the weekday, inside an event or phase that lasts a week or less</option>
            </SelectField>
          )}
        </Field>
        <div>
          <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Saving…">
            Save and continue
          </SubmitButton>
        </div>
      </form>
    </SetupFrame>
  );
}
