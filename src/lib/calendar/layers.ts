// The calendar's layer model — docs/plans/archive/calendar-layers-plan.md §3.
//
// The calendar is the one screen that deliberately does NOT follow the view
// scope strictly: the scope only decides which layers start switched on, and
// the member's own choices sit on top as overrides. Everything here is pure
// (no database, no request) so the rules can be tested on their own and the
// page can render its panel from the very resolution it filtered with.
//
// The tree:
//
//   community   Assemblies · Input rounds · … · Yours
//   view        the event(s) in view        ┐ each event holds an
//   others      open events not in view     ├ "event-wide" layer plus one
//   closed      closed events not in view   ┘ layer per branch
//
// A layer is visible when it has an override, else when its default says so:
// community and view default on, others off, closed *follows others* until the
// member sets it explicitly, and an event or a leaf inherits its parent.

export type LayerKey = string;

/** Sub-layers of the community layer — the community-wide things with a date. */
export const COMMUNITY_LAYER_KINDS = [
  { kind: "assemblies", label: "Assemblies" },
  { kind: "input_rounds", label: "Input rounds" },
  { kind: "polls", label: "Scheduling polls" },
  { kind: "community_events", label: "Community events" },
  { kind: "community_budget", label: "Community budget" },
  { kind: "birthdays", label: "Birthdays" },
  { kind: "yours", label: "Yours, not tied to an event" },
] as const;
export type CommunityLayerKind = (typeof COMMUNITY_LAYER_KINDS)[number]["kind"];

export const LAYER_GROUPS = {
  community: "community",
  view: "view",
  others: "others",
  closed: "closed",
} as const;
const GROUP_ORDER: LayerKey[] = [LAYER_GROUPS.community, LAYER_GROUPS.view, LAYER_GROUPS.others, LAYER_GROUPS.closed];
const GROUP_LABELS: Record<LayerKey, string> = {
  community: "Community",
  view: "Events in view",
  others: "Other events",
  closed: "Closed events",
};

export const communityLayerKey = (kind: CommunityLayerKind): LayerKey => `c:${kind}`;
export const eventLayerKey = (eventId: string): LayerKey => `e:${eventId}`;
export const eventWideLayerKey = (eventId: string): LayerKey => `e:${eventId}:wide`;
export const branchLayerKey = (eventId: string, branchId: string): LayerKey => `e:${eventId}:b:${branchId}`;

/** Where a calendar entry sits. Stamped on each entry by whatever read it. */
export type EntryLayer = { community: CommunityLayerKind } | { eventId: string; branchId?: string | null };

export function entryLayerKey(layer: EntryLayer): LayerKey {
  if ("community" in layer) return communityLayerKey(layer.community);
  return layer.branchId ? branchLayerKey(layer.eventId, layer.branchId) : eventWideLayerKey(layer.eventId);
}

export interface LayerEvent {
  id: string;
  name: string;
  closed: boolean;
  /** The branches with something dated in this event, in the order to show them. */
  branches: { id: string; name: string }[];
}

export interface LayerNode {
  key: LayerKey;
  label: string;
  level: "group" | "event" | "leaf";
  parent: LayerKey | null;
  children: LayerKey[];
}

export interface LayerTree {
  nodes: Record<LayerKey, LayerNode>;
  /** Every key, parents before children, in the order a panel lists them. */
  order: LayerKey[];
}

export function buildLayerTree({
  events,
  inView,
}: {
  events: LayerEvent[];
  /** The event ids the view scope covers: the selected event, or every active event. */
  inView: string[];
}): LayerTree {
  const nodes: Record<LayerKey, LayerNode> = {};
  const order: LayerKey[] = [];
  const add = (node: Omit<LayerNode, "children">) => {
    nodes[node.key] = { ...node, children: [] };
    order.push(node.key);
    if (node.parent) nodes[node.parent].children.push(node.key);
  };

  const viewIds = new Set(inView);
  const groupOf = (e: LayerEvent) => (viewIds.has(e.id) ? LAYER_GROUPS.view : e.closed ? LAYER_GROUPS.closed : LAYER_GROUPS.others);

  for (const groupKey of GROUP_ORDER) {
    add({ key: groupKey, label: GROUP_LABELS[groupKey], level: "group", parent: null });
    if (groupKey === LAYER_GROUPS.community) {
      for (const { kind, label } of COMMUNITY_LAYER_KINDS) {
        add({ key: communityLayerKey(kind), label, level: "leaf", parent: groupKey });
      }
      continue;
    }
    for (const event of events.filter((e) => groupOf(e) === groupKey)) {
      const key = eventLayerKey(event.id);
      add({ key, label: event.name, level: "event", parent: groupKey });
      add({ key: eventWideLayerKey(event.id), label: "Event-wide", level: "leaf", parent: key });
      for (const branch of event.branches) {
        add({ key: branchLayerKey(event.id, branch.id), label: branch.name, level: "leaf", parent: key });
      }
    }
  }
  return { nodes, order };
}

// ---- Overrides -----------------------------------------------------------

/** The member's own choices, as a difference from the defaults. */
export interface LayerOverrides {
  on: Set<LayerKey>;
  off: Set<LayerKey>;
}

export const NO_OVERRIDES: LayerOverrides = { on: new Set(), off: new Set() };

type ParamValue = string | string[] | undefined;

function splitKeys(value: ParamValue): string[] {
  const parts = Array.isArray(value) ? value : value ? [value] : [];
  return parts.flatMap((p) => p.split(",")).map((k) => k.trim()).filter(Boolean);
}

/** `?on=a,b&off=c` → overrides. Whatever a URL carries is accepted; `normalizeOverrides` cleans it up. */
export function parseOverrides(params: { on?: ParamValue; off?: ParamValue }): LayerOverrides {
  return { on: new Set(splitKeys(params.on)), off: new Set(splitKeys(params.off)) };
}

/** Overrides → the `on` / `off` query values, sorted so the same choice is always the same URL. */
export function serializeOverrides(overrides: LayerOverrides): { on?: string; off?: string } {
  const out: { on?: string; off?: string } = {};
  if (overrides.on.size > 0) out.on = [...overrides.on].sort().join(",");
  if (overrides.off.size > 0) out.off = [...overrides.off].sort().join(",");
  return out;
}

/**
 * Drops keys the tree doesn't have (an event or branch that is gone, a hand-edited
 * URL) and settles a key in both lists in favour of hiding it.
 */
export function normalizeOverrides(tree: LayerTree, overrides: LayerOverrides): LayerOverrides {
  const off = new Set([...overrides.off].filter((k) => tree.nodes[k]));
  const on = new Set([...overrides.on].filter((k) => tree.nodes[k] && !off.has(k)));
  return { on, off };
}

// ---- Resolution ----------------------------------------------------------

/** Every layer's effective visibility under these overrides. */
export function resolveVisibility(tree: LayerTree, overrides: LayerOverrides): Map<LayerKey, boolean> {
  const visible = new Map<LayerKey, boolean>();
  for (const key of tree.order) {
    const node = tree.nodes[key];
    let inherited: boolean;
    if (key === LAYER_GROUPS.community || key === LAYER_GROUPS.view) inherited = true;
    else if (key === LAYER_GROUPS.others) inherited = false;
    // Closed events start out matching the other events, until set on their own.
    else if (key === LAYER_GROUPS.closed) inherited = visible.get(LAYER_GROUPS.others) ?? false;
    else inherited = visible.get(node.parent!) ?? false;
    visible.set(key, overrides.off.has(key) ? false : overrides.on.has(key) ? true : inherited);
  }
  return visible;
}

/**
 * Whether an entry shows. A branch layer the tree doesn't list falls back to its
 * event's event-wide layer; an event the tree doesn't know can't be chosen, so
 * its entries stay hidden.
 */
export function isEntryVisible(tree: LayerTree, visible: Map<LayerKey, boolean>, layer: EntryLayer): boolean {
  let key = entryLayerKey(layer);
  if (!tree.nodes[key] && !("community" in layer)) key = eventWideLayerKey(layer.eventId);
  return visible.get(key) ?? false;
}

/**
 * The events with at least one visible layer — what the read side needs to load,
 * so a hidden event costs nothing. A single visible branch is enough.
 */
export function eventsToLoad(tree: LayerTree, visible: Map<LayerKey, boolean>): string[] {
  const ids: string[] = [];
  for (const key of tree.order) {
    const node = tree.nodes[key];
    if (node.level !== "event") continue;
    if (node.children.some((child) => visible.get(child))) ids.push(key.slice("e:".length));
  }
  return ids;
}

export type LayerState = "on" | "off" | "mixed";

/** A checkbox's state: a layer with children shows "mixed" when they differ. */
export function layerState(tree: LayerTree, visible: Map<LayerKey, boolean>, key: LayerKey): LayerState {
  const leaves = leavesUnder(tree, key);
  if (leaves.length === 0) return visible.get(key) ? "on" : "off";
  const shown = leaves.filter((k) => visible.get(k)).length;
  return shown === 0 ? "off" : shown === leaves.length ? "on" : "mixed";
}

/**
 * What is showing, in a few words' worth of data: whether the community layer is
 * fully, partly or not on, and the events with something visible, in tree order.
 * The panel's collapsed line is drawn from this.
 */
export function summarizeVisible(
  tree: LayerTree,
  visible: Map<LayerKey, boolean>,
): { community: LayerState; events: string[] } {
  const events = tree.order
    .map((key) => tree.nodes[key])
    .filter((node) => node.level === "event" && node.children.some((child) => visible.get(child)))
    .map((node) => node.label);
  return { community: layerState(tree, visible, LAYER_GROUPS.community), events };
}

/** What clicking a checkbox in this state means: anything but fully on turns it fully on. */
export function nextToggleValue(state: LayerState): boolean {
  return state !== "on";
}

function leavesUnder(tree: LayerTree, key: LayerKey): LayerKey[] {
  const node = tree.nodes[key];
  if (!node) return [];
  if (node.children.length === 0) return node.level === "leaf" ? [key] : [];
  return node.children.flatMap((child) => leavesUnder(tree, child));
}

function descendants(tree: LayerTree, key: LayerKey): LayerKey[] {
  return tree.nodes[key].children.flatMap((child) => [child, ...descendants(tree, child)]);
}

/**
 * Sets a layer and everything under it. The overrides beneath it are cleared, so
 * "turn this event off" is one click, and an override that only repeats what the
 * layer would be anyway is dropped, so URLs stay short and a default that later
 * moves (a different selected event) isn't pinned by an old click. The one
 * exception is the closed group: setting it is what unlinks it from the other
 * events, so that choice is always kept.
 */
export function toggleLayer(tree: LayerTree, overrides: LayerOverrides, key: LayerKey, nextOn: boolean): LayerOverrides {
  if (!tree.nodes[key]) return overrides;
  const on = new Set(overrides.on);
  const off = new Set(overrides.off);
  for (const k of [key, ...descendants(tree, key)]) {
    on.delete(k);
    off.delete(k);
  }
  const inherited = resolveVisibility(tree, { on, off }).get(key);
  if (inherited !== nextOn || key === LAYER_GROUPS.closed) (nextOn ? on : off).add(key);
  return normalizeOverrides(tree, { on, off });
}
