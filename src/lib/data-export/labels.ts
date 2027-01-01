import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db";

// An id means nothing to the person reading their data, so each is replaced by
// what it points at. `t` is the row; every expression is a constant of ours.
export const LABELS: Readonly<Record<string, string>> = {
  member: "t.name",
  branch: "t.name",
  cycle: "t.name",
  phase: "t.name",
  tier: "t.name",
  task: "t.title",
  admission_lane: "t.name",
  admission: "coalesce(t.name, t.email)",
  profile_question: "t.label",
  profile_answer: "(select q.label from profile_question q where q.id = t.question_id)",
  consent_purpose: "t.label",
  trait_axis: "t.low_label || ' to ' || t.high_label",
  agent_token: "t.label",
  browse_interest:
    "(select m.name from member m where m.id = t.member_id) || ', for ' || (select k.title from task k where k.id = t.task_id)",
  community_check: "(select coalesce(a.name, a.email) from admission a where a.id = t.arrival_id)",
  shift_occurrence:
    "(select s.title from shift_series s where s.id = t.series_id) || ', ' || to_char(t.starts_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC'",
  event_proposal: "t.title",
  calendar_event: "t.title",
  placement: "t.label",
  scheduling_poll: "t.title",
  call_summary: "(select p.title from scheduling_poll p where p.id = t.poll_id)",
  meal: "concat_ws(', ', t.label, t.date::text)",
  menu_plan: "t.title",
  recipe: "t.title",
  dish: "t.name",
  food_idea: "t.title",
  budget_cycle: "t.title",
  budget_proposal: "t.title",
  budget_line: "t.label",
  budget_entry: "coalesce(t.description, t.kind::text)",
  question: "t.text",
  form: "t.title",
  assembly: "t.title",
  assembly_question: "t.text",
  wiki_page: "t.title",
  content_document: "t.key",
};

export async function labelsFor(tx: Tx, table: string, ids: readonly string[]): Promise<Map<string, string>> {
  const expression = LABELS[table];
  if (!expression || ids.length === 0) return new Map();
  const out = new Map<string, string>();
  // Postgres takes at most 65,535 parameters in one statement.
  for (let i = 0; i < ids.length; i += 10_000) {
    const list: SQL = sql.join(ids.slice(i, i + 10_000).map((id) => sql`${id}`), sql`, `);
    const rows = (await tx.execute(
      sql`select t.id::text as id, (${sql.raw(expression)})::text as label from ${sql.identifier(table)} t where t.id in (${list})`,
    )) as unknown as { id: string; label: string | null }[];
    for (const r of rows) if (r.label !== null) out.set(r.id, r.label);
  }
  return out;
}
