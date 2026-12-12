"use client";

import { useState, useTransition } from "react";
import type { EntryImportRow, ImportChoices, ImportPreview, LineImportRow } from "@/lib/budget";
import { Banner, BUTTON_GHOST, BUTTON_PRIMARY, CARD, INPUT, LABEL, Tag } from "@/components/ui/kit";
import { formatMoney } from "@/lib/money";
import { importAction, previewImportAction } from "./actions";

// The two steps of an import (B15), on one page: paste or upload, then a table
// of every row with what it becomes and what's wrong with it. Changing a row's
// line asks the server again, so its problems are always the server's own; the
// import itself reads the text once more and refuses if a ticked row has one.

const META = "text-[length:var(--text-meta)] text-[var(--text-muted)]";

const KIND_LABEL: Record<NonNullable<EntryImportRow["kind"]>, string> = {
  expense: "Expense",
  income: "Income",
  contribution: "Contribution",
};

export default function ImportForm({ budgetCycleId, cycleScope }: { budgetCycleId: string; cycleScope: string }) {
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [choices, setChoices] = useState<ImportChoices>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function read(nextChoices: ImportChoices) {
    startTransition(async () => {
      const result = await previewImportAction(budgetCycleId, text, nextChoices);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setError(null);
      setPreview(result.preview);
    });
  }

  function choose(row: number, change: { include?: boolean; lineId?: string }) {
    const next = { ...choices, [String(row)]: { ...choices[String(row)], ...change } };
    setChoices(next);
    // Ticking needs no new reading; a line changes what the row is checked against.
    if (change.lineId !== undefined) read(next);
    else if (preview) {
      setPreview({
        ...preview,
        rows: (preview.rows as (EntryImportRow | LineImportRow)[]).map((r) =>
          r.row === row ? { ...r, include: change.include ?? r.include } : r,
        ),
      } as ImportPreview);
    }
  }

  function submit() {
    startTransition(async () => {
      const result = await importAction(budgetCycleId, cycleScope, text, choices);
      if (result && "error" in result) setError(result.error);
    });
  }

  if (!preview) {
    return (
      <div className={`${CARD} space-y-4`}>
        {error && <Banner tone="danger">{error}</Banner>}
        <p className={META}>
          The first row names the columns. For expenses and money in: <strong>Date</strong>, <strong>Amount</strong> (or{" "}
          <strong>Amount in</strong> and <strong>Amount out</strong>), and any of <strong>Category</strong> or{" "}
          <strong>Line</strong>, <strong>Description</strong>, <strong>Paid by</strong>, <strong>Receipt</strong> and{" "}
          <strong>Reimbursed?</strong>. For a plan: <strong>Section</strong>, <strong>Line</strong> and{" "}
          <strong>Estimate</strong>. Other columns are left alone. Dates are read day first (24-04-2026).
        </p>
        <label className="block space-y-1.5">
          <span className={LABEL}>Paste from a spreadsheet</span>
          <textarea
            className={`${INPUT} min-h-[220px] font-mono text-[length:var(--text-meta)]`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={"Date\tCategory\tDescription\tAmount out\tPaid by\tReceipt\n24-04-2026\tPower\tPower cord\t74,95\tAsh\tYes"}
          />
        </label>
        <label className="block space-y-1.5">
          <span className={LABEL}>Or upload a CSV</span>
          <input
            type="file"
            accept=".csv,.tsv,.txt,text/csv,text/plain"
            className={META}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (file) setText(await file.text());
            }}
          />
        </label>
        <button type="button" className={BUTTON_PRIMARY} disabled={pending || !text.trim()} onClick={() => read({})}>
          {pending ? "Reading…" : "Preview the import"}
        </button>
      </div>
    );
  }

  const rows = preview.rows as (EntryImportRow | LineImportRow)[];
  const ticked = rows.filter((r) => r.include);
  const blocked = rows.filter((r) => r.problems.length > 0);
  const warned = rows.filter((r) => r.problems.length === 0 && r.warnings.length > 0);
  const tickedBlocked = ticked.filter((r) => r.problems.length > 0);

  return (
    <div className="space-y-4">
      {error && <Banner tone="danger">{error}</Banner>}
      <div className={`${CARD} space-y-2`}>
        <p className="text-[length:var(--text-body)] text-[var(--text)]">
          {rows.length} {preview.kind === "lines" ? "lines" : "rows"} read: <strong>{ticked.length} to import</strong>
          {blocked.length > 0 && <>, {blocked.length} with a problem (left out)</>}
          {warned.length > 0 && <>, {warned.length} that look like something else (left out unless you tick them)</>}.
        </p>
        <p className={META}>
          Columns used: {preview.columns.join(", ")}
          {preview.ignoredColumns.length > 0 && <> · left alone: {preview.ignoredColumns.join(", ")}</>}
        </p>
        {preview.kind === "entries" && !preview.asHolder && (
          <p className={META}>
            What you import waits for the budget&apos;s holder, as anything you add does — except expenses in a section
            you manage.
          </p>
        )}
        {preview.kind === "entries" && preview.lines.length > 0 && (
          <p className={META}>
            Each row&apos;s line is a guess from its category and description where the sheet doesn&apos;t name one —
            check them.
          </p>
        )}
        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            className={BUTTON_PRIMARY}
            disabled={pending || ticked.length === 0 || tickedBlocked.length > 0}
            onClick={submit}
          >
            {pending ? "Working…" : `Import ${ticked.length} ${ticked.length === 1 ? "row" : "rows"}`}
          </button>
          <button
            type="button"
            className={BUTTON_GHOST}
            disabled={pending}
            onClick={() => {
              setPreview(null);
              setChoices({});
              setError(null);
            }}
          >
            Start over
          </button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--border)]">
        <table className="w-full border-collapse text-left text-[length:var(--text-meta)]">
          <thead className="bg-[var(--surface-sunken,var(--surface))] text-[var(--text-muted)]">
            {preview.kind === "entries" ? (
              <tr>
                <th className="p-2">Import</th>
                <th className="p-2">Row</th>
                <th className="p-2">Date</th>
                <th className="p-2">What</th>
                <th className="p-2 text-right">Amount</th>
                <th className="p-2">Paid by</th>
                <th className="p-2">Line</th>
                <th className="p-2">Notes</th>
              </tr>
            ) : (
              <tr>
                <th className="p-2">Import</th>
                <th className="p-2">Row</th>
                <th className="p-2">Section</th>
                <th className="p-2">Line</th>
                <th className="p-2 text-right">Estimate</th>
                <th className="p-2">Notes</th>
              </tr>
            )}
          </thead>
          <tbody>
            {preview.kind === "entries"
              ? preview.rows.map((r) => (
                  <EntryRowView key={r.row} r={r} lines={preview.lines} pending={pending} choose={choose} />
                ))
              : preview.rows.map((r) => <LineRowView key={r.row} r={r} pending={pending} choose={choose} />)}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Include({
  r,
  pending,
  choose,
}: {
  r: EntryImportRow | LineImportRow;
  pending: boolean;
  choose: (row: number, change: { include?: boolean }) => void;
}) {
  return (
    <input
      type="checkbox"
      aria-label={`Import row ${r.row}`}
      checked={r.include}
      disabled={pending || (r.problems.length > 0 && !r.include)}
      onChange={(e) => choose(r.row, { include: e.target.checked })}
    />
  );
}

function Notes({ r }: { r: EntryImportRow | LineImportRow }) {
  return (
    <div className="space-y-1">
      {r.problems.map((p) => (
        <div key={p} className="text-[var(--danger)]">
          {p}
        </div>
      ))}
      {r.warnings.map((w) => (
        <div key={w} className="text-[var(--warning)]">
          {w}
        </div>
      ))}
    </div>
  );
}

function EntryRowView({
  r,
  lines,
  pending,
  choose,
}: {
  r: EntryImportRow;
  lines: { id: string; label: string; sectionName: string; direction: "cost" | "income" }[];
  pending: boolean;
  choose: (row: number, change: { include?: boolean; lineId?: string }) => void;
}) {
  const direction = r.kind === "income" ? "income" : r.kind === "expense" ? "cost" : null;
  const options = direction ? lines.filter((l) => l.direction === direction) : [];
  const tone = r.problems.length > 0 ? "bg-[var(--danger-soft)]" : r.warnings.length > 0 ? "bg-[var(--warning-soft)]" : "";
  return (
    <tr className={`border-t border-[var(--border)] align-top ${tone}`}>
      <td className="p-2">
        <Include r={r} pending={pending} choose={choose} />
      </td>
      <td className="p-2 text-[var(--text-muted)]">{r.row}</td>
      <td className="whitespace-nowrap p-2">{r.occurredOn ?? "—"}</td>
      <td className="p-2">
        <div className="text-[var(--text)]">{r.description || "—"}</div>
        <div className="flex flex-wrap gap-1 pt-0.5">
          {r.kind && r.kind !== "expense" && <Tag tone="accent">{KIND_LABEL[r.kind]}</Tag>}
          {r.receipt === "missing" && <Tag tone="warning">Receipt missing</Tag>}
          {r.asContribution && <Tag>Counts as contribution</Tag>}
          {r.paidBack && <Tag tone="success">Paid back</Tag>}
        </div>
      </td>
      <td className="whitespace-nowrap p-2 text-right tabular-nums">{r.amount !== null ? formatMoney(r.amount) : "—"}</td>
      <td className="p-2">
        {r.payer.kind === "member" ? r.payer.name : r.payer.kind === "pot" ? "Event account" : r.payerText || "—"}
      </td>
      <td className="p-2">
        {direction ? (
          <select
            aria-label={`Line for row ${r.row}`}
            className={`${INPUT} min-w-[180px] py-1`}
            value={r.lineId ?? ""}
            disabled={pending}
            onChange={(e) => choose(r.row, { lineId: e.target.value })}
          >
            <option value="">No line</option>
            {options.map((l) => (
              <option key={l.id} value={l.id}>
                {l.sectionName}: {l.label}
              </option>
            ))}
          </select>
        ) : (
          <span className="text-[var(--text-muted)]">—</span>
        )}
        {r.category && <div className="pt-0.5 text-[var(--text-muted)]">Sheet: {r.category}</div>}
        {r.lineMatch === "guessed" && <div className="text-[var(--text-muted)]">Guessed</div>}
      </td>
      <td className="p-2">
        <Notes r={r} />
      </td>
    </tr>
  );
}

function LineRowView({
  r,
  pending,
  choose,
}: {
  r: LineImportRow;
  pending: boolean;
  choose: (row: number, change: { include?: boolean }) => void;
}) {
  const tone = r.problems.length > 0 ? "bg-[var(--danger-soft)]" : r.warnings.length > 0 ? "bg-[var(--warning-soft)]" : "";
  return (
    <tr className={`border-t border-[var(--border)] align-top ${tone}`}>
      <td className="p-2">
        <Include r={r} pending={pending} choose={choose} />
      </td>
      <td className="p-2 text-[var(--text-muted)]">{r.row}</td>
      <td className="p-2">
        {r.section || "—"} {!r.sectionId && r.section && <Tag tone="accent">New section</Tag>}
      </td>
      <td className="p-2">
        {r.label || "—"}
        {r.note && <div className="text-[var(--text-muted)]">{r.note}</div>}
      </td>
      <td className="whitespace-nowrap p-2 text-right tabular-nums">{r.amount !== null ? formatMoney(r.amount) : "—"}</td>
      <td className="p-2">
        <Notes r={r} />
      </td>
    </tr>
  );
}
