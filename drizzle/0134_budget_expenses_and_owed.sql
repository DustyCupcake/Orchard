CREATE TYPE "public"."budget_entry_receipt" AS ENUM('have', 'missing');--> statement-breakpoint
ALTER TYPE "public"."budget_entry_kind" ADD VALUE 'reimbursement';--> statement-breakpoint
CREATE TABLE "budget_entry_edit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"edited_by" uuid NOT NULL,
	"edited_at" timestamp with time zone DEFAULT now() NOT NULL,
	"before" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "budget_entry" ADD COLUMN "receipt" "budget_entry_receipt";--> statement-breakpoint
ALTER TABLE "budget_entry" ADD COLUMN "flagged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "budget_entry" ADD COLUMN "flagged_by" uuid;--> statement-breakpoint
ALTER TABLE "budget_entry" ADD COLUMN "flag_note" text;--> statement-breakpoint
ALTER TABLE "budget_entry" ADD COLUMN "closes_line" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "budget_entry" ADD COLUMN "as_contribution" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "budget_entry" ADD COLUMN "offset_id" uuid;--> statement-breakpoint
ALTER TABLE "budget_entry_edit" ADD CONSTRAINT "budget_entry_edit_entry_id_budget_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."budget_entry"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_entry_edit" ADD CONSTRAINT "budget_entry_edit_edited_by_member_id_fk" FOREIGN KEY ("edited_by") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "budget_entry_edit_entry_idx" ON "budget_entry_edit" USING btree ("entry_id");--> statement-breakpoint
ALTER TABLE "budget_entry" ADD CONSTRAINT "budget_entry_flagged_by_member_id_fk" FOREIGN KEY ("flagged_by") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;