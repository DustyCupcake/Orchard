-- docs/plans/getting-started-plan.md D3 and Q3: "About you" on the
-- getting-started checklist is done once a member has confirmed what to call
-- them. profile_completed_at already exists but is set on skip too, so it
-- cannot answer that; this column is set only by finishing /welcome or saving
-- a name on /profile.
ALTER TABLE "member" ADD COLUMN "profile_confirmed_at" timestamp with time zone;
--> statement-breakpoint
-- Backfill: an existing member counts as confirmed unless their name is still
-- exactly the local part of one of their login emails (what magic-link and
-- invite provisioning derive when nobody has said otherwise). Case-insensitive,
-- because the derivation keeps the address's own case. The timestamp is the
-- best "when" there is: when they last went through /welcome, else now.
UPDATE "member" m
SET "profile_confirmed_at" = COALESCE(m."profile_completed_at", now())
WHERE btrim(m."name") <> ''
  AND NOT EXISTS (
    SELECT 1 FROM "member_identity" mi
    WHERE mi."member_id" = m."id"
      AND mi."login_email" IS NOT NULL
      AND lower(split_part(mi."login_email", '@', 1)) = lower(btrim(m."name"))
  );
