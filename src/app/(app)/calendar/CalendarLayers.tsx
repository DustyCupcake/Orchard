"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CaretDownIcon, CaretRightIcon } from "@phosphor-icons/react";
import {
  LAYER_GROUPS,
  layerState,
  nextToggleValue,
  resolveVisibility,
  serializeOverrides,
  summarizeVisible,
  toggleLayer,
  type LayerKey,
  type LayerNode,
  type LayerOverrides,
  type LayerState,
} from "@/lib/calendar/layers";
import { BUTTON_GHOST, CARD } from "@/components/ui/kit";

// The calendar's own layer choices (docs/plans/archive/calendar-layers-plan.md §4). The
// view scope only sets which layers start on; what is ticked here is written to
// the URL as `on` / `off` overrides, so the choice can be shared and survives
// reloads, and the server filters with exactly the same rules (the tree and
// resolution come from src/lib/calendar/layers.ts on both sides).

const MAX_NAMED_EVENTS = 3;

function Checkbox({ state, label, onChange }: { state: LayerState; label: string; onChange: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === "mixed";
  }, [state]);
  return (
    <label className="flex min-w-0 items-center gap-2 text-[length:var(--text-body)] text-[var(--text)]">
      <input
        ref={ref}
        type="checkbox"
        checked={state === "on"}
        onChange={onChange}
        className="shrink-0 accent-[var(--accent-1)]"
      />
      <span className="truncate">{label}</span>
    </label>
  );
}

export default function CalendarLayers({
  nodes,
  order,
  overrides,
}: {
  nodes: Record<LayerKey, LayerNode>;
  order: LayerKey[];
  overrides: { on: string[]; off: string[] };
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tree = { nodes, order };

  // The overrides as last asked for. A second click before navigation lands would
  // otherwise start from the old URL and undo the first (the same guard the
  // board's filters use); `base` ties the pending choice to the URL it was made on.
  const committed = searchParams.toString();
  const [pending, setPending] = useState<{ base: string; on: string[]; off: string[] } | null>(null);
  const current = pending && pending.base === committed ? pending : overrides;
  const currentOverrides: LayerOverrides = { on: new Set(current.on), off: new Set(current.off) };
  const visible = resolveVisibility(tree, currentOverrides);

  const [open, setOpen] = useState(false);
  // Which layers are opened out. Events in view start open; the rest start collapsed.
  const [expanded, setExpanded] = useState<Set<LayerKey>>(new Set([LAYER_GROUPS.view]));
  const toggleExpanded = (key: LayerKey) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  function go(next: LayerOverrides) {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("on");
    params.delete("off");
    const serialized = serializeOverrides(next);
    // The values are keys and commas only; written out raw so the URL stays readable.
    const layerQuery = [serialized.on && `on=${serialized.on}`, serialized.off && `off=${serialized.off}`]
      .filter(Boolean)
      .join("&");
    const query = [params.toString(), layerQuery].filter(Boolean).join("&");
    setPending({ base: committed, on: [...next.on], off: [...next.off] });
    router.replace(query ? `/calendar?${query}` : "/calendar", { scroll: false });
  }

  const toggle = (key: LayerKey) =>
    go(toggleLayer(tree, currentOverrides, key, nextToggleValue(layerState(tree, visible, key))));

  const summary = summarizeVisible(tree, visible);
  const named = summary.events.slice(0, MAX_NAMED_EVENTS);
  const summaryText = [
    summary.community !== "off" ? (summary.community === "mixed" ? "Part of the community layer" : "Community") : null,
    ...named,
    summary.events.length > named.length ? `${summary.events.length - named.length} more` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const hasOverrides = currentOverrides.on.size + currentOverrides.off.size > 0;

  // A plain function, not a component: a component defined here would be a new type
  // on every render and remount (and drop the focus of) the checkbox just clicked.
  function renderRow(nodeKey: LayerKey, depth: number) {
    const node = nodes[nodeKey];
    const hasChildren = node.children.length > 0;
    const isOpen = expanded.has(nodeKey);
    return (
      <li key={nodeKey}>
        <div className="flex items-center gap-1" style={{ paddingLeft: depth * 20 }}>
          {hasChildren ? (
            <button
              type="button"
              onClick={() => toggleExpanded(nodeKey)}
              aria-expanded={isOpen}
              aria-label={`${isOpen ? "Collapse" : "Expand"} ${node.label}`}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-muted)] hover:text-[var(--text)]"
            >
              {isOpen ? <CaretDownIcon size={14} /> : <CaretRightIcon size={14} />}
            </button>
          ) : (
            <span className="h-6 w-6 shrink-0" aria-hidden />
          )}
          <Checkbox state={layerState(tree, visible, nodeKey)} label={node.label} onChange={() => toggle(nodeKey)} />
        </div>
        {hasChildren && isOpen && (
          <ul className="mt-0.5 flex flex-col gap-0.5">
            {node.children.map((child) => renderRow(child, depth + 1))}
          </ul>
        )}
      </li>
    );
  }

  // Groups with no events in them have nothing to choose, so they leave the panel.
  const groups = [LAYER_GROUPS.community, LAYER_GROUPS.view, LAYER_GROUPS.others, LAYER_GROUPS.closed].filter(
    (g) => g === LAYER_GROUPS.community || nodes[g].children.length > 0,
  );

  return (
    <section className={`mt-4 ${CARD} !p-3`} aria-label="Calendar layers">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="flex min-w-0 items-center gap-1.5 text-left text-[length:var(--text-body)] text-[var(--text)]"
        >
          {open ? <CaretDownIcon size={14} /> : <CaretRightIcon size={14} />}
          <span className="font-medium">Layers</span>
          <span className="truncate text-[var(--text-muted)]">{summaryText || "Nothing showing"}</span>
        </button>
        {hasOverrides && (
          <button type="button" onClick={() => go({ on: new Set(), off: new Set() })} className={BUTTON_GHOST}>
            Back to this view&rsquo;s defaults
          </button>
        )}
      </div>
      {open && (
        <ul className="mt-3 grid gap-x-8 gap-y-3 md:grid-cols-2">
          {groups.map((g) => renderRow(g, 0))}
        </ul>
      )}
    </section>
  );
}
