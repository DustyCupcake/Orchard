-- Slice 8 of docs/plans/permissions-overhaul-plan.md: the founding setup
-- walkthrough. `founding_bootstrap` marks a community created fresh by
-- getOrCreateCommunity, which starts with curation closed and has only its
-- founder (the earliest member) standing in as admin and curator until
-- someone holds Admins and community coordination. Every community that
-- exists now keeps `false`, so its behaviour does not change.
-- (Renumber on merge: slice 7 also takes 0141.)
ALTER TABLE "community" ADD COLUMN "founding_bootstrap" boolean DEFAULT false NOT NULL;
