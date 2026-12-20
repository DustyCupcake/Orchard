ALTER TABLE "public_site" ADD COLUMN "pages_prefix" text DEFAULT 'info' NOT NULL;--> statement-breakpoint
ALTER TABLE "public_site" ADD COLUMN "previous_prefixes" text[] DEFAULT '{}' NOT NULL;