ALTER TYPE "public"."settings_change_entity" ADD VALUE 'existing_member_invite' BEFORE 'member_sign_in';--> statement-breakpoint
CREATE TABLE "existing_member_invite" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"community_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"email" text NOT NULL,
	"name" text,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_sent_at" timestamp with time zone,
	"send_attempts" integer DEFAULT 0 NOT NULL,
	"last_send_error" text,
	"revoked_at" timestamp with time zone,
	"redeemed_at" timestamp with time zone,
	"redeemed_by_member_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "existing_member_invite_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "existing_member_invite" ADD CONSTRAINT "existing_member_invite_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."community"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "existing_member_invite" ADD CONSTRAINT "existing_member_invite_created_by_member_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "existing_member_invite" ADD CONSTRAINT "existing_member_invite_redeemed_by_member_id_member_id_fk" FOREIGN KEY ("redeemed_by_member_id") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "existing_member_invite_open_email_uidx" ON "existing_member_invite" USING btree ("community_id","email") WHERE "existing_member_invite"."redeemed_at" is null and "existing_member_invite"."revoked_at" is null;