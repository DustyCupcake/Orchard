import Link from "next/link";
import { notFound } from "next/navigation";
import { ContentEditor } from "@/components/content/ContentEditor";
import { ImageField, PhotoList } from "@/components/public-site/ImageControls";
import { FaqList, LinkList } from "@/components/public-site/ListControls";
import { SiteForm } from "@/components/public-site/SiteForm";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import FlashBanner from "@/components/ui/FlashBanner";
import { Field } from "@/components/ui/Form";
import { BUTTON_DESTRUCTIVE, INPUT } from "@/components/ui/kit";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import Section from "@/components/ui/Section";
import { LIMITS, SITE_SECTIONS, siteFileIds, type SiteContent, type SiteSectionKey } from "@/lib/public-site/document";
import { purgePhotoAction, saveSectionAction } from "../../actions";
import { loadSiteEditor, VOICE_HREF } from "../../context";

export const dynamic = "force-dynamic";

// One home section of the public site, on its own screen
// (docs/plans/public-site-plan.md §9; docs/ui-guidelines.md §4: a form with
// more than a few fields and a preview gets its own route). Saving changes the
// draft only.

export default async function EditSiteSectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ section: string }>;
  searchParams: Promise<{ error?: string; notice?: string; purged?: string }>;
}) {
  const { section } = await params;
  const { error, notice, purged } = await searchParams;
  const meta = SITE_SECTIONS.find((s) => s.key === section);
  if (!meta) notFound();
  const { communityName, terms, view, draft } = await loadSiteEditor();
  const key = meta.key;
  const value = draft[key];
  const editable = view.mayDraft;

  return (
    <Page width="form">
      <PageHeader title={meta.label} description={meta.hint} back={{ href: VOICE_HREF, label: "Public site" }} />
      <FlashBanner error={error} notice={notice} />

      <SiteForm key={purged ?? ""} action={saveSectionAction.bind(null, key)} revision={view.revision} cancelHref={VOICE_HREF} submitLabel="Save to the draft">
        <fieldset disabled={!editable} className="flex min-w-0 flex-col gap-5">
          <label className="flex items-center gap-2 text-[length:var(--text-body)] text-[var(--text)]">
            <input type="checkbox" name="shown" defaultChecked={!value.hidden} />
            Show this section on the site
            <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">(hiding it keeps what is in it)</span>
          </label>
          <SectionFields section={key} draft={draft} communityName={communityName} terms={terms} />
        </fieldset>
      </SiteForm>

      <p className="mt-6 text-[length:var(--text-meta)] text-[var(--text-muted)]">
        <Link href={`/public-site/preview#${anchorFor(key)}`} className="text-[var(--accent-1)] underline">
          See the whole page as it is drafted
        </Link>
        {" "}(after saving).
      </p>

      {key === "photos" && view.mayPublish && siteFileIds(draft).length > 0 && (
        <div className="mt-10">
          <Section
            title="Remove a photo for consent"
            description="If somebody in a photo no longer wants it public, remove it from the draft, from every published version and from the server. This can't be undone."
          >
            <ul className="flex flex-col gap-2">
              {siteFileIds(draft).map((id) => (
                <li key={id} className="flex items-center gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/files/${id}/full`} alt="" className="h-14 w-20 rounded-[var(--radius-sm)] object-cover" />
                  <span className="flex-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">{describeUse(draft, id)}</span>
                  <ConfirmDialog
                    trigger="Remove everywhere"
                    triggerClassName={BUTTON_DESTRUCTIVE}
                    title="Remove this photo everywhere?"
                    confirmLabel="Remove the photo"
                    action={purgePhotoAction}
                    fields={{ fileId: id, back: "photos" }}
                  >
                    It leaves the draft and every version, including the one that is published, and the file is deleted. Restoring
                    an old version won&apos;t bring it back. This can&apos;t be undone.
                  </ConfirmDialog>
                </li>
              ))}
            </ul>
          </Section>
        </div>
      )}
    </Page>
  );
}

function SectionFields({
  section,
  draft,
  communityName,
  terms,
}: {
  section: SiteSectionKey;
  draft: SiteContent;
  communityName: string;
  terms: Record<string, string>;
}) {
  const sample = { community: communityName };
  switch (section) {
    case "intro":
      return (
        <>
          <Field id="title" label="Title" hint={`Leave it empty to use the community's name, “${communityName}”.`} optional>
            <input name="title" defaultValue={draft.intro.title} className={INPUT} maxLength={LIMITS.lineChars} />
          </Field>
          <Field id="tagline" label="A line about the community" optional>
            <input name="tagline" defaultValue={draft.intro.tagline} className={INPUT} maxLength={LIMITS.lineChars} />
          </Field>
          <ImageField name="coverImageId" label="Cover photo" initialId={draft.intro.coverImageId} />
        </>
      );
    case "about":
      return (
        <>
          <ContentEditor field="site.section" name="text" label="Text" defaultValue={draft.about.text} rows={10} faces={["web"]} sampleValues={sample} terms={terms} />
          <ImageField name="imageId" label="Photo" initialId={draft.about.imageId} />
        </>
      );
    case "photos":
      return <PhotoList initial={draft.photos.items} max={LIMITS.photos} />;
    case "faq":
      return <FaqList initial={draft.faq.items} max={LIMITS.faq} communityName={communityName} terms={terms} />;
    case "getInvolved":
      return (
        <>
          <ContentEditor
            field="site.section"
            name="text"
            label="Text"
            hint="Shown above the open ways to apply, which the site lists by itself."
            defaultValue={draft.getInvolved.text}
            rows={6}
            faces={["web"]}
            sampleValues={sample} terms={terms}
          />
          <ContentEditor
            field="site.section"
            name="closedText"
            label="While applications are closed"
            hint="Shown instead of the list when nothing is open. The site adds a link to get in touch."
            defaultValue={draft.getInvolved.closedText}
            rows={4}
            faces={["web"]}
            sampleValues={sample} terms={terms}
          />
        </>
      );
    case "contact":
      return (
        <>
          <ContentEditor field="site.section" name="text" label="Text" defaultValue={draft.contact.text} rows={5} faces={["web"]} sampleValues={sample} terms={terms} />
          <div className="flex flex-col gap-2">
            <span className="text-[length:var(--text-body)] font-medium text-[var(--text)]">
              Other places online <span className="font-normal text-[var(--text-muted)]">(optional, up to {LIMITS.links})</span>
            </span>
            <LinkList initial={draft.contact.links} max={LIMITS.links} />
          </div>
        </>
      );
  }
}

function anchorFor(section: SiteSectionKey) {
  return { intro: "top", about: "about", photos: "photos", faq: "questions", getInvolved: "get-involved", contact: "contact" }[section];
}

function describeUse(draft: SiteContent, id: string) {
  if (draft.intro.coverImageId === id) return "The cover photo";
  if (draft.about.imageId === id) return "The About photo";
  const photo = draft.photos.items.find((p) => p.fileId === id);
  return photo ? photo.alt || "A photo" : "A photo";
}
