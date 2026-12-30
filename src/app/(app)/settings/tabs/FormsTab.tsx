import Link from "next/link";
import type { form as formTable } from "@/db/schema";
import type { FormField } from "@/lib/forms";
import EmptyState from "@/components/ui/EmptyState";
import { BUTTON_SECONDARY, Tag } from "@/components/ui/kit";
import { SettingsRow, SettingsSection } from "../ui";

export default function FormsTab({
  forms,
  authorized,
}: {
  forms: (typeof formTable.$inferSelect)[];
  authorized: boolean;
}) {
  return (
    <SettingsSection
      id="forms-list"
      title="Forms"
      description="Every set of questions in the app is a form. Public forms are for people who aren't members yet, like the application; members forms are for everyone signed in, like post-event feedback. A question can be linked to the profile, so an applicant's answer fills in their profile instead of being asked twice."
      action={
        authorized && (
          <Link href="/settings/forms/new" className={BUTTON_SECONDARY}>
            New form
          </Link>
        )
      }
    >
      {forms.length === 0 && (
        <EmptyState>
          No forms yet. The application needs one before any lane that asks for a form has anything to ask with.
        </EmptyState>
      )}
      {forms.map((f) => (
        <SettingsRow
          key={f.id}
          title={f.title}
          href={`/settings/forms/${f.id}`}
          authorized={authorized}
          muted={f.archivedAt !== null}
          tags={
            <>
              <Tag tone={f.audience === "public" ? "accent2" : "neutral"}>{f.audience === "public" ? "public" : "members"}</Tag>
              {f.allowAnonymous && <Tag>name optional</Tag>}
              {f.archivedAt && <Tag tone="warning">archived</Tag>}
            </>
          }
        >
          {f.description && <span className="block">{f.description}</span>}
          {(f.fields as FormField[]).map((field) => field.label).join(" · ") || "No fields yet"}
        </SettingsRow>
      ))}
    </SettingsSection>
  );
}
