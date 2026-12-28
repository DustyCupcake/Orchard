import { redirect } from "next/navigation";
import FlashBanner from "@/components/ui/FlashBanner";
import { Field, FormActions } from "@/components/ui/Form";
import { Banner, BUTTON_PRIMARY, INPUT } from "@/components/ui/kit";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { VoiceSample } from "@/components/voice/VoiceSample";
import { getPublishedContent, sameContent } from "@/lib/content-documents";
import { VOICE_DOCUMENT, VOICE_FIELDS, type VoiceContent } from "@/lib/voice/document";
import { describeInfoLink } from "@/lib/public-site/info-page";
import { publishVoiceAction } from "../actions";
import { loadVoiceEditor, VOICE_HREF } from "../context";

export const dynamic = "force-dynamic";

// Publishing the look and voice (community-voice plan §3.10). It publishes
// the revision shown here, so a change made while this page was open is
// refused rather than published unseen.
export default async function PublishVoicePage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const { viewing, community, view, draft } = await loadVoiceEditor();
  if (!view.mayPublish) redirect(VOICE_HREF);
  const live = ((await getPublishedContent(viewing.communityId, VOICE_DOCUMENT)) ??
    (await VOICE_DOCUMENT.inEffect!(viewing.communityId))) as unknown as VoiceContent;
  const parts = VOICE_FIELDS.filter((f) => !sameContent(draft[f], live[f])).map((f) => VOICE_DOCUMENT.fields[f].label);
  const infoPage = await describeInfoLink(viewing, draft.interviewInfoLink);
  const sender = draft.senderName.trim() || community.name;

  return (
    <Page width="form">
      <PageHeader
        title="Publish the look and voice"
        description={view.live ? `Version ${view.live.number} is in effect now.` : "Nothing has been published yet: what was set under General is in effect."}
        back={{ href: VOICE_HREF, label: "Voice" }}
      />
      <FlashBanner error={error} />

      {!view.changesWaiting ? (
        <Banner tone="success">The draft is what is in effect. There is nothing new to publish.</Banner>
      ) : (
        <>
          <p className="text-[length:var(--text-body)] text-[var(--text)]">
            Changed: <strong>{parts.join(", ")}</strong>.
          </p>
          <ul className="mt-3 list-disc pl-5 text-[length:var(--text-body)] text-[var(--text-muted)]">
            {parts.includes("Sender name") && <li>Every email will come from “{sender}”, from the next one sent.</li>}
            {(parts.includes("Colours") || parts.includes("Logos")) && <li>The app changes colour or logo for everyone at once.</li>}
            {!sameContent(draft.interviewInfoLink, live.interviewInfoLink) && (
              <li>
                {draft.interviewInfoLink
                  ? `Interview invitations will link to ${infoPage.text}${infoPage.problem ? `, but not yet: ${infoPage.problem}` : ""}.`
                  : "Interview invitations will no longer link to a page."}
              </li>
            )}
            {(parts.includes("Font") || parts.includes("Button shape") || parts.includes("Contact address")) && (
              <li>The public site shows the new look and contact address once it is live.</li>
            )}
          </ul>
          <div className="mt-5">
            <VoiceSample voice={draft} />
          </div>

          {view.problems.length > 0 ? (
            <div className="mt-6">
              <Banner tone="danger">
                <p>The draft can&apos;t be published until these are fixed:</p>
                <ul className="mt-2 list-disc pl-5">
                  {view.problems.map((p, i) => (
                    <li key={i}>
                      {p.label}: {p.message}
                    </li>
                  ))}
                </ul>
              </Banner>
            </div>
          ) : (
            <form action={publishVoiceAction} className="mt-6 flex flex-col gap-5">
              <input type="hidden" name="revision" value={view.revision} />
              <Field id="note" label="What changed" hint="For the versions list and the settings history." optional>
                <input name="note" className={INPUT} maxLength={500} />
              </Field>
              <FormActions cancelHref={VOICE_HREF}>
                <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Publishing…">
                  Publish
                </SubmitButton>
              </FormActions>
            </form>
          )}
        </>
      )}
    </Page>
  );
}
