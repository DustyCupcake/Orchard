import { redirect } from "next/navigation";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import FlashBanner from "@/components/ui/FlashBanner";
import { Field, FormActions } from "@/components/ui/Form";
import { Banner, BUTTON_PRIMARY, BUTTON_SECONDARY, INPUT } from "@/components/ui/kit";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import Section from "@/components/ui/Section";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { getSitePrefix } from "@/lib/public-site/prefix";
import { clearOldPrefixesAction, setPrefixAction } from "../actions";
import { loadSiteEditor, VOICE_HREF } from "../context";

export const dynamic = "force-dynamic";

// The extra pages' address prefix (public-site plan §3.2, slice D): for
// whoever may publish the site. The old prefix keeps working as a redirect.
export default async function SitePrefixPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const { error, notice } = await searchParams;
  const { community, view, draft } = await loadSiteEditor();
  if (!view.mayPublish) redirect(`${VOICE_HREF}#public-site`);
  const { prefix, previous, conflicting } = await getSitePrefix(community.id);
  const example = draft.pages[0]?.slug ?? "how-we-work";

  return (
    <Page width="form">
      <PageHeader
        title="The extra pages' address"
        description={`Extra pages live at /${prefix}/<page>, for example /${prefix}/${example}. The first part is the community's to choose.`}
        back={{ href: `${VOICE_HREF}#public-site`, label: "Voice" }}
      />
      <FlashBanner error={error} notice={notice} />
      {conflicting && (
        <div className="mb-5">
          <Banner tone="warning">
            “{prefix}” is now one of the app&apos;s own addresses, so the extra pages can&apos;t be reached until you choose
            another.
          </Banner>
        </div>
      )}
      <form action={setPrefixAction} className="flex flex-col gap-5">
        <Field
          id="prefix"
          label="First part of the address"
          hint="2 to 24 characters: lowercase letters, digits and hyphens, starting with a letter. Not one the app itself uses, such as apply or login. Links to the old address are sent on to the new one."
        >
          <input
            name="prefix"
            defaultValue={prefix}
            className={INPUT}
            pattern="[a-z][a-z0-9\-]{1,23}"
            maxLength={24}
            required
            autoCapitalize="none"
            spellCheck={false}
          />
        </Field>
        <FormActions cancelHref={`${VOICE_HREF}#public-site`}>
          <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Saving…">
            Change the address
          </SubmitButton>
        </FormActions>
      </form>

      {previous.length > 0 && (
        <Section
          id="old-addresses"
          title="Old addresses"
          description="These still send visitors on to the current address, so links people saved keep working."
          action={
            <ConfirmDialog
              trigger="Stop sending them on"
              triggerClassName={BUTTON_SECONDARY}
              title="Stop sending the old addresses on?"
              confirmLabel="Stop sending them on"
              action={clearOldPrefixesAction}
            >
              Links that use {previous.map((p) => `/${p}/`).join(", ")} will stop working. The current address is not affected.
            </ConfirmDialog>
          }
        >
          <ul className="flex flex-col gap-1 text-[length:var(--text-body)] text-[var(--text)]">
            {previous.map((p) => (
              <li key={p}>
                <code>/{p}/…</code> → <code>/{prefix}/…</code>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </Page>
  );
}
