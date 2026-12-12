CREATE TYPE "public"."budget_mode" AS ENUM('pooled', 'shared');--> statement-breakpoint
CREATE TYPE "public"."budget_party" AS ENUM('member', 'pot', 'fund');--> statement-breakpoint
ALTER TYPE "public"."budget_entry_kind" ADD VALUE 'payment';--> statement-breakpoint
CREATE TABLE "budget_opt_out" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"community_id" uuid NOT NULL,
	"budget_cycle_id" uuid NOT NULL,
	"line_id" uuid,
	"entry_id" uuid,
	"member_id" uuid NOT NULL,
	"set_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "budget_sharer" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"community_id" uuid NOT NULL,
	"budget_cycle_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"included" boolean NOT NULL,
	"set_by" uuid NOT NULL,
	"set_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_sharer_once" UNIQUE("budget_cycle_id","member_id")
);
--> statement-breakpoint
ALTER TABLE "budget_cycle" ADD COLUMN "mode" "budget_mode" DEFAULT 'pooled' NOT NULL;--> statement-breakpoint
ALTER TABLE "budget_entry" ADD COLUMN "payer_party" "budget_party";--> statement-breakpoint
ALTER TABLE "budget_entry" ADD COLUMN "payee_party" "budget_party";--> statement-breakpoint
ALTER TABLE "budget_entry" ADD COLUMN "counterparty_member_id" uuid;--> statement-breakpoint
ALTER TABLE "budget_entry" ADD COLUMN "about_cycle_id" uuid;--> statement-breakpoint
ALTER TABLE "budget_opt_out" ADD CONSTRAINT "budget_opt_out_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."community"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_opt_out" ADD CONSTRAINT "budget_opt_out_budget_cycle_id_budget_cycle_id_fk" FOREIGN KEY ("budget_cycle_id") REFERENCES "public"."budget_cycle"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_opt_out" ADD CONSTRAINT "budget_opt_out_line_id_budget_line_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."budget_line"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_opt_out" ADD CONSTRAINT "budget_opt_out_entry_id_budget_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."budget_entry"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_opt_out" ADD CONSTRAINT "budget_opt_out_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_opt_out" ADD CONSTRAINT "budget_opt_out_set_by_member_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_sharer" ADD CONSTRAINT "budget_sharer_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."community"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_sharer" ADD CONSTRAINT "budget_sharer_budget_cycle_id_budget_cycle_id_fk" FOREIGN KEY ("budget_cycle_id") REFERENCES "public"."budget_cycle"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_sharer" ADD CONSTRAINT "budget_sharer_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_sharer" ADD CONSTRAINT "budget_sharer_set_by_member_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "budget_opt_out_line_once" ON "budget_opt_out" USING btree ("line_id","member_id") WHERE "budget_opt_out"."line_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "budget_opt_out_entry_once" ON "budget_opt_out" USING btree ("entry_id","member_id") WHERE "budget_opt_out"."entry_id" is not null;--> statement-breakpoint
CREATE INDEX "budget_opt_out_budget_idx" ON "budget_opt_out" USING btree ("budget_cycle_id");--> statement-breakpoint
ALTER TABLE "budget_entry" ADD CONSTRAINT "budget_entry_counterparty_member_id_member_id_fk" FOREIGN KEY ("counterparty_member_id") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_entry" ADD CONSTRAINT "budget_entry_about_cycle_id_cycle_id_fk" FOREIGN KEY ("about_cycle_id") REFERENCES "public"."cycle"("id") ON DELETE no action ON UPDATE no action;