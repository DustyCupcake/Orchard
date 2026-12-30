"use client";

import { useState } from "react";
import { Field, Fieldset } from "@/components/ui/Form";
import { BUTTON_SECONDARY, CheckField, INPUT } from "@/components/ui/kit";

type ReassignmentItem = {
  id: string;
  title: string;
  branchNameHint: string;
};

type BranchOption = {
  id: string;
  name: string;
};

/**
 * The board's bulk-selection idea, adapted to this one-time review
 * screen. The final server action accepts both the selected IDs and the
 * chosen destination, so a reviewer can either use "Apply to selected"
 * for immediate feedback or simply confirm the form after choosing a
 * bulk destination. Per-task selects still take precedence.
 */
export default function ReassignmentBulkSelect({
  items,
  branches,
}: {
  items: ReassignmentItem[];
  branches: BranchOption[];
}) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [branchId, setBranchId] = useState("");

  const allSelected = selected.size === items.length && items.length > 0;
  const toggle = (id: string, on: boolean) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const setAll = (on: boolean) => {
    setSelected(on ? new Set(items.map((item) => item.id)) : new Set());
  };
  const applyToSelected = () => {
    if (!branchId) return;
    for (const item of items) {
      if (!selected.has(item.id)) continue;
      const select = document.getElementById(`item-branch-${item.id}`) as HTMLSelectElement | null;
      if (select) select.value = branchId;
    }
  };

  return (
    <Fieldset legend="Several at once" description="Pick a branch and the tasks that go there. A choice made for one task below wins.">
      <Field id="bulkBranchId" label="Branch">
        <select name="bulkBranchId" value={branchId} onChange={(event) => setBranchId(event.target.value)} className={INPUT}>
          <option value="">Choose a branch</option>
          {branches.map((branch) => (
            <option key={branch.id} value={branch.id}>
              {branch.name}
            </option>
          ))}
        </select>
      </Field>
      <div className="flex flex-col gap-2">
        <label className="flex items-center gap-2 text-[length:var(--text-body)] font-medium text-[var(--text)]">
          <input type="checkbox" checked={allSelected} onChange={(event) => setAll(event.target.checked)} />
          Select all tasks
        </label>
        {items.map((item) => (
          <CheckField
            key={item.id}
            name="bulkItemIds"
            value={item.id}
            checked={selected.has(item.id)}
            onChange={(on) => toggle(item.id, on)}
            label={
              <span>
                {item.title} <span className="text-[var(--text-muted)]">(was &ldquo;{item.branchNameHint}&rdquo;)</span>
              </span>
            }
          />
        ))}
      </div>
      <button
        type="button"
        onClick={applyToSelected}
        disabled={!branchId || selected.size === 0}
        className={`${BUTTON_SECONDARY} w-fit`}
      >
        Apply to selected ({selected.size})
      </button>
    </Fieldset>
  );
}
