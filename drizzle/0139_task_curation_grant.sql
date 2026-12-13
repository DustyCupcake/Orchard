-- Slice 1 of docs/plans/permissions-overhaul-plan.md: the curation grant pair,
-- who may shape tasks (create, activate, restructure, requirements,
-- dependencies, delete).
--
-- The enum is rebuilt rather than extended with ADD VALUE (the way 0060 did
-- it). Postgres refuses to use a value in the transaction that adds it with
-- ADD VALUE, and the migrator runs every pending file in one transaction, so
-- the data steps below — which need the new values — could not live in the
-- same migration, or even the next one on a deploy that applies both. A type
-- created in the transaction has no such restriction.
CREATE TYPE "public"."permission_grant_module__new" AS ENUM('admin', 'branch_coordination', 'community_coordination', 'conflict_team', 'feedback_review', 'event_scheduling_owner', 'recruitment', 'recruitment_mediation', 'spatial_planning', 'announcements', 'support', 'backstop', 'shift_management', 'budget', 'kitchen', 'task_curation', 'community_task_curation');--> statement-breakpoint
ALTER TABLE "public"."permission_grant" ALTER COLUMN "module_key" SET DATA TYPE "public"."permission_grant_module__new" USING "module_key"::text::"public"."permission_grant_module__new";--> statement-breakpoint
ALTER TABLE "public"."open_permission_grant" ALTER COLUMN "module_key" SET DATA TYPE "public"."permission_grant_module__new" USING "module_key"::text::"public"."permission_grant_module__new";--> statement-breakpoint
ALTER TABLE "public"."sensitive_field_access_rule" ALTER COLUMN "unlocked_by_grant_module_key" SET DATA TYPE "public"."permission_grant_module__new" USING "unlocked_by_grant_module_key"::text::"public"."permission_grant_module__new";--> statement-breakpoint
ALTER TABLE "public"."permission_holding" ALTER COLUMN "module_keys" SET DATA TYPE "public"."permission_grant_module__new"[] USING "module_keys"::text[]::"public"."permission_grant_module__new"[];--> statement-breakpoint
DROP TYPE "public"."permission_grant_module";--> statement-breakpoint
ALTER TYPE "public"."permission_grant_module__new" RENAME TO "permission_grant_module";--> statement-breakpoint
-- A system-opened row has no member who decided it.
ALTER TABLE "open_permission_grant" ALTER COLUMN "opened_by" DROP NOT NULL;--> statement-breakpoint
-- Every task that grants coordination also grants the matching curation, so
-- when a community closes curation its coordinators already hold it.
INSERT INTO "permission_grant" ("community_id", "module_key", "task_id")
SELECT pg."community_id", 'task_curation', pg."task_id"
FROM "permission_grant" pg
WHERE pg."module_key" = 'branch_coordination'
  AND NOT EXISTS (
    SELECT 1 FROM "permission_grant" x
    WHERE x."task_id" = pg."task_id" AND x."module_key" = 'task_curation'
  );--> statement-breakpoint
INSERT INTO "permission_grant" ("community_id", "module_key", "task_id")
SELECT pg."community_id", 'community_task_curation', pg."task_id"
FROM "permission_grant" pg
WHERE pg."module_key" = 'community_coordination'
  AND NOT EXISTS (
    SELECT 1 FROM "permission_grant" x
    WHERE x."task_id" = pg."task_id" AND x."module_key" = 'community_task_curation'
  );--> statement-breakpoint
-- Every existing community gets curation OPEN, so nothing changes for anyone
-- until a community closes it on purpose.
INSERT INTO "open_permission_grant" ("community_id", "module_key", "opened_by")
SELECT c."id", k."module_key", NULL
FROM "community" c
CROSS JOIN (VALUES ('task_curation'::permission_grant_module), ('community_task_curation'::permission_grant_module)) AS k("module_key")
ON CONFLICT DO NOTHING;
