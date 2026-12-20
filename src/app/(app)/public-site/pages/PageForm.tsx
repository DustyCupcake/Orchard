import { ContentEditor } from "@/components/content/ContentEditor";
import { SiteForm } from "@/components/public-site/SiteForm";
import { Field } from "@/components/ui/Form";
import { INPUT } from "@/components/ui/kit";
import { LIMITS, type ExtraPage } from "@/lib/public-site/document";
import { savePageAction } from "../actions";
import { VOICE_HREF } from "../context";

// An extra page's fields (docs/plans/public-site-plan.md §4.2), for a new page
// and an existing one. The page as it was opened travels with the form, so a
// save is refused only if somebody changed this page meanwhile, whatever they
// did to the others.
export function PageForm({
  page,
  communityName,
  terms,
  editable,
  prefix,
}: {
  page: ExtraPage | null;
  /** The extra pages' prefix, to show the whole address. */
  prefix: string;
  communityName: string;
  terms: Record<string, string>;
  editable: boolean;
}) {
  return (
    <SiteForm action={savePageAction} original={page} cancelHref={VOICE_HREF} submitLabel={page ? "Save to the draft" : "Add the page"}>
      <fieldset disabled={!editable} className="flex min-w-0 flex-col gap-5">
        <Field id="title" label="Title">
          <input name="title" defaultValue={page?.title ?? ""} className={INPUT} maxLength={LIMITS.lineChars} required />
        </Field>
        <Field
          id="slug"
          label="Address"
          hint={`The last part of the page's address, /${prefix}/…: lowercase letters, digits and hyphens, like how-we-work. Changing it later breaks links people saved.`}
        >
          <input name="slug" defaultValue={page?.slug ?? ""} className={INPUT} pattern="[a-z0-9](?:[a-z0-9\-]{0,58}[a-z0-9])?" required />
        </Field>
        <ContentEditor
          field="site.page"
          name="text"
          label="Text"
          defaultValue={page?.text ?? ""}
          rows={16}
          faces={["web"]}
          sampleValues={{ community: communityName }}
          terms={terms}
        />
      </fieldset>
    </SiteForm>
  );
}
