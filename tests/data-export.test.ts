import { inflateRawSync } from "node:zlib";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getTableColumns, sql } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { db } from "@/db";
import {
  admission, admissionLane, agentToken, communityCheck, communityCheckConcern, communityInvite, conflictReport, conflictReportExclusion, contactMethod, engagementEvent, form, formResponse,
  grantPause, holderObjection, member, memberIdentity, profileAnswer, profileQuestion, session, settingsChange, taskAssignment, taskComment, viewAsLog,
  budgetEntry,
} from "@/db/schema";
import { collectMemberData, foreignTables } from "@/lib/data-export/collect";
import { LABELS } from "@/lib/data-export/labels";
import { NOT_EXPORTED, SOURCES, UNLINKED } from "@/lib/data-export/sources";
import { listCopiesMadeOf, makeDataCopyFor, makeOwnDataCopy } from "@/lib/data-export";
import { getOwnEngagement } from "@/lib/engagement";
import { AppError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { createFixtures, holdAdminsTask, insertMember, insertTask, resetDatabase } from "./helpers";

// docs/plans/data-privacy-plan.md §5: a copy of a member's data.

const tableName = (s: (typeof SOURCES)[number]) => getTableConfig(s.table).name;
const columnName = (s: (typeof SOURCES)[number], key: string) => getTableColumns(s.table)[key].name;

/** Reads a zip back through its directory, the way an unzip program does. */
function unzip(file: Buffer): Record<string, string> {
  const end = file.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  let at = file.readUInt32LE(end + 16);
  const out: Record<string, string> = {};
  for (let n = file.readUInt16LE(end + 10); n > 0; n--) {
    const nameLength = file.readUInt16LE(at + 28);
    const name = file.toString("utf8", at + 46, at + 46 + nameLength);
    const start = file.readUInt32LE(at + 42);
    const data = start + 30 + file.readUInt16LE(start + 26) + file.readUInt16LE(start + 28);
    const raw = inflateRawSync(file.subarray(data, data + file.readUInt32LE(at + 20)));
    expect(raw.length).toBe(file.readUInt32LE(at + 24));
    out[name] = raw.toString("utf8");
    at += 46 + nameLength + file.readUInt16LE(at + 30) + file.readUInt16LE(at + 32);
  }
  return out;
}

describe("the catalogue", () => {
  let references: string[];
  beforeAll(async () => {
    const rows = (await db.execute(sql`
      select c.conrelid::regclass::text as t, a.attname as c
      from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
      where c.contype = 'f' and c.confrelid = 'member'::regclass`)) as unknown as { t: string; c: string }[];
    references = rows.map((r) => `${r.t.replaceAll('"', "")}.${r.c}`);
  });

  it("decides about every column in the database that refers to a member", () => {
    const decided = new Set([
      ...SOURCES.flatMap((s) => s.by.map((k) => `${tableName(s)}.${columnName(s, k)}`)),
      ...NOT_EXPORTED.map((n) => `${n.table}.${n.column}`),
    ]);
    expect(references.length).toBeGreaterThan(100);
    // Export it in src/lib/data-export/sources.ts, or say in NOT_EXPORTED why not.
    expect(references.filter((r) => !decided.has(r))).toEqual([]);
  });

  it("knows about every id the database doesn't treat as a reference", async () => {
    const rows = (await db.execute(sql`
      select c.table_name as t, c.column_name as c from information_schema.columns c
      where c.table_schema = 'public' and c.udt_name in ('uuid', '_uuid') and c.column_name <> 'id'
        and not exists (
          select 1 from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any(k.conkey)
          where k.contype = 'f' and k.conrelid = format('public.%I', c.table_name)::regclass and a.attname = c.column_name)`)) as unknown as { t: string; c: string }[];
    // These hold the id of something that isn't a person.
    const NOT_PEOPLE = new Set([
      "budget_entry.offset_id", "budget_entry.reverses_entry_id", "community.post_cycle_feedback_form_id", "community.recruitment_application_form_id",
      "cycle_type.default_source_cycle_id", "cycle_type.default_pack_id", "cycle.recruitment_application_form_id", "cycle.source_pack_id",
      "member.last_viewed_cycle_id", "admission.invite_id", "member.tier_ids", "permission_holding.task_id", "budget_entry.transfer_id",
    ]);
    // Is it about a member? Then export it or mention it, and say which in UNLINKED.
    expect(rows.map((r) => `${r.t}.${r.c}`).filter((x) => !UNLINKED[x] && !NOT_PEOPLE.has(x))).toEqual([]);
  });

  it("gives an administrator these columns and no others", () => {
    // Widening this is a decision: only what the app shows every member, by name.
    expect(Object.fromEntries(SOURCES.filter((s) => s.admin).map((s) => [s.title, s.admin!.columns.join(" ")]))).toMatchInlineSnapshot(`
      {
        "Answers to the community's questions": "questionId value",
        "Assembly questions you added": "assemblyId text",
        "Calls you organised": "title",
        "Changes to settings about you": "actorId entity action field oldValue newValue changedAt",
        "Comments you wrote on tasks": "taskId body createdAt",
        "Contact details": "type value",
        "Notes you wrote on tasks": "taskId content editedAt",
        "Pages you wrote or edited": "pageId content editedAt",
        "Proposed tasks that named you": "title suggestedMemberNote submittedBy",
        "Settings you changed": "entity entityLabel action field oldValue newValue valuesWithheld changedAt",
        "Shifts you signed up for": "occurrenceId",
        "Tasks you hold or follow": "taskId isShadow",
        "Tasks you proposed": "title description suggestedMemberId suggestedMemberNote status declineReason",
        "You": "name avatarColor avatarEmoji",
      }
    `);
    for (const s of SOURCES) for (const k of s.admin?.columns ?? []) expect(getTableColumns(s.table)).toHaveProperty(k);
  });

  it("keeps what it holds back out of every source", () => {
    for (const { table, column } of NOT_EXPORTED) {
      expect(references).toContain(`${table}.${column}`);
      const readBy = SOURCES.filter((s) => tableName(s) === table && s.by.some((k) => columnName(s, k) === column));
      expect(readBy.map((s) => s.title)).toEqual([]);
    }
  });

  it("decides about every column of the rows that are the member's own", () => {
    const undecided = SOURCES.filter((s) => s.leftOut).flatMap((s) => {
      const decided = new Set([...s.columns, ...s.leftOut!, ...s.by, "id", "communityId"]);
      return Object.keys(getTableColumns(s.table)).filter((k) => !decided.has(k)).map((k) => `${tableName(s)}.${k}`);
    });
    expect(undecided).toEqual([]);
  });

  it("never exports a credential", () => {
    const credentials = SOURCES.flatMap((s) => s.columns.filter((k) => /hash|secret|p256dh|endpoint|^auth$|^token$|supportToken|prefix/i.test(k)).map((k) => `${tableName(s)}.${k}`));
    expect(credentials).toEqual([]);
  });

  it("can put a name to every id it exports", () => {
    const nameless = SOURCES.flatMap((s) => {
      const pointsAt = new Map([...foreignTables(s.table), ...Object.entries(s.names ?? {})]);
      return s.columns.filter((k) => (pointsAt.has(k) ? !LABELS[pointsAt.get(k)!] : getTableColumns(s.table)[k].getSQLType().startsWith("uuid"))).map((k) => `${tableName(s)}.${k}`);
    });
    expect(nameless).toEqual([]);
  });

  it("has a valid query behind every label", async () => {
    for (const [table, expression] of Object.entries(LABELS)) {
      await db.execute(sql`select (${sql.raw(expression)})::text from ${sql.identifier(table)} t limit 1`);
    }
  });
});

describe("a copy", () => {
  let f: Awaited<ReturnType<typeof createFixtures>>;
  beforeEach(async () => {
    await resetDatabase();
    f = await createFixtures();
  });

  async function question(label: string, over: Partial<typeof profileQuestion.$inferInsert> = {}) {
    const [q] = await db
      .insert(profileQuestion)
      .values({ communityId: f.community.id, label, responseType: "text", scope: "once_ever", ...over })
      .returning();
    return q;
  }
  const answer = (memberId: string, questionId: string, value: string) =>
    db.insert(profileAnswer).values({ memberId, questionId, value, status: "answered" });
  const parts = async (memberId: string, forAdmin = false) =>
    Object.fromEntries((await collectMemberData(memberId, { forAdmin })).flatMap((a) => a.parts.map((p) => [p.title, p.rows])));

  it("runs every source, and has only this member's rows, with names for ids", async () => {
    const task = await insertTask(f.community.id, f.branch.id, f.bob.id, { title: "Buy tents" });
    await db.insert(taskComment).values([
      { taskId: task.id, memberId: f.alice.id, body: "I'll go" },
      { taskId: task.id, memberId: f.bob.id, body: "Bob's own words" },
    ]);
    await db.insert(taskAssignment).values({ taskId: task.id, memberId: f.alice.id });
    const all = await parts(f.alice.id);
    expect(all["Comments you wrote on tasks"]).toEqual([{ task: "Buy tents", body: "I'll go", createdAt: expect.any(Date) }]);
    expect(all["Tasks you hold or follow"]).toHaveLength(1);
    expect(JSON.stringify(all)).not.toContain("Bob's own words");
  });

  it("has the application behind the membership, which carries no member id", async () => {
    const [f1] = await db
      .insert(form)
      .values({ communityId: f.community.id, title: "Join us", createdBy: f.bob.id, audience: "public", fields: [{ key: "why", label: "Why?", responseType: "text" }] })
      .returning();
    const [response] = await db.insert(formResponse).values({ formId: f1.id, values: { why: "Trees" } }).returning();
    const [lane] = await db.insert(admissionLane).values({ communityId: f.community.id, name: "Open application", kind: "public" }).returning();
    await db.insert(admission).values({
      communityId: f.community.id,
      name: "Alice",
      email: "alice@example.org",
      laneId: lane.id,
      route: "application",
      formResponseId: response.id,
      admittedMemberId: f.alice.id,
      admittedAt: new Date(),
      token: "arrival-secret",
      supportToken: "support-secret",
    });
    const all = await parts(f.alice.id);
    expect(all["Forms you filled in"]).toMatchObject([{ form: "Join us", values: [{ question: "Why?", answer: "Trees" }] }]);
    expect(all["Your admission"]).toMatchObject([{ email: "alice@example.org" }]);
    expect(JSON.stringify(all)).not.toMatch(/-secret/);
  });

  it("has nothing that lets its holder in", async () => {
    await db.insert(session).values({ tokenHash: "session-hash", memberId: f.alice.id, expiresAt: new Date() });
    await db.insert(agentToken).values({ communityId: f.community.id, memberId: f.alice.id, label: "Laptop", tokenHash: "agent-hash", prefix: "orch_ab", scopes: [], acknowledgedNoticeVersion: 1, expiresAt: new Date() } as unknown as typeof agentToken.$inferInsert);
    await db.insert(communityInvite).values({ communityId: f.community.id, createdBy: f.alice.id, token: "live-invite", label: "For Kim" });
    const all = await parts(f.alice.id);
    expect(all["Connections"]).toHaveLength(1);
    expect(all["Invite links you made"]).toMatchObject([{ label: "For Kim" }]);
    expect(JSON.stringify(all)).not.toMatch(/session-hash|agent-hash|orch_ab|live-invite/);
  });

  it("reads the same whether or not a concern is about the member", async () => {
    const task = await insertTask(f.community.id, f.branch.id, f.bob.id);
    const before = await collectMemberData(f.alice.id);
    const [report] = await db.insert(conflictReport).values({ communityId: f.community.id, reportedBy: f.bob.id, description: "About Alice" }).returning();
    await db.insert(conflictReportExclusion).values({ reportId: report.id, memberId: f.alice.id, addedBy: f.bob.id });
    await db.insert(holderObjection).values({
      communityId: f.community.id, taskId: task.id, holderMemberId: f.alice.id, raisedBy: f.bob.id, kind: "conduct", reason: "Careful", routedTo: "conflict_team", conflictReportId: report.id,
    });
    expect(await collectMemberData(f.alice.id)).toEqual(before);

    const bobs = await parts(f.bob.id);
    expect(bobs["Conflicts you reported"]).toMatchObject([{ description: "About Alice" }]);
    expect(bobs["Concerns you raised about somebody holding a task"]).toMatchObject([{ reason: "Careful", holderMember: "Alice" }]);
  });

  it("doesn't show by its dates that somebody raised a concern about them joining", async () => {
    const [lane] = await db.insert(admissionLane).values({ communityId: f.community.id, name: "Open application", kind: "public" }).returning();
    const [arrival] = await db.insert(admission).values({
      communityId: f.community.id, name: "Alice", email: "alice@example.org", laneId: lane.id, route: "application",
      admittedMemberId: f.alice.id, admittedAt: new Date(), token: "t", supportToken: "s",
    }).returning();
    const before = await collectMemberData(f.alice.id);
    const early = new Date("2026-01-02T03:04:05Z");
    await db.update(admission).set({ checkPassedAt: early, decisionRecordedAt: early }).where(sql`${admission.id} = ${arrival.id}`);
    const [check] = await db.insert(communityCheck).values({
      communityId: f.community.id, arrivalId: arrival.id, kind: "entry", onQuiet: "continue", windowHours: 72, deadline: new Date(), endedAt: early, endedAs: "cleared", endedById: f.bob.id,
    }).returning();
    await db.insert(communityCheckConcern).values({
      communityId: f.community.id, checkId: check.id, raisedById: f.bob.id, note: "Careful", resolution: "withdrawn", resolvedAt: early, resolvedById: f.bob.id,
    });
    expect(await collectMemberData(f.alice.id)).toEqual(before);
    // Taking your own back isn't settling somebody's, and how it ended isn't shown.
    const bobs = await parts(f.bob.id);
    expect(bobs["Concerns about somebody joining you settled"]).toBeUndefined();
    expect(bobs["Concerns you raised about somebody joining"] ?? Object.values(bobs).flat()).not.toEqual([]);
    expect(JSON.stringify(bobs)).not.toContain("withdrawn");
  });

  it("doesn't tell whoever took back an objection what its handlers did", async () => {
    const task = await insertTask(f.community.id, f.branch.id, f.bob.id);
    await db.insert(holderObjection).values({
      communityId: f.community.id, taskId: task.id, holderMemberId: f.alice.id, raisedBy: f.bob.id, kind: "conduct", reason: "Careful", routedTo: "admins",
      status: "withdrawn", resolvedAt: new Date(), resolvedBy: f.bob.id, pausedAt: new Date(),
    });
    const bobs = await parts(f.bob.id);
    expect(bobs["Concerns about a task holder you settled"]).toBeUndefined();
    expect(JSON.stringify(bobs)).not.toContain("pausedAt");
  });

  it("tells whoever reported a conflict how it ended, unless the app hides it from them", async () => {
    const [report] = await db.insert(conflictReport).values({
      communityId: f.community.id, reportedBy: f.alice.id, description: "Noise", acknowledgedBy: f.bob.id, acknowledgedAt: new Date(), resolvedAt: new Date(), resolutionNote: "Talked it through",
    }).returning();
    expect((await parts(f.alice.id))["How your conflict reports were taken up"]).toMatchObject([{ acknowledgedBy: "Bob", resolutionNote: "Talked it through" }]);
    await db.insert(conflictReportExclusion).values({ reportId: report.id, memberId: f.alice.id, addedBy: f.bob.id });
    expect(JSON.stringify(await parts(f.alice.id))).not.toContain("Talked");
  });

  it("says that support looked, and that a permission is paused, but not who or why", async () => {
    const task = await insertTask(f.community.id, f.branch.id, f.bob.id, { title: "Keys" });
    await db.insert(viewAsLog).values({ activatedBy: f.bob.id, targetMemberId: f.alice.id });
    const [objection] = await db.insert(holderObjection).values({
      communityId: f.community.id, taskId: task.id, holderMemberId: f.alice.id, raisedBy: f.bob.id, kind: "conduct", reason: "Careful", routedTo: "admins",
    }).returning();
    await db.insert(grantPause).values({ taskId: task.id, memberId: f.alice.id, objectionId: objection.id });
    const all = await parts(f.alice.id);
    expect(all["Times support looked at the app as you"]).toEqual([{ startedAt: expect.any(Date), endedAt: null }]);
    expect(all["Permissions of yours that are paused"]).toEqual([{ task: "Keys", pausedAt: expect.any(Date) }]);
    expect(JSON.stringify(all)).not.toMatch(/Careful|Bob/);
  });

  it("gives amounts of money as people write them", async () => {
    await db.insert(budgetEntry).values({ communityId: f.community.id, kind: "expense", amount: 7495, status: "confirmed", memberId: f.alice.id, submittedBy: f.alice.id, occurredOn: "2026-12-01", description: "Rope" } as unknown as typeof budgetEntry.$inferInsert);
    expect((await parts(f.alice.id))["Expenses, contributions and debts"]).toMatchObject([{ amount: 74.95 }]);
  });

  it("is a zip with a page to read, in which nobody's text is markup", async () => {
    await db.insert(contactMethod).values({ memberId: f.alice.id, type: "phone", value: "<script>alert(1)</script>" });
    const { filename, body } = await makeOwnDataCopy(f.alice);
    expect(filename).toMatch(/^orchard-data-\d{4}-\d\d-\d\d\.zip$/);
    const files = unzip(body);
    expect(Object.keys(files).sort()).toEqual(["README.html", "profile.json"]);
    expect(JSON.parse(files["profile.json"])["Contact details"][0].value).toBe("<script>alert(1)</script>");
    expect(files["README.html"]).toContain("&lt;script&gt;");
    expect(files["README.html"]).not.toContain("<script>");
    expect(files["README.html"]).not.toContain("An administrator made this copy");
  });

  describe("made by an administrator", () => {
    beforeEach(async () => {
      await holdAdminsTask(f.bob, f.branch.id);
    });

    it("has only what every member can already see, and says so", async () => {
      const [plain, secret, crisis, hours] = [
        await question("Pronouns"),
        await question("Health", { sensitive: true }),
        await question("Blood type", { emergencyAccess: true }),
        await question("Hours a week", { feedsCapacitySignal: true }),
      ];
      await answer(f.alice.id, plain.id, "she/her");
      await answer(f.alice.id, secret.id, "SENSITIVE");
      await answer(f.alice.id, crisis.id, "CRISIS");
      await answer(f.alice.id, hours.id, "CAPACITY");
      await answer(f.alice.id, (await question("Old", { archivedAt: new Date() })).id, "ARCHIVED");
      await db.insert(profileAnswer).values({ memberId: f.alice.id, questionId: (await question("Skipped")).id, status: "declined" });
      await db.update(member).set({ timeZone: "Europe/Brussels" }).where(sql`${member.id} = ${f.alice.id}`);
      await db.insert(contactMethod).values([
        { memberId: f.alice.id, type: "phone", value: "open-number" },
        { memberId: f.alice.id, type: "email", value: "EMERGENCY-ONLY", visibility: "emergency_only" },
        { memberId: f.alice.id, type: "signal", value: "GROUP-ONLY", visibility: "task_or_group_mates" },
      ]);
      await db.insert(memberIdentity).values({ memberId: f.alice.id, provider: "magic_link", providerSubject: "LOGIN", loginEmail: "LOGIN@example.org" });
      await db.insert(conflictReport).values({ communityId: f.community.id, reportedBy: f.alice.id, description: "REPORT" });

      const files = unzip((await makeDataCopyFor(f.bob, f.alice.id)).body);
      const everything = Object.values(files).join("\n");
      expect(everything).toContain("she/her");
      expect(everything).toContain("open-number");
      expect(everything).not.toMatch(/SENSITIVE|CRISIS|CAPACITY|ARCHIVED|Skipped|Brussels|EMERGENCY-ONLY|GROUP-ONLY|LOGIN|REPORT/);
      expect(files["README.html"]).toContain("An administrator made this copy");
      expect(files["README.html"]).toContain("Conflicts you reported");

      const own = Object.values(unzip((await makeOwnDataCopy(f.alice)).body)).join("\n");
      for (const word of ["SENSITIVE", "CRISIS", "CAPACITY", "ARCHIVED", "Skipped", "Brussels", "EMERGENCY-ONLY", "GROUP-ONLY", "LOGIN", "REPORT"]) expect(own).toContain(word);
    });

    it("is recorded where every member can see it, and shown to the person", async () => {
      await makeDataCopyFor(f.bob, f.alice.id);
      const rows = await db.select().from(settingsChange).where(sql`${settingsChange.entity} = 'member_data'`);
      expect(rows).toMatchObject([{ actorId: f.bob.id, entityId: f.alice.id, entityLabel: "Alice", action: "copied" }]);
      expect(await listCopiesMadeOf(f.alice.id)).toMatchObject([{ by: "Bob" }]);
      expect(await listCopiesMadeOf(f.bob.id)).toEqual([]);
    });

    it("is refused to anyone else, for oneself, and for a stranger", async () => {
      await expect(makeDataCopyFor(f.alice, f.bob.id)).rejects.toThrow(ForbiddenError);
      await expect(makeDataCopyFor(f.bob, f.bob.id)).rejects.toThrow(AppError);
      await expect(makeDataCopyFor(f.bob, crypto.randomUUID())).rejects.toThrow(NotFoundError);
    });
  });

  it("can't be made for others while nobody holds the Admins task, when every member passes as an admin", async () => {
    await expect(makeDataCopyFor(f.alice, f.bob.id)).rejects.toThrow(ForbiddenError);
  });
});

describe("a member's own engagement record", () => {
  it("is the level a coordinator sees, with what it is counted from", async () => {
    await resetDatabase();
    const f = await createFixtures();
    const kim = await insertMember(f.community.id, "Kim");
    const task = await insertTask(f.community.id, f.branch.id, f.bob.id, { title: "Keys" });
    await db.insert(engagementEvent).values([
      { memberId: kim.id, kind: "nudge_ignored", taskId: task.id },
      { memberId: kim.id, kind: "call_summary_unread_past_window" },
      { memberId: kim.id, kind: "nudge_ignored", taskId: task.id, resolvedAt: new Date() },
      { memberId: f.bob.id, kind: "nudge_ignored" },
    ]);
    const own = await getOwnEngagement(kim);
    expect(own).toMatchObject({ level: "soft_flag", settledCount: 1 });
    expect(own.open.map((e) => [e.kind, e.taskTitle]).sort()).toEqual([["call_summary_unread_past_window", null], ["nudge_ignored", "Keys"]]);
    const [alice] = await db.select().from(member).where(sql`${member.id} = ${f.alice.id}`);
    expect(await getOwnEngagement(alice)).toEqual({ level: "none", open: [], settledCount: 0 });
  });
});
