import { SiteForm } from "@/components/public-site/SiteForm";
import { Field } from "@/components/ui/Form";
import { INPUT } from "@/components/ui/kit";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { isMailConfigured } from "@/lib/mailer";
import { LIMITS } from "@/lib/voice/document";
import { saveVoiceAction } from "../actions";
import { loadVoiceEditor, VOICE_HREF } from "../context";

export const dynamic = "force-dynamic";

// How the community speaks in email (community-voice plan §3.6). The sender
// name is used on every email as soon as it is published; the signature,
// contact line and reply-to are kept here now and used by the emails once
// they move onto the shared wording (step E1).
export default async function VoiceSenderPage() {
  const { community, view, draft } = await loadVoiceEditor();
  const address = (process.env.SMTP_FROM ?? "").match(/<(.+)>/)?.[1] ?? process.env.SMTP_FROM ?? "the installation's address";

  return (
    <Page width="form">
      <PageHeader
        title="Sender and contact"
        description="Who the community's emails come from, how they sign off, and how to reach a person."
        back={{ href: VOICE_HREF, label: "Voice" }}
      />
      <SiteForm action={saveVoiceAction.bind(null, "sender")} revision={view.revision} cancelHref={VOICE_HREF} submitLabel="Save to the draft">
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
        <Field id="replyTo" label="Replies go to" optional hint="Only if replies should go somewhere you won't publish. Used by emails from a later update.">
          <input name="replyTo" type="email" defaultValue={draft.replyTo} maxLength={LIMITS.addressChars} className={INPUT} />
        </Field>
        <Field id="signature" label="Signature" optional hint={`One line under an email, like “— ${community.name}”. Used by emails from a later update.`}>
          <input name="signature" defaultValue={draft.signature} maxLength={LIMITS.lineChars} className={INPUT} />
        </Field>
        <Field
          id="contactLine"
          label="How to reach a person"
          optional
          hint="One line at the foot of every email, like “Questions? Ask the welcome team on the dashboard.” Used by emails from a later update."
        >
          <input name="contactLine" defaultValue={draft.contactLine} maxLength={LIMITS.lineChars} className={INPUT} />
        </Field>
      </SiteForm>
    </Page>
  );
}
