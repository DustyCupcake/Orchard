import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { branch } from "@/db/schema";
import SelectField from "@/components/ui/SelectField";
import { BUTTON_PRIMARY, CheckField, INPUT } from "@/components/ui/kit";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { listCycles } from "@/lib/cycles";
import SetupFrame from "../SetupFrame";
import { Field, TextInput } from "../fields";
import { loadSetup, SAVED_MESSAGES } from "../context";
import { saveOrganisationAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function SetupOrganisationPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const { current, community, setup } = await loadSetup();
  const { error, saved } = await searchParams;
  const [branches, cycles] = await Promise.all([
    db.select().from(branch).where(and(eq(branch.communityId, community.id), eq(branch.status, "confirmed"))).orderBy(branch.name),
    listCycles(current),
  ]);

  return (
    <SetupFrame
      setup={setup}
      current="organisation"
      communityName={community.name}
      title="How you're organised"
      intro={
        <p>
          Branches are the kinds of work you do (Seed, Fruit, Kitchen). You need at least one, because every task sits in a branch.
          If you run events, the first one is created here too.
        </p>
      }
      saved={saved ? SAVED_MESSAGES[saved] ?? null : null}
      error={error ?? null}
    >
      <form action={saveOrganisationAction} className="flex flex-col gap-6">
        <fieldset className="flex flex-col gap-3">
          <legend className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">Branches</legend>
          {branches.length > 0 ? (
            <ul className="list-disc pl-5 text-[length:var(--text-body)] text-[var(--text)]">
              {branches.map((b) => (
                <li key={b.id}>{b.name}</li>
              ))}
            </ul>
          ) : (
            <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">None yet.</p>
          )}
          {[1, 2, 3].map((n) => (
            <TextInput
              key={n}
              id={`setup-branch-${n}`}
              name="newBranch"
              label={`New branch ${n}${branches.length === 0 && n === 1 ? " (at least one)" : " (optional)"}`}
              hint={n === 1 ? "More can be added in Settings at any time." : undefined}
            />
          ))}
        </fieldset>

        <fieldset className="flex flex-col gap-3">
          <legend className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">Events</legend>
          <input type="hidden" name="cyclesEnabled" value="off" />
          <CheckField
            label="This community runs events"
            name="cyclesEnabled"
            defaultChecked={community.cyclesEnabled}
          />
          <p className="text-[length:var(--text-micro)] text-[var(--text-muted)]">
            Off means one permanent, undated run of everything. On means each event has its own dates, capacity and joining rules.
          </p>
          {cycles.length > 0 ? (
            <p className="text-[length:var(--text-body)] text-[var(--text)]">
              Events so far: {cycles.map((c) => c.name).join(", ")}.
            </p>
          ) : (
            <>
              <TextInput
                id="setup-event-name"
                name="eventName"
                label="First event (only if events are on)"
                hint="For example “Summer 2027”. It starts open straight away."
              />
              <div className="flex flex-wrap gap-4">
                <TextInput id="setup-event-start" name="eventStart" label="Starts (optional)" type="date" />
                <TextInput id="setup-event-end" name="eventEnd" label="Ends (optional)" type="date" />
              </div>
            </>
          )}
        </fieldset>

        <Field
          id="setup-membership"
          label="How people belong"
          hint="Cohort: people join in groups. Rolling: people join whenever. Fixed: membership runs for a set term."
        >
          {(p) => (
            <SelectField {...p} name="membershipModel" defaultValue={community.membershipModel} className={INPUT}>
              <option value="rolling">Rolling</option>
              <option value="cohort">Cohort</option>
              <option value="fixed">Fixed term</option>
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
