CREATE TABLE "grant_pause" (
	"task_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"objection_id" uuid NOT NULL,
	"paused_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expiry_reminded_at" timestamp with time zone,
	CONSTRAINT "grant_pause_task_id_member_id_pk" PRIMARY KEY("task_id","member_id")
);
--> statement-breakpoint
ALTER TABLE "task_assignment" DROP CONSTRAINT "task_assignment_grants_paused_objection_id_holder_objection_id_fk";
--> statement-breakpoint
ALTER TABLE "community" ADD COLUMN "curators_ever_claimed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "community" ADD COLUMN "objection_round_threshold" integer DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "community" ADD COLUMN "grant_pause_max_days" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "admin_superseded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "holder_objection" ADD COLUMN "pause_expired_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "grant_pause" ADD CONSTRAINT "grant_pause_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grant_pause" ADD CONSTRAINT "grant_pause_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grant_pause" ADD CONSTRAINT "grant_pause_objection_id_holder_objection_id_fk" FOREIGN KEY ("objection_id") REFERENCES "public"."holder_objection"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "grant_pause_objection_idx" ON "grant_pause" USING btree ("objection_id");--> statement-breakpoint
CREATE INDEX "browse_interest_objection_round_idx" ON "browse_interest" USING btree ("objection_round_id");--> statement-breakpoint
CREATE INDEX "holder_objection_task_holder_status_idx" ON "holder_objection" USING btree ("task_id","holder_member_id","status");--> statement-breakpoint
CREATE INDEX "holder_objection_round_idx" ON "holder_objection" USING btree ("round_id");--> statement-breakpoint
CREATE UNIQUE INDEX "objection_round_one_open_per_task" ON "objection_round" USING btree ("task_id") WHERE "objection_round"."closed_at" IS NULL;--> statement-breakpoint
-- Data: a pause in force moves from the assignment row to its own table (keyed on task and member).
INSERT INTO "grant_pause" ("task_id", "member_id", "objection_id", "paused_at")
SELECT "task_id", "member_id", "grants_paused_objection_id", "grants_paused_at"
FROM "task_assignment"
WHERE "grants_paused_at" IS NOT NULL AND "grants_paused_objection_id" IS NOT NULL;--> statement-breakpoint
-- Data: communities whose community-wide coordination or curation task already has a real holder
-- have already outgrown the founder's curator stand-in.
UPDATE "community" SET "curators_ever_claimed" = true WHERE "id" IN (
  SELECT pg."community_id" FROM "permission_grant" pg
  JOIN "task" t ON t."id" = pg."task_id"
  JOIN "task_assignment" ta ON ta."task_id" = t."id"
  WHERE pg."module_key" IN ('community_coordination', 'community_task_curation')
    AND t."cycle_id" IS NULL AND ta."is_shadow" = false
    AND ta."grants_paused_at" IS NULL AND ta."confirmation_lapsed_at" IS NULL AND ta."displaced_at" IS NULL
);--> statement-breakpoint
-- Data: the new minimum of 1 on the work objection threshold.
UPDATE "community" SET "work_objection_threshold" = 1 WHERE "work_objection_threshold" < 1;--> statement-breakpoint
ALTER TABLE "task_assignment" DROP COLUMN "grants_paused_at";--> statement-breakpoint
ALTER TABLE "task_assignment" DROP COLUMN "grants_paused_objection_id";--> statement-breakpoint
ALTER TABLE "community" ADD CONSTRAINT "community_work_objection_threshold_min" CHECK ("community"."work_objection_threshold" >= 1);--> statement-breakpoint
ALTER TABLE "community" ADD CONSTRAINT "community_objection_round_threshold_min" CHECK ("community"."objection_round_threshold" >= 1);--> statement-breakpoint
ALTER TABLE "community" ADD CONSTRAINT "community_grant_pause_max_days_min" CHECK ("community"."grant_pause_max_days" >= 1);