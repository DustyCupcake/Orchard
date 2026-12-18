import { describe, expect, it } from "vitest";
import {
  branchLayerKey,
  buildLayerTree,
  communityLayerKey,
  entryLayerKey,
  eventLayerKey,
  eventsToLoad,
  eventWideLayerKey,
  isEntryVisible,
  layerState,
  LAYER_GROUPS,
  NO_OVERRIDES,
  nextToggleValue,
  normalizeOverrides,
  parseOverrides,
  resolveVisibility,
  serializeOverrides,
  summarizeVisible,
  toggleLayer,
  type LayerEvent,
  type LayerOverrides,
} from "@/lib/calendar/layers";

// Pure — the rules from docs/plans/archive/calendar-layers-plan.md §3.
const kitchen = { id: "br-kitchen", name: "Kitchen" };
const build = { id: "br-build", name: "Build" };

const A: LayerEvent = { id: "A", name: "Summer 2026", closed: false, branches: [kitchen, build] };
const B: LayerEvent = { id: "B", name: "Winter 2026", closed: false, branches: [kitchen] };
const C: LayerEvent = { id: "C", name: "Summer 2025", closed: true, branches: [build] };
const D: LayerEvent = { id: "D", name: "Summer 2024", closed: true, branches: [] };
const events = [A, B, C, D];

const treeFor = (inView: string[], evs = events) => buildLayerTree({ events: evs, inView });
const visibleOf = (inView: string[], overrides: LayerOverrides = NO_OVERRIDES) => {
  const tree = treeFor(inView);
  return { tree, visible: resolveVisibility(tree, overrides) };
};
const ov = (on: string[] = [], off: string[] = []): LayerOverrides => ({ on: new Set(on), off: new Set(off) });

describe("the layer tree", () => {
  it("groups events by whether they are in view, open or closed", () => {
    const tree = treeFor(["A"]);
    expect(tree.nodes[LAYER_GROUPS.view].children).toEqual([eventLayerKey("A")]);
    expect(tree.nodes[LAYER_GROUPS.others].children).toEqual([eventLayerKey("B")]);
    expect(tree.nodes[LAYER_GROUPS.closed].children).toEqual([eventLayerKey("C"), eventLayerKey("D")]);
  });

  it("gives each event an event-wide layer and one per branch", () => {
    const tree = treeFor(["A"]);
    expect(tree.nodes[eventLayerKey("A")].children).toEqual([
      eventWideLayerKey("A"),
      branchLayerKey("A", "br-kitchen"),
      branchLayerKey("A", "br-build"),
    ]);
    expect(tree.nodes[eventLayerKey("D")].children).toEqual([eventWideLayerKey("D")]);
  });

  it("counts a closed event as in view when it is the selected one", () => {
    const tree = treeFor(["C"]);
    expect(tree.nodes[LAYER_GROUPS.view].children).toEqual([eventLayerKey("C")]);
    expect(tree.nodes[LAYER_GROUPS.closed].children).toEqual([eventLayerKey("D")]);
  });

  it("lists parents before their children", () => {
    const { order } = treeFor(["A"]);
    expect(order.indexOf(LAYER_GROUPS.view)).toBeLessThan(order.indexOf(eventLayerKey("A")));
    expect(order.indexOf(eventLayerKey("A"))).toBeLessThan(order.indexOf(eventWideLayerKey("A")));
  });

  it("has only the community layer when there are no events", () => {
    const tree = buildLayerTree({ events: [], inView: [] });
    const visible = resolveVisibility(tree, NO_OVERRIDES);
    expect(tree.nodes[LAYER_GROUPS.view].children).toEqual([]);
    expect(eventsToLoad(tree, visible)).toEqual([]);
    expect(visible.get(communityLayerKey("assemblies"))).toBe(true);
  });
});

describe("defaults", () => {
  it("shows the community layer and the selected event, and nothing else", () => {
    const { tree, visible } = visibleOf(["A"]);
    expect(visible.get(communityLayerKey("assemblies"))).toBe(true);
    expect(visible.get(communityLayerKey("birthdays"))).toBe(true);
    expect(visible.get(eventWideLayerKey("A"))).toBe(true);
    expect(visible.get(branchLayerKey("A", "br-build"))).toBe(true);
    expect(visible.get(eventWideLayerKey("B"))).toBe(false);
    expect(visible.get(eventWideLayerKey("C"))).toBe(false);
    expect(eventsToLoad(tree, visible)).toEqual(["A"]);
  });

  it("shows every active event when the scope covers several", () => {
    const { tree, visible } = visibleOf(["A", "B"]);
    expect(eventsToLoad(tree, visible)).toEqual(["A", "B"]);
  });

  it("shows nothing but the community layer when no event is in view", () => {
    const { tree, visible } = visibleOf([]);
    expect(eventsToLoad(tree, visible)).toEqual([]);
    expect(visible.get(communityLayerKey("polls"))).toBe(true);
  });

  it("shows the selected event even when it is closed", () => {
    const { tree, visible } = visibleOf(["C"]);
    expect(eventsToLoad(tree, visible)).toEqual(["C"]);
  });
});

describe("the closed group follows the other events", () => {
  it("shows the closed events once the other events are switched on", () => {
    const { tree, visible } = visibleOf(["A"], ov([LAYER_GROUPS.others]));
    expect(eventsToLoad(tree, visible)).toEqual(["A", "B", "C", "D"]);
  });

  it("can then be set on its own, and stops following", () => {
    const { tree, visible } = visibleOf(["A"], ov([LAYER_GROUPS.others], [LAYER_GROUPS.closed]));
    expect(eventsToLoad(tree, visible)).toEqual(["A", "B"]);
    // Switched off the other way round: closed stays on though the others are off.
    const showClosedOnly = visibleOf(["A"], ov([LAYER_GROUPS.closed]));
    expect(eventsToLoad(showClosedOnly.tree, showClosedOnly.visible)).toEqual(["A", "C", "D"]);
  });

  it("can pick single closed events", () => {
    const { tree, visible } = visibleOf(["A"], ov([eventLayerKey("C")]));
    expect(eventsToLoad(tree, visible)).toEqual(["A", "C"]);
  });
});

describe("overrides", () => {
  it("lets one branch of an event be switched off", () => {
    const { tree, visible } = visibleOf(["A"], ov([], [branchLayerKey("A", "br-build")]));
    expect(visible.get(branchLayerKey("A", "br-build"))).toBe(false);
    expect(visible.get(branchLayerKey("A", "br-kitchen"))).toBe(true);
    expect(visible.get(eventWideLayerKey("A"))).toBe(true);
    expect(layerState(tree, visible, eventLayerKey("A"))).toBe("mixed");
  });

  it("lets part of the community layer be switched off", () => {
    const { tree, visible } = visibleOf(["A"], ov([], [communityLayerKey("birthdays")]));
    expect(visible.get(communityLayerKey("birthdays"))).toBe(false);
    expect(visible.get(communityLayerKey("assemblies"))).toBe(true);
    expect(layerState(tree, visible, LAYER_GROUPS.community)).toBe("mixed");
  });

  it("loads an event that only has one branch on", () => {
    const { tree, visible } = visibleOf(["A"], ov([branchLayerKey("B", "br-kitchen")]));
    expect(eventsToLoad(tree, visible)).toEqual(["A", "B"]);
    expect(visible.get(eventWideLayerKey("B"))).toBe(false);
  });

  it("hides when a key is both shown and hidden", () => {
    const tree = treeFor(["A"]);
    const clean = normalizeOverrides(tree, ov([eventLayerKey("B")], [eventLayerKey("B")]));
    expect([...clean.on]).toEqual([]);
    expect([...clean.off]).toEqual([eventLayerKey("B")]);
  });

  it("ignores keys for layers that no longer exist", () => {
    const tree = treeFor(["A"]);
    const clean = normalizeOverrides(tree, ov(["e:gone", "e:A:b:gone"], ["c:nothing", communityLayerKey("polls")]));
    expect(clean.on.size).toBe(0);
    expect([...clean.off]).toEqual([communityLayerKey("polls")]);
    const visible = resolveVisibility(tree, ov(["e:gone"]));
    expect(visible.has("e:gone")).toBe(false);
  });
});

describe("entries", () => {
  it("keys an entry by its layer", () => {
    expect(entryLayerKey({ community: "assemblies" })).toBe("c:assemblies");
    expect(entryLayerKey({ eventId: "A" })).toBe("e:A:wide");
    expect(entryLayerKey({ eventId: "A", branchId: null })).toBe("e:A:wide");
    expect(entryLayerKey({ eventId: "A", branchId: "br-build" })).toBe("e:A:b:br-build");
  });

  it("shows an entry when its own leaf is visible", () => {
    const { tree, visible } = visibleOf(["A"], ov([], [branchLayerKey("A", "br-build")]));
    expect(isEntryVisible(tree, visible, { eventId: "A", branchId: "br-kitchen" })).toBe(true);
    expect(isEntryVisible(tree, visible, { eventId: "A", branchId: "br-build" })).toBe(false);
    expect(isEntryVisible(tree, visible, { eventId: "A" })).toBe(true);
    expect(isEntryVisible(tree, visible, { eventId: "B" })).toBe(false);
    expect(isEntryVisible(tree, visible, { community: "assemblies" })).toBe(true);
  });

  it("falls back to the event-wide layer for a branch the tree doesn't list", () => {
    const { tree, visible } = visibleOf(["A"]);
    expect(isEntryVisible(tree, visible, { eventId: "A", branchId: "br-unlisted" })).toBe(true);
    const hidden = visibleOf(["A"], ov([], [eventWideLayerKey("A")]));
    expect(isEntryVisible(hidden.tree, hidden.visible, { eventId: "A", branchId: "br-unlisted" })).toBe(false);
  });

  it("keeps entries of an event the tree doesn't know hidden", () => {
    const { tree, visible } = visibleOf(["A"]);
    expect(isEntryVisible(tree, visible, { eventId: "unknown" })).toBe(false);
  });
});

describe("checkbox state", () => {
  it("is on, off, or mixed from the layers underneath", () => {
    const { tree, visible } = visibleOf(["A"]);
    expect(layerState(tree, visible, eventLayerKey("A"))).toBe("on");
    expect(layerState(tree, visible, eventLayerKey("B"))).toBe("off");
    expect(layerState(tree, visible, LAYER_GROUPS.others)).toBe("off");
    expect(layerState(tree, visible, communityLayerKey("polls"))).toBe("on");
  });

  it("turns a mixed or off checkbox fully on, and an on one off", () => {
    expect(nextToggleValue("mixed")).toBe(true);
    expect(nextToggleValue("off")).toBe(true);
    expect(nextToggleValue("on")).toBe(false);
  });

  it("reads an empty group from its own setting", () => {
    const tree = treeFor(["A"], [A]);
    const visible = resolveVisibility(tree, NO_OVERRIDES);
    expect(layerState(tree, visible, LAYER_GROUPS.others)).toBe("off");
    expect(layerState(tree, visible, LAYER_GROUPS.view)).toBe("on");
  });
});

describe("toggling", () => {
  it("switches an event off with one override, and back on by dropping it", () => {
    const tree = treeFor(["A"]);
    const off = toggleLayer(tree, NO_OVERRIDES, eventLayerKey("A"), false);
    expect([...off.off]).toEqual([eventLayerKey("A")]);
    expect(eventsToLoad(tree, resolveVisibility(tree, off))).toEqual([]);

    const back = toggleLayer(tree, off, eventLayerKey("A"), true);
    expect(back.on.size + back.off.size).toBe(0);
  });

  it("clears the overrides under a layer it sets", () => {
    const tree = treeFor(["A"]);
    const withBranchOff = ov([], [branchLayerKey("A", "br-build")]);
    // Mixed → click → fully on: the branch override goes, and the event needs none.
    const fixed = toggleLayer(tree, withBranchOff, eventLayerKey("A"), nextToggleValue("mixed"));
    expect(fixed.on.size + fixed.off.size).toBe(0);
    // Off → the event takes the override, the branch's is gone.
    const allOff = toggleLayer(tree, withBranchOff, eventLayerKey("A"), false);
    expect([...allOff.off]).toEqual([eventLayerKey("A")]);
  });

  it("adds an event from the other events", () => {
    const tree = treeFor(["A"]);
    const next = toggleLayer(tree, NO_OVERRIDES, eventLayerKey("B"), true);
    expect([...next.on]).toEqual([eventLayerKey("B")]);
    expect(eventsToLoad(tree, resolveVisibility(tree, next))).toEqual(["A", "B"]);
  });

  it("switches the other events on as a group, taking the closed ones with them", () => {
    const tree = treeFor(["A"]);
    const next = toggleLayer(tree, NO_OVERRIDES, LAYER_GROUPS.others, true);
    expect(eventsToLoad(tree, resolveVisibility(tree, next))).toEqual(["A", "B", "C", "D"]);
    // Off again: the closed ones go too, since they were only following.
    const back = toggleLayer(tree, next, LAYER_GROUPS.others, false);
    expect(back.on.size + back.off.size).toBe(0);
  });

  it("always keeps a choice made on the closed group", () => {
    const tree = treeFor(["A"]);
    // Closed already reads off (following the others); switching it off still pins it.
    const pinned = toggleLayer(tree, NO_OVERRIDES, LAYER_GROUPS.closed, false);
    expect([...pinned.off]).toEqual([LAYER_GROUPS.closed]);
    const others = toggleLayer(tree, pinned, LAYER_GROUPS.others, true);
    expect(eventsToLoad(tree, resolveVisibility(tree, others))).toEqual(["A", "B"]);
  });

  it("drops an event's own override when the group is set", () => {
    const tree = treeFor(["A"]);
    const picked = ov([eventLayerKey("C")]);
    const closedOn = toggleLayer(tree, picked, LAYER_GROUPS.closed, true);
    expect([...closedOn.on]).toEqual([LAYER_GROUPS.closed]);
  });

  it("switches a part of the community layer off", () => {
    const tree = treeFor(["A"]);
    const next = toggleLayer(tree, NO_OVERRIDES, communityLayerKey("birthdays"), false);
    expect([...next.off]).toEqual([communityLayerKey("birthdays")]);
  });

  it("leaves a stale default alone when the selected event changes", () => {
    // An event toggled on while "other" stays an override against *that* tree's default.
    const viewingA = treeFor(["A"]);
    const picked = toggleLayer(viewingA, NO_OVERRIDES, eventLayerKey("B"), true);
    // Now B is the selected event: the same override is redundant, and harmless.
    const viewingB = treeFor(["B"]);
    const visible = resolveVisibility(viewingB, picked);
    expect(eventsToLoad(viewingB, visible)).toEqual(["B"]);
  });

  it("ignores a key that isn't in the tree", () => {
    const tree = treeFor(["A"]);
    expect(toggleLayer(tree, NO_OVERRIDES, "e:gone", true)).toBe(NO_OVERRIDES);
  });
});

describe("the URL form", () => {
  it("round-trips, sorted, and omits what is empty", () => {
    const overrides = ov(["e:B", "c:polls"], ["e:A:b:br-build"]);
    const params = serializeOverrides(overrides);
    expect(params).toEqual({ on: "c:polls,e:B", off: "e:A:b:br-build" });
    const parsed = parseOverrides(params);
    expect([...parsed.on].sort()).toEqual(["c:polls", "e:B"]);
    expect([...parsed.off]).toEqual(["e:A:b:br-build"]);
    expect(serializeOverrides(NO_OVERRIDES)).toEqual({});
  });

  it("reads a repeated or missing parameter", () => {
    expect([...parseOverrides({ on: ["e:A", "e:B,e:C"] }).on]).toEqual(["e:A", "e:B", "e:C"]);
    expect(parseOverrides({}).on.size).toBe(0);
    expect(parseOverrides({ off: " , ," }).off.size).toBe(0);
  });
});

describe("the collapsed summary", () => {
  it("names the community layer's state and the events with something showing", () => {
    const { tree, visible } = visibleOf(["A"]);
    expect(summarizeVisible(tree, visible)).toEqual({ community: "on", events: ["Summer 2026"] });
  });

  it("follows what is switched on and off", () => {
    const { tree, visible } = visibleOf(["A"], ov([eventLayerKey("B")], [communityLayerKey("polls")]));
    expect(summarizeVisible(tree, visible)).toEqual({ community: "mixed", events: ["Summer 2026", "Winter 2026"] });
    const none = visibleOf(["A"], ov([], [LAYER_GROUPS.community, eventLayerKey("A")]));
    expect(summarizeVisible(none.tree, none.visible)).toEqual({ community: "off", events: [] });
  });
});
