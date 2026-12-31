import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { getViewingContext } from "@/lib/view-as";
import { getCommunity } from "@/lib/settings";
import { listAllDistinctTags } from "@/lib/tags";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import Section from "@/components/ui/Section";
import FlashBanner from "@/components/ui/FlashBanner";
import { Field, Fieldset, FormActions } from "@/components/ui/Form";
import { SubmitButton } from "@/components/ui/SubmitButton";
import SelectField from "@/components/ui/SelectField";
import { BUTTON_PRIMARY, INPUT } from "@/components/ui/kit";
import TimeZoneInput from "@/components/TimeZoneInput";
import AvatarFields from "./AvatarFields";
import ThemeToggle from "../ThemeToggle";
import { updateProfile } from "../actions";
import { DATE_DISPLAY_LABELS, PROFILE_BACK } from "../labels";

export const dynamic = "force-dynamic";

// Your details: the profile fields a member edits as one form (name, tags,
// time zone, date display), plus the theme, which is a per-device setting
// applied as soon as it's picked. Saving returns to /profile.
export default async function ProfileEditPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  const { error } = await searchParams;
  const [communityRow, tagSuggestions] = await Promise.all([getCommunity(viewing), listAllDistinctTags(viewing)]);

  return (
    <Page width="form" header={<PageHeader title="Your details" back={PROFILE_BACK} />}>
      <FlashBanner error={error} />

      <form action={updateProfile}>
        <Fieldset legend="Name and tags">
          <Field id="name" label="Name">
            <input type="text" name="name" defaultValue={viewing.name} required className={INPUT} />
          </Field>
          <Field id="tags" label="Tags" hint="Comma-separated: what you can do or like doing." optional>
            <input
              type="text"
              name="tags"
              defaultValue={viewing.tags.join(", ")}
              placeholder="carpentry, spanish, night-owl"
              list="tag-suggestions"
              className={INPUT}
            />
          </Field>
          <datalist id="tag-suggestions">
            {tagSuggestions.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </Fieldset>

        <Fieldset legend="Your circle" description="Shown next to your name, on shifts, tasks and the member list.">
          <AvatarFields
            person={{ id: viewing.id, name: viewing.name, avatarColor: viewing.avatarColor, avatarEmoji: viewing.avatarEmoji }}
          />
        </Fieldset>

        <Fieldset legend="Dates and times">
          <Field
            id="timeZone"
            label="Time zone"
            optional
            hint={`Which day the calendar puts a deadline or session on, for you. Leave blank to use the community's${
              communityRow.timeZone ? ` (${communityRow.timeZone})` : " default, UTC"
            }.`}
          >
            <TimeZoneInput defaultValue={viewing.timeZone} placeholder={communityRow.timeZone ?? "UTC"} />
          </Field>
          <Field id="dateDisplayMode" label="Date display" hint="Read-only date labels only; date inputs and exact dates remain available.">
            <SelectField name="dateDisplayMode" defaultValue={viewing.dateDisplayMode ?? "inherit"} className={INPUT}>
              {(Object.keys(DATE_DISPLAY_LABELS) as (keyof typeof DATE_DISPLAY_LABELS)[]).map((k) => (
                <option key={k} value={k}>
                  {DATE_DISPLAY_LABELS[k]}
                </option>
              ))}
            </SelectField>
          </Field>
        </Fieldset>

        <FormActions cancelHref="/profile">
          <SubmitButton className={BUTTON_PRIMARY}>Save changes</SubmitButton>
        </FormActions>
      </form>

      <div className="mt-12">
        <Section title="Theme" description="Yours alone, on this device. Changes as soon as you pick one.">
          <ThemeToggle />
        </Section>
      </div>
    </Page>
  );
}
