-- Budget amounts move from whole currency units to cents (integer minor units).
-- docs/plans/budget-overhaul-plan.md, slice A / B14. Every amount the module
-- stores is multiplied by 100: integer columns directly, and the "amount"
-- inside the jsonb line-item arrays and the money figures inside a proposal's
-- plan snapshot. Column types do not change (int4 holds cents up to about 21
-- million units).

UPDATE "budget_entry" SET "amount" = "amount" * 100;
--> statement-breakpoint
UPDATE "budget_pledge" SET "amount" = "amount" * 100;
--> statement-breakpoint
UPDATE "budget_vote" SET "contribution_signal" = "contribution_signal" * 100 WHERE "contribution_signal" IS NOT NULL;
--> statement-breakpoint
UPDATE "budget_cycle" SET "contribution_per_member" = "contribution_per_member" * 100 WHERE "contribution_per_member" IS NOT NULL;
--> statement-breakpoint
UPDATE "community" SET "fund_support_per_backer" = "fund_support_per_backer" * 100 WHERE "fund_support_per_backer" IS NOT NULL;
--> statement-breakpoint
UPDATE "budget_proposal" SET
  "total_amount" = "total_amount" * 100,
  "approved_amount" = "approved_amount" * 100,
  "requested_contribution_per_member" = "requested_contribution_per_member" * 100;
--> statement-breakpoint
-- Line items: [{label, amount, quantity?, perAttendee?, branchId?}, …]. Only
-- "amount" is money; order is kept.
UPDATE "budget_cycle" SET "fixed_costs" = (
  SELECT coalesce(jsonb_agg(
    CASE WHEN jsonb_typeof(e -> 'amount') = 'number'
      THEN jsonb_set(e, '{amount}', to_jsonb(round((e ->> 'amount')::numeric * 100)::bigint))
      ELSE e END
    ORDER BY ord), '[]'::jsonb)
  FROM jsonb_array_elements("fixed_costs") WITH ORDINALITY AS t(e, ord)
)
WHERE jsonb_typeof("fixed_costs") = 'array' AND jsonb_array_length("fixed_costs") > 0;
--> statement-breakpoint
UPDATE "budget_proposal" SET "line_items" = (
  SELECT coalesce(jsonb_agg(
    CASE WHEN jsonb_typeof(e -> 'amount') = 'number'
      THEN jsonb_set(e, '{amount}', to_jsonb(round((e ->> 'amount')::numeric * 100)::bigint))
      ELSE e END
    ORDER BY ord), '[]'::jsonb)
  FROM jsonb_array_elements("line_items") WITH ORDINALITY AS t(e, ord)
)
WHERE jsonb_typeof("line_items") = 'array' AND jsonb_array_length("line_items") > 0;
--> statement-breakpoint
-- Plan snapshots: an event's funding request (allocation.ts) and an overspend
-- (settlement.ts). Each top-level money key holding a number is scaled;
-- "expectedContributors", ids and timestamps are not money and are left alone.
UPDATE "budget_proposal" SET "plan_snapshot" = (
  SELECT jsonb_object_agg(k,
    CASE WHEN k IN ('fixedTotal', 'planTotal', 'askPerMember', 'askedInTotal', 'incomeRecorded', 'allocatedSoFar', 'shortfall', 'balance')
              AND jsonb_typeof(v) = 'number'
      THEN to_jsonb(round((v #>> '{}')::numeric * 100)::bigint)
    WHEN k = 'approved' AND jsonb_typeof(v) = 'array'
      THEN (
        SELECT coalesce(jsonb_agg(
          CASE WHEN jsonb_typeof(a -> 'approvedAmount') = 'number'
            THEN jsonb_set(a, '{approvedAmount}', to_jsonb(round((a ->> 'approvedAmount')::numeric * 100)::bigint))
            ELSE a END
          ORDER BY ord), '[]'::jsonb)
        FROM jsonb_array_elements(v) WITH ORDINALITY AS s(a, ord)
      )
    ELSE v END)
  FROM jsonb_each("plan_snapshot") AS p(k, v)
)
WHERE jsonb_typeof("plan_snapshot") = 'object' AND "plan_snapshot" <> '{}'::jsonb;
--> statement-breakpoint
-- The settings history keeps the backing figure's old and new values; scale
-- them too, so the history reads in the same unit as the setting.
UPDATE "settings_change" SET
  "old_value" = CASE WHEN jsonb_typeof("old_value") = 'number' THEN to_jsonb(round(("old_value" #>> '{}')::numeric * 100)::bigint) ELSE "old_value" END,
  "new_value" = CASE WHEN jsonb_typeof("new_value") = 'number' THEN to_jsonb(round(("new_value" #>> '{}')::numeric * 100)::bigint) ELSE "new_value" END
WHERE "field" = 'fundSupportPerBacker';
