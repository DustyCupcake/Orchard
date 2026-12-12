ALTER TYPE "public"."budget_entry_kind" ADD VALUE 'loan';--> statement-breakpoint
ALTER TYPE "public"."budget_entry_kind" ADD VALUE 'loan_repayment';--> statement-breakpoint
ALTER TABLE "budget_entry" ADD COLUMN "lender_member_id" uuid;--> statement-breakpoint
ALTER TABLE "budget_entry" ADD COLUMN "lender_name" text;--> statement-breakpoint
ALTER TABLE "budget_line" ADD COLUMN "loan_payoff" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "budget_proposal" ADD COLUMN "loan_bp" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "budget_entry" ADD CONSTRAINT "budget_entry_lender_member_id_member_id_fk" FOREIGN KEY ("lender_member_id") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;