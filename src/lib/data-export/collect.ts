import { and, asc, getTableColumns, inArray } from "drizzle-orm";
import { getTableConfig, type PgColumn, type PgTable } from "drizzle-orm/pg-core";
import { db, type Tx } from "@/db";
import { form, formResponse } from "@/db/schema";
import { CENTS_PER_UNIT } from "../money";
import { labelsFor } from "./labels";
import { AREAS, SOURCES, type AreaKey, type Source } from "./sources";

export type ExportedRow = Record<string, unknown>;
export type ExportedArea = { key: AreaKey; title: string; parts: { title: string; rows: ExportedRow[] }[] };

const MONEY = new Set(["amount", "totalAmount", "approvedAmount", "requestedContributionPerMember", "contributionSignal"]);

/** The table each of a table's foreign-key columns points at, by its name in code. */
export function foreignTables(table: PgTable): Map<string, string> {
  const keys = new Map(Object.entries(getTableColumns(table)).map(([key, column]) => [column.name, key]));
  const out = new Map<string, string>();
  for (const fk of getTableConfig(table).foreignKeys) {
    const { columns, foreignTable } = fk.reference();
    if (columns.length === 1) out.set(keys.get(columns[0].name)!, getTableConfig(foreignTable).name);
  }
  return out;
}

/** "taskId" holds a task's title once it is looked up, so it is called "task". */
const shownName = (key: string) => key.replace(/Ids?$/, (m) => (m === "Ids" ? "s" : ""));

const inUnits = (value: unknown) => (typeof value === "number" ? value / CENTS_PER_UNIT : value);

async function readSource(tx: Tx, source: Source, memberId: string, forAdmin: boolean): Promise<ExportedRow[]> {
  const all = getTableColumns(source.table) as Record<string, PgColumn>;
  const columns = forAdmin ? source.admin!.columns : source.columns;
  const selected = Object.fromEntries(columns.map((k) => [k, all[k]]));
  const oldestFirst = columns.map((k) => all[k]).find((c) => c.dataType === "date");
  const query = tx
    .select(selected)
    .from(source.table)
    .where(and(source.where(memberId), forAdmin ? source.admin!.where?.() : undefined));
  const rows: ExportedRow[] = await (oldestFirst ? query.orderBy(asc(oldestFirst)) : query);
  if (rows.length === 0) return [];

  if (source.table === formResponse) await nameFormFields(tx, rows);

  const pointsAt = foreignTables(source.table);
  for (const [key, table] of Object.entries(source.names ?? {})) pointsAt.set(key, table);
  const labels = new Map<string, Map<string, string>>();
  for (const key of columns) {
    const table = pointsAt.get(key);
    if (!table) continue;
    const ids = new Set(rows.flatMap((r) => r[key] ?? []) as string[]);
    labels.set(key, await labelsFor(tx, table, [...ids]));
  }

  return rows.map((row) =>
    Object.fromEntries(
      columns.map((key) => {
        const value = row[key];
        const names = labels.get(key);
        if (names) {
          const name = (id: unknown) => names.get(String(id)) ?? "(no longer here)";
          return [shownName(key), value === null ? null : Array.isArray(value) ? value.map(name) : name(value)];
        }
        if (MONEY.has(key)) return [key, inUnits(value)];
        if (key === "lineItems" && Array.isArray(value)) return [key, value.map((i) => ({ ...i, amount: inUnits(i?.amount) }))];
        return [key, value];
      }),
    ),
  );
}

/** A response is stored under each field's key; the form says what was asked. */
async function nameFormFields(tx: Tx, rows: ExportedRow[]) {
  const forms = await tx
    .select({ id: form.id, fields: form.fields })
    .from(form)
    .where(inArray(form.id, [...new Set(rows.map((r) => r.formId as string))]));
  const asked = new Map(
    forms.map((f) => [f.id, new Map((f.fields as { key: string; label: string }[]).map((field) => [field.key, field.label]))]),
  );
  for (const row of rows) {
    const labels = asked.get(row.formId as string);
    row.values = Object.entries((row.values ?? {}) as Record<string, unknown>).map(([key, answer]) => ({
      question: labels?.get(key) ?? key,
      answer,
    }));
  }
}

/**
 * Everything about one member, by area, leaving out what is empty. One
 * snapshot of the database, so no two parts disagree about the same moment.
 */
export async function collectMemberData(memberId: string, { forAdmin = false } = {}): Promise<ExportedArea[]> {
  return db.transaction(
    async (tx) => {
      const areas: ExportedArea[] = AREAS.map((a) => ({ ...a, parts: [] }));
      for (const source of SOURCES) {
        if (forAdmin && !source.admin) continue;
        const rows = await readSource(tx, source, memberId, forAdmin);
        if (rows.length > 0) areas.find((a) => a.key === source.area)!.parts.push({ title: source.title, rows });
      }
      return areas.filter((a) => a.parts.length > 0);
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
