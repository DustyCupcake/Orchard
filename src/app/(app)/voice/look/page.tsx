import { ImageField } from "@/components/public-site/ImageControls";
import { SiteForm } from "@/components/public-site/SiteForm";
import { ColourField } from "@/components/voice/ColourField";
import { VoiceSample } from "@/components/voice/VoiceSample";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { BUTTON_SHAPES, DEFAULT_ACCENTS, FONTS } from "@/lib/voice/document";
import { saveVoiceAction } from "../actions";
import { loadVoiceEditor, VOICE_HREF } from "../context";

export const dynamic = "force-dynamic";

// The look (community-voice plan §3.4): the two colours and the logos moved
// here from General, plus the font and button shape the public site (and
// later the emails) wear. Saving changes the draft; publishing puts it into
// effect across the app.
export default async function VoiceLookPage() {
  const { view, draft } = await loadVoiceEditor();

  return (
    <Page width="form">
      <PageHeader
        title="Look"
        description="Colours and logos are used across the app, and with the font and button shape on the public site."
        back={{ href: VOICE_HREF, label: "Voice" }}
      />
      <SiteForm action={saveVoiceAction.bind(null, "look")} revision={view.revision} cancelHref={VOICE_HREF} submitLabel="Save to the draft">
        <fieldset className="flex min-w-0 flex-col gap-6">
          <legend className="sr-only">Colours</legend>
          <div className="grid gap-5 sm:grid-cols-2">
            <ColourField name="primary" label="Main colour" initial={draft.colours.primary} standard={DEFAULT_ACCENTS.primary} />
            <ColourField name="secondary" label="Second colour" initial={draft.colours.secondary} standard={DEFAULT_ACCENTS.secondary} />
          </div>
        </fieldset>

        <fieldset className="flex min-w-0 flex-col gap-5">
          <legend className="sr-only">Logos</legend>
          <ImageField
            name="logoLight"
            label="Logo on a light background"
            initialId={draft.logos.light}
            purpose="voice"
            fit="contain"
            hint="Shown in place of the community's name. Without a dark one, this is used on both."
          />
          <ImageField
            name="logoDark"
            label="Logo on a dark background"
            initialId={draft.logos.dark}
            purpose="voice"
            fit="contain"
            hint="For dark mode. Without a light one, this is used on both."
          />
        </fieldset>

        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="text-[length:var(--text-body)] font-medium text-[var(--text)]">Font on the public site</legend>
          {FONTS.map((f) => (
            <label key={f.key} className="flex items-center gap-2 text-[length:var(--text-body)] text-[var(--text)]">
              <input type="radio" name="font" value={f.key} defaultChecked={draft.font === f.key} />
              <span style={{ fontFamily: f.stack }}>{f.label}</span>
            </label>
          ))}
        </fieldset>

        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="text-[length:var(--text-body)] font-medium text-[var(--text)]">Buttons on the public site</legend>
          {BUTTON_SHAPES.map((b) => (
            <label key={b.key} className="flex items-center gap-3 text-[length:var(--text-body)] text-[var(--text)]">
              <input type="radio" name="buttonShape" value={b.key} defaultChecked={draft.buttonShape === b.key} />
              <span
                className="inline-block bg-[var(--accent-1)] px-3 py-1 text-[length:var(--text-meta)] text-[var(--accent-1-fg)]"
                style={{ borderRadius: b.radius }}
              >
                {b.label}
              </span>
            </label>
          ))}
        </fieldset>
      </SiteForm>

      <div className="mt-10">
        <h2 className="mb-2 text-[length:var(--text-meta)] font-medium text-[var(--text-muted)]">The saved draft, as the public site will wear it</h2>
        <VoiceSample voice={draft} />
      </div>
    </Page>
  );
}
