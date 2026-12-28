ALTER TABLE "admission" ADD COLUMN "decline_told_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "admission" ADD COLUMN "decline_told_by" uuid;--> statement-breakpoint
ALTER TABLE "admission" ADD COLUMN "decline_told" text;--> statement-breakpoint
ALTER TABLE "admission" ADD COLUMN "decline_subject" text;--> statement-breakpoint
ALTER TABLE "admission" ADD COLUMN "decline_body" text;--> statement-breakpoint
-- Declines from before the decline message existed are not anybody's to-do now.
UPDATE "admission" SET "decline_told_at" = "declined_at", "decline_told" = 'before' WHERE "declined_at" IS NOT NULL;
