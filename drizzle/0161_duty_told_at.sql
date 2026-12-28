ALTER TABLE "duty_look" ALTER COLUMN "looked_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "duty_look" ADD COLUMN "told_at" timestamp with time zone;