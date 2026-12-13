CREATE TYPE "public"."form_audience" AS ENUM('members', 'public');--> statement-breakpoint
ALTER TABLE "profile_question" ADD COLUMN "help_text" text;--> statement-breakpoint
ALTER TABLE "form" ADD COLUMN "audience" "form_audience" DEFAULT 'members' NOT NULL;--> statement-breakpoint
-- Every form something already uses as an application form, and every form
-- that carries a name / email / languages person field, was always meant for
-- people who aren't members yet. Everything else stays a members form.
UPDATE "form" SET "audience" = 'public'
WHERE "id" IN (SELECT "recruitment_application_form_id" FROM "community" WHERE "recruitment_application_form_id" IS NOT NULL)
   OR "id" IN (SELECT "recruitment_application_form_id" FROM "cycle" WHERE "recruitment_application_form_id" IS NOT NULL)
   OR "fields" @> '[{"isNameField": true}]'::jsonb
   OR "fields" @> '[{"isEmailField": true}]'::jsonb
   OR "fields" @> '[{"isLanguageField": true}]'::jsonb;--> statement-breakpoint
-- Anonymity means "a signed-in member leaves their name off"; on a public form
-- there is no member, so the flag never meant anything there.
UPDATE "form" SET "allow_anonymous" = false WHERE "audience" = 'public';
