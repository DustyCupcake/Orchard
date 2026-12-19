import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { member, type member as memberTable } from "@/db/schema";
import { computeGettingStarted } from "./getting-started";
import { shouldLandOnFoundingSetup } from "./founding-setup";

type Member = typeof memberTable.$inferSelect;

/**
 * Where a login lands: the getting-started walkthrough when there's something
 * new on the member's checklist, otherwise the Dashboard.
 *
 * Every entry point that starts a session calls this, which is what makes
 * the walkthrough reachable for every provisioning path without any of
 * them knowing about it. One of them (application conversion) creates a
 * Member *days* before the person logs in, so "did this login create the
 * account?" is not a question any entry point can answer — the columns are.
 * (An existing-member invitation starts the session itself, in the same
 * request that makes the account: src/lib/member-invites.ts.)
 *
 * "Something new" (docs/plans/getting-started-plan.md §3): the checklist
 * isn't finished, and either the member has never been sent to the
 * walkthrough, or an event with unfinished steps has opened since they last
 * were. So it's the walkthrough on a first login and on the first login after
 * a new event opens, and the dashboard card and the sidebar box the rest of
 * the time. Sending them stamps `gettingStartedShownAt`.
 *
 * The one exception: when the visitor was bounced to the login page from an
 * app page, that page's destination (see login-destination.ts) wins over this
 * answer, and the indicator follows them there.
 *
 * Deliberately a redirect on entry and nothing more. There is no layout-level
 * guard, so a member who closes the tab on the walkthrough is in the app on
 * their next click like anybody else, and it cannot become the thing standing
 * between somebody and their own community — the posture this codebase takes
 * everywhere else.
 */
export async function firstLoginDestination(memberRow: Member): Promise<"/getting-started" | "/dashboard" | "/setup"> {
  // The founder of a brand-new community lands on the founding setup first
  // (docs/plans/permissions-overhaul-plan.md §4.1), once: the same stamp as
  // the walkthrough below, so a second login is the dashboard. The setup's
  // last page hands on to /getting-started.
  if (await shouldLandOnFoundingSetup(memberRow)) {
    await db.update(member).set({ gettingStartedShownAt: new Date() }).where(eq(member.id, memberRow.id));
    return "/setup";
  }
  const gs = await computeGettingStarted(memberRow);
  if (!gs.next) return "/dashboard";
  const shownAt = memberRow.gettingStartedShownAt;
  const somethingNew =
    shownAt === null ||
    gs.groups.some((g) => g.openedAt !== null && g.openedAt > shownAt && g.steps.some((step) => !step.done));
  if (!somethingNew) return "/dashboard";
  await db.update(member).set({ gettingStartedShownAt: new Date() }).where(eq(member.id, memberRow.id));
  return "/getting-started";
}

/**
 * The same answer, for a caller holding only an id.
 *
 * Invite redemption is the reason this exists: it produces a Member id and
 * nothing else. A member with no row at all is sent to the walkthrough, which
 * is the only answer that can't get anyone locked out — it sends them to log
 * in if there's no session.
 */
export async function firstLoginDestinationFor(memberId: string): Promise<"/getting-started" | "/dashboard" | "/setup"> {
  const [row] = await db.select().from(member).where(eq(member.id, memberId));
  return row ? firstLoginDestination(row) : "/getting-started";
}

/**
 * Record that this member has been offered first-login setup.
 *
 * Written on skip as well as on submit, and that asymmetry is the design:
 * the column answers "have we asked", not "is this person set up", because
 * only the first question can be answered truthfully by a column and
 * still leave the member in control of the second.
 *
 * `onlyIfUnset` guards the whole thing behind `IS NULL` so a second
 * submit can't move the timestamp, and so a member who later clears
 * anything on this screen doesn't get their original first-login time
 * rewritten to whenever they last pressed Save.
 */
export async function markProfileCompleted(memberId: string, options: { onlyIfUnset?: boolean } = {}) {
  const conditions = [eq(member.id, memberId)];
  if (options.onlyIfUnset) {
    conditions.push(isNull(member.profileCompletedAt));
  }

  const [updated] = await db
    .update(member)
    .set({ profileCompletedAt: new Date() })
    .where(and(...conditions))
    .returning();

  return updated ?? null;
}
