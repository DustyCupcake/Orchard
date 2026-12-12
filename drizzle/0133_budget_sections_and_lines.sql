CREATE TYPE "public"."budget_line_direction" AS ENUM('cost', 'income');--> statement-breakpoint
CREATE TYPE "public"."budget_line_estimate_kind" AS ENUM('amount', 'per_person', 'per_person_day', 'quantity');--> statement-breakpoint
CREATE TABLE "budget_line" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"community_id" uuid NOT NULL,
	"budget_cycle_id" uuid NOT NULL,
	"section_id" uuid NOT NULL,
	"label" text NOT NULL,
	"note" text,
	"position" integer DEFAULT 0 NOT NULL,
	"direction" "budget_line_direction" DEFAULT 'cost' NOT NULL,
	"estimate_kind" "budget_line_estimate_kind" DEFAULT 'amount' NOT NULL,
	"amount" integer DEFAULT 0 NOT NULL,
	"quantity" integer,
	"days" integer,
	"gifted" boolean DEFAULT false NOT NULL,
	"gifted_by" text,
	"done_at" timestamp with time zone,
	"done_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "budget_section" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"community_id" uuid NOT NULL,
	"budget_cycle_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"position" integer DEFAULT 0 NOT NULL,
	"branch_id" uuid,
	"task_id" uuid,
	"contingency_bp" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "budget_cycle" ADD COLUMN "people_override" integer;--> statement-breakpoint
ALTER TABLE "budget_cycle" ADD COLUMN "published_tiers" jsonb;--> statement-breakpoint
ALTER TABLE "budget_cycle" ADD COLUMN "published_people" integer;--> statement-breakpoint
ALTER TABLE "budget_cycle" ADD COLUMN "published_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "budget_cycle" ADD COLUMN "published_by" uuid;--> statement-breakpoint
ALTER TABLE "budget_entry" ADD COLUMN "line_id" uuid;--> statement-breakpoint
ALTER TABLE "budget_line" ADD CONSTRAINT "budget_line_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."community"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_line" ADD CONSTRAINT "budget_line_budget_cycle_id_budget_cycle_id_fk" FOREIGN KEY ("budget_cycle_id") REFERENCES "public"."budget_cycle"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_line" ADD CONSTRAINT "budget_line_section_id_budget_section_id_fk" FOREIGN KEY ("section_id") REFERENCES "public"."budget_section"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_line" ADD CONSTRAINT "budget_line_done_by_member_id_fk" FOREIGN KEY ("done_by") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_section" ADD CONSTRAINT "budget_section_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."community"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_section" ADD CONSTRAINT "budget_section_budget_cycle_id_budget_cycle_id_fk" FOREIGN KEY ("budget_cycle_id") REFERENCES "public"."budget_cycle"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_section" ADD CONSTRAINT "budget_section_branch_id_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branch"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_section" ADD CONSTRAINT "budget_section_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "budget_line_section_idx" ON "budget_line" USING btree ("section_id");--> statement-breakpoint
CREATE INDEX "budget_line_budget_idx" ON "budget_line" USING btree ("budget_cycle_id");--> statement-breakpoint
CREATE INDEX "budget_section_budget_idx" ON "budget_section" USING btree ("budget_cycle_id");--> statement-breakpoint
ALTER TABLE "budget_cycle" ADD CONSTRAINT "budget_cycle_published_by_member_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_entry" ADD CONSTRAINT "budget_entry_line_id_budget_line_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."budget_line"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Fixed costs become lines (docs/plans/budget-overhaul-plan.md B1): one
-- section per branch the items named, in the order the branch first appears,
-- and "General" for the items without one (or naming a branch that is gone).
-- `fixed_costs` itself is left as it was; nothing reads it after this, and
-- the clean-up slice drops it.
INSERT INTO "budget_section" ("community_id", "budget_cycle_id", "name", "position", "branch_id")
SELECT g."community_id", g."budget_id", coalesce(b."name", 'General'),
       (row_number() OVER (PARTITION BY g."budget_id" ORDER BY g."first_ord") - 1)::int, b."id"
FROM (
  SELECT bc."community_id", bc."id" AS "budget_id", br."id" AS "branch_id", min(e.ord) AS "first_ord"
  FROM "budget_cycle" bc
  CROSS JOIN LATERAL jsonb_array_elements(bc."fixed_costs") WITH ORDINALITY AS e(item, ord)
  LEFT JOIN "branch" br ON br."id"::text = e.item->>'branchId' AND br."community_id" = bc."community_id"
  WHERE jsonb_typeof(bc."fixed_costs") = 'array'
  GROUP BY bc."community_id", bc."id", br."id"
) g
LEFT JOIN "branch" b ON b."id" = g."branch_id";
--> statement-breakpoint
INSERT INTO "budget_line" ("community_id", "budget_cycle_id", "section_id", "label", "position", "estimate_kind", "amount", "quantity")
SELECT bc."community_id", bc."id", s."id", e.item->>'label', (e.ord - 1)::int,
       (CASE
          WHEN coalesce((e.item->>'perAttendee')::boolean, false) THEN 'per_person'
          WHEN e.item->>'quantity' IS NOT NULL THEN 'quantity'
          ELSE 'amount'
        END)::"budget_line_estimate_kind",
       (e.item->>'amount')::int,
       CASE WHEN coalesce((e.item->>'perAttendee')::boolean, false) THEN NULL ELSE (e.item->>'quantity')::int END
FROM "budget_cycle" bc
CROSS JOIN LATERAL jsonb_array_elements(bc."fixed_costs") WITH ORDINALITY AS e(item, ord)
LEFT JOIN "branch" br ON br."id"::text = e.item->>'branchId' AND br."community_id" = bc."community_id"
JOIN "budget_section" s ON s."budget_cycle_id" = bc."id" AND s."branch_id" IS NOT DISTINCT FROM br."id"
WHERE jsonb_typeof(bc."fixed_costs") = 'array';
