import { SiteForm } from "@/components/public-site/SiteForm";
import { Field } from "@/components/ui/Form";
import { INPUT } from "@/components/ui/kit";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { isMailConfigured } from "@/lib/mailer";
import { listInfoPageChoices } from "@/lib/public-site/info-page";
import { LIMITS } from "@/lib/voice/document";
import { saveVoiceAction } from "../actions";
import { loadVoiceEditor, VOICE_HREF } from "../context";
import { InfoPagePicker } from "./InfoPagePicker";

export const dynamic = "force-dynamic";

// How the community speaks in email (community-voice plan §3.6): who every
// email comes from, where replies go, the sign-off and the footer's contact
// line, all used as soon as they are published; and the page the interview
// invitation points to (§6).
export default async function VoiceSenderPage() {
  const { viewing, community, view, draft } = await loadVoiceEditor();
  const infoPages = await listInfoPageChoices(viewing, draft.interviewInfoLink);
  const address = (process.env.SMTP_FROM ?? "").match(/<(.+)>/)?.[1] ?? process.env.SMTP_FROM ?? "the installation's address";

  return (
    <Page width="form">
      <PageHeader
        title="Sender and contact"
        description="Who the community's emails come from, how they sign off, and how to reach a person."
        back={{ href: VOICE_HREF, label: "Voice" }}
      />
      <SiteForm action={saveVoiceAction.bind(null, "sender")} revision={view.revision} cancelHref={VOICE_HREF} submitLabel="Save to the draft" savedMessage="Saved to the draft. It takes effect when someone publishes it.">
        <Field
          id="senderName"
          label="Emails come from"
          optional
          hint={`Leave it empty to use the community's name, “${community.name}”. The address stays ${address}${isMailConfigured() ? "" : " (mail isn't set up on this installation yet)"}.`}
        >
          <input name="senderName" defaultValue={draft.senderName} maxLength={LIMITS.nameChars} className={INPUT} placeholder={community.name} />
        </Field>
        <Field
          id="contactAddress"
          label="Public contact address"
          optional
          hint="An address anyone may write to. The public site shows it, and replies to emails go there unless you set a reply-to below."
        >
          <input name="contactAddress" type="email" defaultValue={draft.contactAddress} maxLength={LIMITS.addressChars} className={INPUT} />
        </Field>
        <Field id="replyTo" label="Replies go to" optional hint="Only if replies should go somewhere you won't publish. With neither address, emails can't be replied to.">
          <input name="replyTo" type="email" defaultValue={draft.replyTo} maxLength={LIMITS.addressChars} className={INPUT} />
        </Field>
        <Field id="signature" label="Signature" optional hint={`One line under every email. Empty signs “— ${draft.senderName.trim() || community.name}”.`}>
          <input name="signature" defaultValue={draft.signature} maxLength={LIMITS.lineChars} className={INPUT} />
        </Field>
        <Field
          id="contactLine"
          label="How to reach a person"
          optional
          hint="One line at the foot of every email, like “Questions? Ask the welcome team on the dashboard.”"
        >
          <input name="contactLine" defaultValue={draft.contactLine} maxLength={LIMITS.lineChars} className={INPUT} />
        </Field>
        <Field
          id="interviewInfoLink"
          label="Before an interview"
          optional
          hint="A page that helps people about to be interviewed. Their invitation and their own page link to it."
        >
          <InfoPagePicker choices={infoPages} current={draft.interviewInfoLink} maxLength={LIMITS.addressChars * 2} />
        </Field>
        <Field id="interviewInfoNote" label="The line before that link" optional hint="Empty says “Before your interview, this may help:”.">
          <input name="interviewInfoNote" defaultValue={draft.interviewInfoNote} maxLength={LIMITS.lineChars} className={INPUT} />
        </Field>
      </SiteForm>
    </Page>
  );
}
