import { and, desc, eq, inArray } from "drizzle-orm";
import { db, type DbOrTx, type Tx } from "@/db";
import { agentToken, branch, member, settingsChange, task, taskAssignment } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { notify } from "./notifications/dispatch";
import { recordSettingChanges } from "./settings/history";

type Member = typeof memberTable.$inferSelect;

// Permissions overhaul §2.5: autonomy needs a trail and a way to push back.
//
// Where the trail lives. There is no per-task history table, and adding one
// for this would be the invasive choice, so the existing settings_change log
// carries it: grants keep their `permission_grant` entity (now keyed by the
// task in entity_id) and every other structural edit is a `task_structure`
// row, one per field, keyed by the task too. The log is member-readable and
// already shown on Settings → History; the task page reads the same rows
// through listTaskChanges.
//
// Where the push back lives. Every holder of the task (shadows excluded, and
// never the person who did it) hears about the change once, whatever the
// number of fields, by the "task_changed" category, so their own notification
// choices apply.

const FIELD_LABEL: Record<string, string> = {
  branch: "branch",
  event: "event",
  phase: "phase",
  critical: "whether it is critical",
  openness: "openness",
  endorsementThreshold: "endorsement threshold",
  browsePeriodEnd: "end of the browse period",
  confirmationRequired: "whether holders confirm they are continuing",
  confirmationPeriodMonths: "confirmation period",
  requirement: "requirements",
  dependency: "dependencies",
};

export type TaskRef = { id: string; title: string };

// One structural field's old and new value, as text a reader can follow (names,
// not ids: the log outlives the things it names).
export type TaskFieldChange = {
  field: keyof typeof FIELD_LABEL;
  action: "created" | "updated" | "deleted";
  oldValue: string | null;
  newValue: string | null;
};

function show(value: string | null): string {
  return value === null || value === "" ? "nothing" : value;
}

export function describeFieldChange(c: TaskFieldChange): string {
  const label = FIELD_LABEL[c.field] ?? c.field;
  if (c.field === "requirement" || c.field === "dependency") {
    const noun = c.field === "requirement" ? "requirement" : "dependency";
    if (c.action === "created") return `added ${noun} '${show(c.newValue)}'`;
    if (c.action === "deleted") return `removed ${noun} '${show(c.oldValue)}'`;
    return `changed ${noun} '${show(c.oldValue)}' to '${show(c.newValue)}'`;
  }
  return `${label} from ${show(c.oldValue)} to ${show(c.newValue)}`;
}

// Writes the field changes inside the transaction that made them, so there is
// no edit without its record. A "updated" scalar whose two sides are equal is
// dropped by recordSettingChanges itself.
export async function recordTaskStructureChange(
  tx: Tx,
  actor: Member,
  t: TaskRef,
  changes: readonly TaskFieldChange[],
  // The connected-agent token the edit came through, if one did (D4, §10 Q4):
  // each row is marked, so the "Changes" list can say so.
  viaTokenId?: string | null,
): Promise<void> {
  for (const c of changes) {
    await recordSettingChanges(tx, {
      actor,
      entity: "task_structure",
      action: c.action,
      entityId: t.id,
      entityLabel: t.title,
      // A created/deleted line has no counterpart; give the helper something
      // that differs so the row is always written.
      current: { [c.field]: c.oldValue },
      changes: { [c.field]: c.action === "deleted" ? null : c.newValue },
      viaTokenId,
    });
  }
}

// "Sam (curating Fruit)": who did it, and in what capacity, so a holder knows
// whom to talk to. A holder editing their own task's content is not a
// structural change and never gets here.
async function describeActor(actor: Member, taskId: string): Promise<string> {
  try {
    // Imported here, not at the top: curation and admins both import
    // permissions.ts, which calls this module, and a static cycle leaves
    // permissions' own constants undefined while the graph loads.
    const { curationCovers, resolveCurationCoverage } = await import("./curation");
    const { isAdminHolder } = await import("./settings/admins");
    const [row] = await db
      .select({ branchId: task.branchId, cycleId: task.cycleId, branchName: branch.name })
      .from(task)
      .innerJoin(branch, eq(branch.id, task.branchId))
      .where(eq(task.id, taskId));
    if (!row) return actor.name;
    const coverage = await resolveCurationCoverage(actor, { ignoreOpen: true });
    if (coverage.branchIds.has(row.branchId) && !coverage.communityWide) {
      return `${actor.name} (curating ${row.branchName})`;
    }
    if (curationCovers(coverage, { branchId: row.branchId, cycleId: row.cycleId })) {
      return `${actor.name} (curating)`;
    }
    if (await isAdminHolder(actor)) return `${actor.name} (admin)`;
  } catch (err) {
    console.error("[task-change] could not work out the actor's capacity", err);
  }
  return actor.name;
}

// One notification per action, called after the change has committed.
// `what` finishes the sentence "<who> ..." — "changed this task's
// requirements: added 'Food safety'".
//
// `viaAgent` says the member's connected agent made the change, which is not
// the same as the member making it by hand and is worth a holder knowing
// (docs/plans/mcp-interface-plan.md D4, §10 Q4).
export async function notifyTaskHolders(
  actor: Member,
  t: TaskRef,
  what: string,
  options: { viaAgent?: boolean } = {},
): Promise<void> {
  try {
    const holders = await db
      .select({ memberId: taskAssignment.memberId })
      .from(taskAssignment)
      .where(and(eq(taskAssignment.taskId, t.id), eq(taskAssignment.isShadow, false)));
    const recipientIds = holders.map((h) => h.memberId).filter((id) => id !== actor.id);
    if (recipientIds.length === 0) return;
    const who = await describeActor(actor, t.id);
    await notify({
      category: "task_changed",
      recipientIds,
      actorId: actor.id,
      push: {
        title: `A task you hold was changed: ${t.title}`,
        body: `${who}${options.viaAgent ? ", through an agent," : ""} ${what}. If that doesn't look right, talk to them or your coordination.`,
        url: `/tasks/${t.id}`,
        tag: `task-changed:${t.id}`,
      },
    });
  } catch (err) {
    console.error("[task-change] could not tell the holders", err);
  }
}

export async function getTaskRef(taskId: string, executor: DbOrTx = db): Promise<TaskRef | null> {
  const [row] = await executor.select({ id: task.id, title: task.title }).from(task).where(eq(task.id, taskId));
  return row ?? null;
}

// ────────────────────────────── the read side ──────────────────────────────

// `viaAgentLabel` is the name of the connection when the member's agent made the
// change (set for the whole save if any of its rows came through one), else null.
export type TaskChangeEvent = { key: string; at: Date; actorName: string; lines: string[]; viaAgentLabel: string | null };

// The recent grant and structure changes to one task, newest first, one event
// per save. Anyone who can see the task can read this: the same rows are
// already member-readable on Settings → History.
export async function listTaskChanges(
  actor: Member,
  taskId: string,
  limit = 20,
): Promise<TaskChangeEvent[]> {
  const rows = await db
    .select({
      entity: settingsChange.entity,
      entityLabel: settingsChange.entityLabel,
      action: settingsChange.action,
      field: settingsChange.field,
      oldValue: settingsChange.oldValue,
      newValue: settingsChange.newValue,
      changedAt: settingsChange.changedAt,
      actorId: settingsChange.actorId,
      viaAgentLabel: agentToken.label,
    })
    .from(settingsChange)
    .leftJoin(agentToken, eq(settingsChange.viaTokenId, agentToken.id))
    .where(
      and(
        eq(settingsChange.communityId, actor.communityId),
        eq(settingsChange.entityId, taskId),
        inArray(settingsChange.entity, ["permission_grant", "task_structure"]),
      ),
    )
    .orderBy(desc(settingsChange.changedAt), desc(settingsChange.id))
    .limit(limit * 4);
  if (rows.length === 0) return [];

  const actors = await db
    .select({ id: member.id, name: member.name })
    .from(member)
    .where(inArray(member.id, [...new Set(rows.map((r) => r.actorId))]));
  const nameById = new Map(actors.map((m) => [m.id, m.name]));

  const events = new Map<string, TaskChangeEvent>();
  const seen = new Set<string>();
  for (const r of rows) {
    const key = `${r.changedAt.getTime()}:${r.actorId}`;
    let line: string;
    if (r.entity === "permission_grant") {
      // A grant is written as a module row and a granting-task row; one line.
      const dedupe = `${key}:${r.action}:${r.entityLabel}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      line = `${r.action === "created" ? "added" : "removed"} ${r.entityLabel ?? "a permission"} access`;
    } else {
      line = describeFieldChange({
        field: r.field,
        action: r.action as TaskFieldChange["action"],
        oldValue: typeof r.oldValue === "string" ? r.oldValue : r.oldValue === null ? null : String(r.oldValue),
        newValue: typeof r.newValue === "string" ? r.newValue : r.newValue === null ? null : String(r.newValue),
      });
    }
    const event = events.get(key) ?? {
      key,
      at: r.changedAt,
      actorName: nameById.get(r.actorId) ?? "Someone",
      lines: [],
      viaAgentLabel: null,
    };
    event.viaAgentLabel ??= r.viaAgentLabel;
    event.lines.push(line);
    events.set(key, event);
  }
  return [...events.values()].slice(0, limit);
}
