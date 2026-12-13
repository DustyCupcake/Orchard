import { pgTable, primaryKey, timestamp, uuid } from "drizzle-orm/pg-core";
import { branch } from "./branch";
import { community } from "./community";
import { permissionGrantModuleEnum } from "./permission-grant";

// "Curators of this branch may hand out this module" — the admin's branch ↔
// module link (docs/plans/permissions-overhaul-plan.md §2.2, the branch-linked
// grant tier). A row means: a curator of `branch_id` may attach `module_key`
// to a task in that branch. Admins and community curators need no row. The
// sensitive modules are refused at write time (src/lib/branch-permission-
// modules.ts), so no row here can ever widen what a branch curator reaches
// beyond the ordinary tier.
//
// The PK is all three columns: linking twice is a constraint violation, not
// a duplicate fact, and a branch's links are one indexed range scan. The
// community id is stored (the same denormalisation permission_grant keeps)
// so a community-wide read does not need to join branch. Deleting a branch
// takes its links with it.
export const branchPermissionModule = pgTable(
  "branch_permission_module",
  {
    communityId: uuid("community_id")
      .notNull()
      .references(() => community.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branch.id, { onDelete: "cascade" }),
    moduleKey: permissionGrantModuleEnum("module_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.communityId, t.branchId, t.moduleKey] })],
);
