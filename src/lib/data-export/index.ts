import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { community, member, settingsChange, type member as memberTable } from "@/db/schema";
import { AppError, ForbiddenError, NotFoundError } from "../errors";
import { isAdminHolder } from "../settings/admins";
import { recordSettingChanges } from "../settings/history";
import { zip } from "../zip";
import { collectMemberData } from "./collect";
import { renderReadme } from "./readme";
import { SOURCES } from "./sources";

type Member = typeof memberTable.$inferSelect;

export type DataCopy = { filename: string; body: Buffer };

/** What an administrator's copy never has, or has only some of. */
const MISSING_FROM_ADMIN_COPY = SOURCES.flatMap((s) =>
  !s.admin ? [s.title] : s.admin.where ? [`${s.title}: the ones not open to every member`] : [],
);

async function makeCopy(target: Member, { forAdmin }: { forAdmin: boolean }): Promise<DataCopy> {
  const at = new Date();
  const [home] = await db.select({ name: community.name }).from(community).where(eq(community.id, target.communityId));
  const areas = await collectMemberData(target.id, { forAdmin });
  const readme = renderReadme({
    memberName: target.name,
    communityName: home.name,
    at,
    areas,
    missingFromAdminCopy: forAdmin ? MISSING_FROM_ADMIN_COPY : null,
  });
  return {
    filename: `orchard-data-${at.toISOString().slice(0, 10)}.zip`,
    body: zip(
      [
        { name: "README.html", data: readme },
        ...areas.map((a) => ({
          name: `${a.key}.json`,
          data: JSON.stringify(Object.fromEntries(a.parts.map((p) => [p.title, p.rows])), null, 2),
        })),
      ],
      at,
    ),
  };
}

/** A member's own copy. Made when asked for and never kept, so there is no second pile of it to guard. */
export function makeOwnDataCopy(actor: Member): Promise<DataCopy> {
  return makeCopy(actor, { forAdmin: false });
}

/** Holders only: while nobody is one yet, or where Admin is open to everyone, every member would pass requireAdmins. */
export const mayMakeCopyForOthers = isAdminHolder;

/**
 * A copy for somebody who can't get their own, made by an administrator and
 * recorded in the settings history. It has what the app already
 * shows every member and says what it lacks: making one is not a way to read sensitive
 * answers, emergency contacts or concerns.
 */
export async function makeDataCopyFor(actor: Member, memberId: string): Promise<DataCopy> {
  if (!(await mayMakeCopyForOthers(actor))) {
    throw new ForbiddenError("Only someone who holds the Admins task can make a copy of a member's data");
  }
  if (memberId === actor.id) throw new AppError("Download your own data from your profile, under Privacy and consent. That copy is complete");
  const [target] = await db
    .select()
    .from(member)
    .where(and(eq(member.id, memberId), eq(member.communityId, actor.communityId)));
  if (!target) throw new NotFoundError("Member not found");

  const copy = await makeCopy(target, { forAdmin: true });
  await db.transaction((tx) =>
    recordSettingChanges(tx, {
      actor,
      entity: "member_data",
      action: "copied",
      entityId: target.id,
      entityLabel: target.name,
      current: { dataCopy: null },
      changes: { dataCopy: true },
    }),
  );
  return copy;
}

/** When administrators made a copy of this member's data, newest first. */
export function listCopiesMadeOf(memberId: string) {
  return db
    .select({ id: settingsChange.id, by: member.name, at: settingsChange.changedAt })
    .from(settingsChange)
    .innerJoin(member, eq(member.id, settingsChange.actorId))
    .where(and(eq(settingsChange.entity, "member_data"), eq(settingsChange.action, "copied"), eq(settingsChange.entityId, memberId)))
    .orderBy(desc(settingsChange.changedAt));
}
