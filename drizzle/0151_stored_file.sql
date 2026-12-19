CREATE TYPE "public"."stored_file_purpose" AS ENUM('public_site');--> statement-breakpoint
CREATE TYPE "public"."stored_file_visibility" AS ENUM('public', 'members');--> statement-breakpoint
CREATE TABLE "stored_file" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"community_id" uuid NOT NULL,
	"purpose" "stored_file_purpose" NOT NULL,
	"visibility" "stored_file_visibility" DEFAULT 'members' NOT NULL,
	"content_type" text NOT NULL,
	"byte_size" integer NOT NULL,
	"width" integer,
	"height" integer,
	"variants" jsonb NOT NULL,
	"sha256" text NOT NULL,
	"original_name" text,
	"consent_confirmed_by" uuid,
	"consent_confirmed_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"unreferenced_since" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "stored_file" ADD CONSTRAINT "stored_file_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stored_file" ADD CONSTRAINT "stored_file_consent_confirmed_by_member_id_fk" FOREIGN KEY ("consent_confirmed_by") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stored_file" ADD CONSTRAINT "stored_file_created_by_member_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stored_file_community_purpose_idx" ON "stored_file" USING btree ("community_id","purpose");