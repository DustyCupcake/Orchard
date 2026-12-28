import { SiteForm } from "@/components/public-site/SiteForm";
import { Field } from "@/components/ui/Form";
import { INPUT } from "@/components/ui/kit";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { TERMS } from "@/lib/content/placeholders";
import { LIMITS } from "@/lib/voice/document";
import { saveVoiceAction } from "../actions";
import { loadVoiceEditor, VOICE_HREF } from "../context";

export const dynamic = "force-dynamic";

// The community's own words (community-voice plan §3.5): what it calls the
// things the platform names. Written as {term.<key>} in anything written, so
// changing a word here changes everything that says it.
export default async function VoiceWordsPage() {
  const { view, draft } = await loadVoiceEditor();

  return (
    <Page width="form">
      <PageHeader
        title="The community's words"
        description="What your community calls these things. Anything written with {term.interview} and the like uses your word, on the public site and in emails."
        back={{ href: VOICE_HREF, label: "Voice" }}
      />
      <SiteForm action={saveVoiceAction.bind(null, "words")} revision={view.revision} cancelHref={VOICE_HREF} submitLabel="Save to the draft" savedMessage="Saved to the draft. It takes effect when someone publishes it.">
        {[...TERMS.values()].map((t) => (
          <Field key={t.key} id={`word.${t.key}`} label={`Your word for ${t.meaning}`} hint={`Written {term.${t.key}}. The standard word is “${t.default}”.`}>
            <input name={`word.${t.key}`} defaultValue={draft.words[t.key] ?? t.default} maxLength={LIMITS.wordChars} required className={INPUT} />
          </Field>
        ))}
      </SiteForm>
    </Page>
  );
}
