-- Data only. The Admins bootstrap latch (community.admins_ever_claimed) used
-- to be set only when an endorsement confirmed a holder, so a community whose
-- Admins task was claimed the ordinary way (or whose grant was attached to a
-- task somebody already held) still read as "no Admins yet" and let every
-- member through requireAdmins. The latch is now set by any route; this
-- backfills the communities where it should already be set.
UPDATE "community" SET "admins_ever_claimed" = true
WHERE "admins_ever_claimed" = false
  AND EXISTS (
    SELECT 1
    FROM "permission_grant" pg
    JOIN "task_assignment" ta ON ta."task_id" = pg."task_id"
    WHERE pg."community_id" = "community"."id"
      AND pg."module_key" = 'admin'
      AND ta."is_shadow" = false
  );
