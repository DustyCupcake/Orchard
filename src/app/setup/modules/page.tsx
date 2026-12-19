import { BUTTON_PRIMARY, CheckField } from "@/components/ui/kit";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { MODULE_DEFINITIONS } from "@/lib/modules";
import SetupFrame from "../SetupFrame";
import { loadSetup, SAVED_MESSAGES } from "../context";
import { saveModulesAction } from "../actions";

export const dynamic = "force-dynamic";

const MODULE_HINTS: Record<string, string> = {
  budget: "Proposals, funding and money moving between members. Needs someone trusted to own it.",
  event_scheduling: "A programme for each event: proposals, a schedule and publishing.",
  shifts: "Rotas with sign-ups and shift managers.",
  recruitment: "Applications, invites and how new members are admitted.",
  spatial_planning: "Zones and maps for the site.",
  kitchen: "Menus, recipes and food constraints.",
  public_site: "A website at the community's own address, to present itself before people apply.",
};

export default async function SetupModulesPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const { community, setup } = await loadSetup();
  const { error, saved } = await searchParams;

  return (
    <SetupFrame
      setup={setup}
      current="modules"
      communityName={community.name}
      title="What you use"
      intro={
        <p>
          Each of these is a whole area of the app. Leave out what you do not need yet: switching something on later is one click in
          Settings, and nothing is lost when you switch it off. Turning one on is what offers it an owner on the next step.
        </p>
      }
      saved={saved ? SAVED_MESSAGES[saved] ?? null : null}
      error={error ?? null}
    >
      <form action={saveModulesAction} className="flex flex-col gap-5">
        <fieldset className="flex flex-col gap-4">
          <legend className="sr-only">Modules to switch on</legend>
          {MODULE_DEFINITIONS.map((m) => (
            <div key={m.key} className="flex flex-col gap-1">
              <CheckField label={m.label} name="modulesEnabled" value={m.key} defaultChecked={community.modulesEnabled.includes(m.key)} />
              <p className="pl-6 text-[length:var(--text-micro)] text-[var(--text-muted)]">{MODULE_HINTS[m.key]}</p>
            </div>
          ))}
        </fieldset>
        <div>
          <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Saving…">
            Save and continue
          </SubmitButton>
        </div>
      </form>
    </SetupFrame>
  );
}
