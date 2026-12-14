-- Confirmation (permissions overhaul plan §2.6). Nothing needs confirming until a
-- curator turns it on for a task (confirmation_required defaults to false).
-- last_confirmed_at is NOT NULL DEFAULT now(): Postgres fills every existing
-- assignment with the moment of this migration (the backfill) and every new claim
-- with its own claim time, so no holder starts overdue.
ALTER TABLE "community" ADD COLUMN "default_confirmation_period_months" integer DEFAULT 12 NOT NULL;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "confirmation_required" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "confirmation_period_months" integer;--> statement-breakpoint
ALTER TABLE "task_assignment" ADD COLUMN "last_confirmed_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "task_assignment" ADD COLUMN "confirmation_reminded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "task_assignment" ADD COLUMN "confirmation_due_notified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "task_assignment" ADD COLUMN "confirmation_lapsed_at" timestamp with time zone;