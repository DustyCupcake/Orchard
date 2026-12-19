ALTER TYPE "public"."settings_change_entity" ADD VALUE 'public_site';--> statement-breakpoint
CREATE TABLE "public_site" (
	"community_id" uuid PRIMARY KEY NOT NULL,
	"is_live" boolean DEFAULT false NOT NULL,
	"live_changed_by" uuid,
	"live_changed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "public_site" ADD CONSTRAINT "public_site_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."community"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public_site" ADD CONSTRAINT "public_site_live_changed_by_member_id_fk" FOREIGN KEY ("live_changed_by") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;