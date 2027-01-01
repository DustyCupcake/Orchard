import { boolean, pgTable, text, timestamp, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { community } from "./community";
import { dateDisplayModeEnum } from "./date-display";

// A Member belongs to exactly one Community. tierIds is a denormalized
// cache (computed for automatic criteria, hand-edited for manual ones) —
// not a real FK array, Postgres doesn't support those against another
// table's primary key.
export const member = pgTable("member", {
  id: uuid("id").primaryKey().defaultRandom(),
  communityId: uuid("community_id")
    .notNull()
    .references(() => community.id),
  name: text("name").notNull(),
  // The member's circle, shown beside or instead of their name (src/lib/avatars.ts).
  // `avatarColor` is a key of PALETTE (src/lib/palette.ts), null = one derived from the id;
  // `avatarEmoji` is one emoji, null = letters from the name.
  avatarColor: text("avatar_color"),
  avatarEmoji: text("avatar_emoji"),
  tags: text("tags").array().notNull().default([]),
  tierIds: uuid("tier_ids").array().notNull().default([]),
  joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  // When they left, or were erased at their request (src/lib/members/leave.ts). The row stays, because what
  // they did for the community points at it. Whoever asks "who is a member" wants membersOf()
  // (src/lib/members/current.ts), which leaves these out; whoever only resolves a name doesn't.
  leftAt: timestamp("left_at", { withTimezone: true }),
  referredByMemberId: uuid("referred_by_member_id").references((): AnyPgColumn => member.id),
  // Plain uuid, no `.references()` — community-invite.ts needs to
  // import member.ts for its own createdBy/redeemedByMemberId FKs, so
  // member.ts importing community-invite.ts back would cycle. Same
  // non-FK pattern (and same "the earlier, more-core file holds the
  // non-FK side") Community's own conflictTeamTaskId/etc. already
  // establish, applied the other direction since here Member is the
  // earlier file. Validated at the application layer — see
  // src/lib/recruitment/invites.ts's redeemCommunityInvite, the only
  // place this is ever set.
  // The fixed sensitive-field set from docs/spec.md's "Sensitive data"
  // — GDPR Art. 9-flavored fields, off by default (see
  // src/lib/modules.ts). Always visible/editable by the member
  // themselves regardless of any SensitiveFieldAccessRule; access to
  // *another* member's value is purpose-bound, gated at the query
  // layer in src/lib/sensitive-data.ts, not by hiding these columns.
  // The four fixed sensitive member columns (health conditions,
  // allergies, emergency contact, orientation) were dropped in 0080.
  // They were docs/spec.md's original fixed set, and by the time the
  // sensitive-question system existed they had become the worse half of
  // a pair: questions are the general mechanism — arbitrary shapes, a
  // per-answer audience, indicators, emergency reveal, consent gating —
  // while these four were four hardcoded text columns behind a module
  // toggle, with one live reader between them (the kitchen's dietary
  // panel). Keeping both meant an allergy could be recorded in two
  // places and read from only one, which is the specific failure the
  // starter set's own comment warned about. Everything they did is now
  // done by a sensitive question, and the roster-wide read that
  // /sensitive-data provided is /members/data.
  //
  // Contribution tracking (docs/spec.md) — off by default, the same
  // private-by-default/explicit-opt-in pattern as contact-method
  // visibility below. Only gates *others'* view of this member's
  // breakdown; their own is always visible to themselves.
  contributionVisible: boolean("contribution_visible").notNull().default(false),
  // `consentsToCommunityIndicators` — the standing opt-out of being
  // *counted* in published indicators — was dropped in 0081, along with
  // the demographic question category it existed to cover.
  //
  // It was not a publication consent, which is what made it redundant: an
  // indicator is an aggregate of answers the whole Community can already
  // read individually, so publishing it discloses nothing the underlying
  // data doesn't already say. What it actually did was let a member opt
  // out of being characterised by a chart while still answering the
  // question, since a decline is the only other lever and it also removes
  // the answer from their profile. That is a real control, and it went
  // with the category: with the demographic set gone, a "publishable"
  // question is just a public one, and opting out of counting it is opting
  // out of something already visible.
  //
  // The decline (`allowPreferNotToSay`) is the remaining lever, and
  // publication requires it — see indicatorBlocker. Declines are counted
  // separately rather than as a gap, so a refusal is a refusal and not a
  // silence leaking through the very gap meant to protect it.
  //
  // Manual "pin this for me" nav overrides — module/nav-item keys (see
  // src/components/nav/nav-config.ts) a member chose to pin themselves,
  // on top of whatever auto-pins from task-holdership or the current
  // Phase's highlighted module (src/lib/nav.ts). Filtered against
  // current visibility at read time, so a key surviving here for a
  // module that's since been disabled or an item that's been renamed
  // just silently drops out rather than needing cleanup.
  pinnedModuleKeys: text("pinned_module_keys").array().notNull().default([]),
  // "Delivery respects each member's stated contact preference" —
  // docs/spec.md's Outbound communications, resolved for Phase 53 as
  // one flat opt-out rather than the per-category granularity spec
  // doesn't ask this phase to build. Distinct from Phase 46's
  // ContactMethod visibility, which controls who can *see* a contact
  // method, not whether the platform emails it — this gates delivery
  // itself, independent of any method's own visibility setting.
  emailNotificationsEnabled: boolean("email_notifications_enabled").notNull().default(true),
  // "Hide details on my lock screen": a push for this member shows only that
  // something needs attention, whatever the category. A push renders on a lock
  // screen anyone nearby can read, so this is the member's own dial on top of
  // the categories that are always generic. See src/lib/notifications/
  // dispatch.ts and docs/plans/push-notifications-plan.md (D5).
  hideNotificationDetails: boolean("hide_notification_details").notNull().default(false),
  // null = inherit Community.defaultDateDisplayMode; explicit values
  // override it for this member without changing anyone else's view.
  dateDisplayMode: dateDisplayModeEnum("date_display_mode"),
  // The clock this member's own calendar reads in — see
  // src/lib/dates/timezone.ts. null inherits Community.timeZone, then UTC.
  // Personal, like the date display mode above: it decides which day a
  // moment falls on for *them*, and never moves anything stored.
  timeZone: text("time_zone"),
  // Member onboarding & first session (docs/plans/development-plan.md's
  // Phase 56) — a nudge, never a gate: cleared either by finishing the
  // tutorial/suggestions sequence or by explicitly skipping it, same
  // "never blocks access behind a required flow" posture this codebase
  // takes everywhere else. Since the getting-started walkthrough: "has seen
  // its three intro cards" — /getting-started shows them until this is set.
  hasCompletedOnboarding: boolean("has_completed_onboarding").notNull().default(false),
  // The first-login screen (once `/welcome`, now the walkthrough's
  // `/getting-started/about`) — the one place a member is asked
  // for the profile values the rest of the app assumes are real: their
  // name, who may read their contact details, and what languages they
  // speak. Every path that creates a Member derives `name` from something
  // that is not really a name (an email local part, an IdP claim), so
  // without this the whole community's roster is a list of `toby.w` until
  // each person thinks to go and fix it at /profile — which most never do.
  //
  // Deliberately NOT the same flag as `hasCompletedOnboarding` above,
  // despite both being "first session" state. That one means "has seen the
  // Dashboard orientation panel", and the panel is where the spec's "a new
  // member's first session should end with at least one task claimed"
  // lives; folding this into it would mean finishing here silently
  // deletes the task suggestions. Two different questions, two flags.
  //
  // Set on submit (and, before the walkthrough, on skip). Nothing reads it
  // to route a login any more — gettingStartedShownAt below does that — but
  // it still records when someone first went through the screen.
  profileCompletedAt: timestamp("profile_completed_at", { withTimezone: true }),
  // When the member *confirmed* the values above (their name, above all) —
  // set only by saving the about step or a name on /profile, never by
  // skipping. The getting-started checklist reads this ("About you" is done
  // when it is set), which is why it has to be a second column rather than
  // `profileCompletedAt` above: that one is set on skip too, so it answers
  // "was this person offered the screen", not "did they tell us what to
  // call them". See docs/plans/getting-started-plan.md D3.
  profileConfirmedAt: timestamp("profile_confirmed_at", { withTimezone: true }),
  // The admission that *created* this member, when one did — i.e. they came
  // in through the application process rather than already being a member
  // (an account made in Zitadel, an existing-member invitation, a magic link). Set in the
  // same insert that creates the member in admission.ts; an existing member
  // merely linked to an arrival keeps null. The getting-started checklist's
  // "help welcome new people" step reads it: it is for existing members, and
  // for someone admitted only from their second event on
  // (docs/plans/getting-started-plan.md D7, Q1b). Plain uuid, not an FK:
  // admission.ts sits downstream of this file in the import graph (via
  // cycle.ts, which imports member.ts), same reason as lastViewedCycleId.
  joinedViaAdmissionId: uuid("joined_via_admission_id"),
  // When a login last sent this member into the getting-started walkthrough
  // (src/lib/first-login.ts). A login goes there again only once the checklist
  // has something new on it — an event opened since — so it's the walkthrough
  // the first time, and after that the dashboard card and the sidebar box.
  gettingStartedShownAt: timestamp("getting_started_shown_at", { withTimezone: true }),
  // The nav switcher's persisted selection (Phase 65) — null means the
  // aggregate "all active cycles" default. Plain uuid, NOT a real FK:
  // cycle.ts already imports member.ts (for started_by/closed_by), so
  // member.ts importing cycle.ts back would be a genuine circular
  // import between schema files — same non-FK, "earlier file holds the
  // plain column" pattern joined_via_invite_id above already
  // establishes. Validated at the application layer (setViewScopeAction
  // only, src/app/(app)/nav-actions.ts); a stale/foreign id just falls
  // back to the aggregate default at read time — see
  // src/lib/cycles/view-scope.ts.
  lastViewedCycleId: uuid("last_viewed_cycle_id"),
});
