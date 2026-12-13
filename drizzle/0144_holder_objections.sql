CREATE TYPE "public"."holder_objection_kind" AS ENUM('work', 'conduct');--> statement-breakpoint
CREATE TYPE "public"."holder_objection_outcome" AS ENUM('answered_by_round', 'holder_replaced', 'holder_left', 'handled');--> statement-breakpoint
CREATE TYPE "public"."holder_objection_route" AS ENUM('round', 'conflict_team', 'mediation', 'admins');--> statement-breakpoint
CREATE TYPE "public"."holder_objection_status" AS ENUM('open', 'resolved', 'withdrawn');--> statement-breakpoint
CREATE TABLE "holder_objection" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"community_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"holder_member_id" uuid NOT NULL,
	"raised_by" uuid NOT NULL,
	"kind" "holder_objection_kind" NOT NULL,
	"reason" text NOT NULL,
	"raised_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" "holder_objection_status" DEFAULT 'open' NOT NULL,
	"routed_to" "holder_objection_route" NOT NULL,
	"conflict_report_id" uuid,
	"round_id" uuid,
	"outcome" "holder_objection_outcome",
	"resolution" text,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"paused_by" uuid,
	"paused_reason" text,
	"resumed_at" timestamp with time zone,
	"resumed_by" uuid
);
--> statement-breakpoint
CREATE TABLE "objection_round" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"community_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closes_at" timestamp with time zone NOT NULL,
	"threshold" integer NOT NULL,
	"closed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "community" ADD COLUMN "work_objection_threshold" integer DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "task_assignment" ADD COLUMN "displaced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "task_assignment" ADD COLUMN "grants_paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "task_assignment" ADD COLUMN "grants_paused_objection_id" uuid;--> statement-breakpoint
ALTER TABLE "browse_interest" ADD COLUMN "objection_round_id" uuid;--> statement-breakpoint
ALTER TABLE "holder_objection" ADD CONSTRAINT "holder_objection_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."community"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holder_objection" ADD CONSTRAINT "holder_objection_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holder_objection" ADD CONSTRAINT "holder_objection_holder_member_id_member_id_fk" FOREIGN KEY ("holder_member_id") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holder_objection" ADD CONSTRAINT "holder_objection_raised_by_member_id_fk" FOREIGN KEY ("raised_by") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holder_objection" ADD CONSTRAINT "holder_objection_conflict_report_id_conflict_report_id_fk" FOREIGN KEY ("conflict_report_id") REFERENCES "public"."conflict_report"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holder_objection" ADD CONSTRAINT "holder_objection_round_id_objection_round_id_fk" FOREIGN KEY ("round_id") REFERENCES "public"."objection_round"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holder_objection" ADD CONSTRAINT "holder_objection_resolved_by_member_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holder_objection" ADD CONSTRAINT "holder_objection_paused_by_member_id_fk" FOREIGN KEY ("paused_by") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holder_objection" ADD CONSTRAINT "holder_objection_resumed_by_member_id_fk" FOREIGN KEY ("resumed_by") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "objection_round" ADD CONSTRAINT "objection_round_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."community"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "objection_round" ADD CONSTRAINT "objection_round_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_assignment" ADD CONSTRAINT "task_assignment_grants_paused_objection_id_holder_objection_id_fk" FOREIGN KEY ("grants_paused_objection_id") REFERENCES "public"."holder_objection"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "browse_interest" ADD CONSTRAINT "browse_interest_objection_round_id_objection_round_id_fk" FOREIGN KEY ("objection_round_id") REFERENCES "public"."objection_round"("id") ON DELETE no action ON UPDATE no action;