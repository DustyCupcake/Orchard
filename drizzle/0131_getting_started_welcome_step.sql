-- docs/plans/getting-started-plan.md slice B: the "help welcome new people" step.
-- D7: member.joined_via_admission_id marks a member the application process
-- created. D8: accompaniment_offer holds how many newcomers someone could
-- accompany at an event, and the `offered` suggestion reason puts them forward.
ALTER TYPE "public"."task_suggestion_reason" ADD VALUE 'offered';--> statement-breakpoint
CREATE TABLE "accompaniment_offer" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cycle_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"capacity" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "accompaniment_offer_capacity_range" CHECK ("accompaniment_offer"."capacity" BETWEEN 0 AND 3)
);
--> statement-breakpoint
ALTER TABLE "member" ADD COLUMN "joined_via_admission_id" uuid;--> statement-breakpoint
ALTER TABLE "member" ADD COLUMN "getting_started_shown_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "accompaniment_offer" ADD CONSTRAINT "accompaniment_offer_cycle_id_cycle_id_fk" FOREIGN KEY ("cycle_id") REFERENCES "public"."cycle"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accompaniment_offer" ADD CONSTRAINT "accompaniment_offer_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accompaniment_offer_cycle_member_unique" ON "accompaniment_offer" USING btree ("cycle_id","member_id");--> statement-breakpoint
-- Backfill D7. admission.ts never stored whether it created the member it
-- admitted or linked one who already existed, but the order of the two rows
-- says it: a member the admission created joined after the arrival it was
-- admitted from, while one who already existed had joined before applying.
-- The earliest such admission wins if there are several.
UPDATE "member" m
SET "joined_via_admission_id" = a."id"
FROM (
  SELECT DISTINCT ON (a."admitted_member_id") a."id", a."admitted_member_id", a."created_at"
  FROM "admission" a
  WHERE a."admitted_member_id" IS NOT NULL
  ORDER BY a."admitted_member_id", a."created_at"
) a
WHERE a."admitted_member_id" = m."id"
  AND m."joined_at" >= a."created_at";
--> statement-breakpoint
-- Anyone who was already shown the first-login screen counts as having been
-- shown the walkthrough then; an event opened since sends them to it once.
UPDATE "member" SET "getting_started_shown_at" = "profile_completed_at" WHERE "profile_completed_at" IS NOT NULL;
