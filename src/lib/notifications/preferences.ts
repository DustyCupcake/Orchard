import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { member, notificationPreference } from "@/db/schema";
import {
  CATEGORIES,
  CHANNELS,
  getPushPreset,
  type Category,
  type Channel,
} from "./catalogue";

// What a member has chosen, laid over what the catalogue says by default.
// See docs/plans/push-notifications-plan.md (D4, D6).

export type ChannelChoice = Record<Channel, boolean>;
export type Matrix = Record<string, ChannelChoice>;

export type ResolvedChannels = {
  push: boolean;
  email: boolean;
  // Show nothing specific on a lock screen, whatever the category says.
  hideDetails: boolean;
};

// A member's own switch for email is the master: with it off no category is
// emailed, whatever the matrix says. The one exception is a category whose
// email is required (a nomination), which is sent regardless. Push has no
// master, since having no registered device is already "off".
function effective(category: Category, channel: Channel, override: boolean | undefined, emailMaster: boolean): boolean {
  if (channel === "email") {
    if (category.noEmail) return false;
    if (category.emailRequired) return true;
    if (!emailMaster) return false;
  }
  return override ?? category.defaults[channel];
}

// One query for the members and one for their rows, however many recipients.
export async function resolveChannelsFor(
  memberIds: string[],
  category: Category,
): Promise<Map<string, ResolvedChannels>> {
  const out = new Map<string, ResolvedChannels>();
  const ids = [...new Set(memberIds)];
  if (ids.length === 0) return out;

  const [members, overrides] = await Promise.all([
    db
      .select({
        id: member.id,
        emailMaster: member.emailNotificationsEnabled,
        hideDetails: member.hideNotificationDetails,
      })
      .from(member)
      .where(inArray(member.id, ids)),
    db
      .select()
      .from(notificationPreference)
      .where(and(inArray(notificationPreference.memberId, ids), eq(notificationPreference.category, category.key))),
  ]);

  const byMember = new Map<string, Partial<Record<Channel, boolean>>>();
  for (const row of overrides) {
    const mine = byMember.get(row.memberId) ?? {};
    if (row.channel === "push" || row.channel === "email") mine[row.channel] = row.enabled;
    byMember.set(row.memberId, mine);
  }

  for (const m of members) {
    const mine = byMember.get(m.id) ?? {};
    out.set(m.id, {
      push: effective(category, "push", mine.push, m.emailMaster),
      email: effective(category, "email", mine.email, m.emailMaster),
      hideDetails: m.hideDetails,
    });
  }
  return out;
}

export type MemberPreferences = {
  // What each box in the matrix shows. For an email-required category the
  // email value is always true, and for the others it is the member's own
  // choice (the master switch is reported separately).
  matrix: Matrix;
  emailNotificationsEnabled: boolean;
  hideNotificationDetails: boolean;
};

export async function loadMemberPreferences(memberId: string): Promise<MemberPreferences> {
  const [row] = await db
    .select({ emailMaster: member.emailNotificationsEnabled, hideDetails: member.hideNotificationDetails })
    .from(member)
    .where(eq(member.id, memberId));
  const overrides = await db.select().from(notificationPreference).where(eq(notificationPreference.memberId, memberId));

  const byKey = new Map<string, Partial<Record<Channel, boolean>>>();
  for (const o of overrides) {
    const mine = byKey.get(o.category) ?? {};
    if (o.channel === "push" || o.channel === "email") mine[o.channel] = o.enabled;
    byKey.set(o.category, mine);
  }

  const matrix: Matrix = {};
  for (const c of CATEGORIES) {
    const mine = byKey.get(c.key) ?? {};
    matrix[c.key] = {
      push: mine.push ?? c.defaults.push,
      email: c.noEmail ? false : c.emailRequired ? true : (mine.email ?? c.defaults.email),
    };
  }
  return {
    matrix,
    emailNotificationsEnabled: row?.emailMaster ?? true,
    hideNotificationDetails: row?.hideDetails ?? false,
  };
}

// Writes only departures from the default: a choice that matches it deletes the
// row, so a row always means "this member changed this". Categories or channels
// the catalogue doesn't know are ignored, and a category whose email is required, or that has none,
// never gets an email row (there is nothing to choose).
async function writeMatrix(memberId: string, matrix: Matrix) {
  const changes: { category: string; channel: Channel; enabled: boolean }[] = [];
  const reset: { category: string; channel: Channel }[] = [];
  for (const c of CATEGORIES) {
    const chosen = matrix[c.key];
    if (!chosen) continue;
    for (const channel of CHANNELS) {
      if (channel === "email" && (c.emailRequired || c.noEmail)) continue;
      const value = chosen[channel];
      if (typeof value !== "boolean") continue;
      if (value === c.defaults[channel]) reset.push({ category: c.key, channel });
      else changes.push({ category: c.key, channel, enabled: value });
    }
  }

  await db.transaction(async (tx) => {
    for (const r of reset) {
      await tx
        .delete(notificationPreference)
        .where(
          and(
            eq(notificationPreference.memberId, memberId),
            eq(notificationPreference.category, r.category),
            eq(notificationPreference.channel, r.channel),
          ),
        );
    }
    for (const ch of changes) {
      await tx
        .insert(notificationPreference)
        .values({ memberId, category: ch.category, channel: ch.channel, enabled: ch.enabled })
        .onConflictDoUpdate({
          target: [notificationPreference.memberId, notificationPreference.category, notificationPreference.channel],
          set: { enabled: ch.enabled, updatedAt: new Date() },
        });
    }
  });
}

export type SavePreferencesInput = {
  matrix: Matrix;
  emailNotificationsEnabled: boolean;
  hideNotificationDetails: boolean;
};

export async function saveMemberPreferences(memberId: string, input: SavePreferencesInput) {
  await writeMatrix(memberId, input.matrix);
  await db
    .update(member)
    .set({
      emailNotificationsEnabled: input.emailNotificationsEnabled,
      hideNotificationDetails: input.hideNotificationDetails,
    })
    .where(eq(member.id, memberId));
}

// A preset sets the push column and leaves email, the master switch and the
// lock-screen switch exactly as they are.
export async function applyPushPreset(memberId: string, presetKey: string): Promise<boolean> {
  const preset = getPushPreset(presetKey);
  if (!preset) return false;
  const current = await loadMemberPreferences(memberId);
  const matrix: Matrix = {};
  for (const c of CATEGORIES) {
    matrix[c.key] = { push: preset.groups.includes(c.group), email: current.matrix[c.key].email };
  }
  await writeMatrix(memberId, matrix);
  return true;
}
