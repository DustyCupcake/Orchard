"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  bulkClaimAction,
  bulkMoveTasksAction,
  exportSelectedTasksAsPackAction,
} from "@/app/(app)/board/actions";
import { BUTTON_PRIMARY, BUTTON_SECONDARY, INPUT } from "@/components/ui/kit";
import SelectField from "@/components/ui/SelectField";

type ExportableTask = {
  id: string;
  title: string;
  branchName: string;
};

type MoveBranch = { id: string; name: string };
type MoveCycle = { id: string; name: string };
type MovePhase = { id: string; name: string; cycleId: string };

type TaskSelectionContextValue = {
  /**
   * Whether the batch-selection process has been started. Selection is
   * opt-in: until it is, no card carries a checkbox, so reading the board
   * is not reading a wall of tick boxes.
   */
  selecting: boolean;
  availableIds: Set<string>;
  selectedIds: Set<string>;
  selectedCount: number;
  selectedClaimableTaskIds: string[];
  selectedExportableTasks: ExportableTask[];
  selectedMovableTaskIds: string[];
  moveBranches: MoveBranch[];
  moveCycles: MoveCycle[];
  movePhases: MovePhase[];
  returnTo: string;
  exportCycleId: string | null;
  canExport: boolean;
  exportOpen: boolean;
  moveOpen: boolean;
  toggle: (id: string, on: boolean) => void;
  setAll: (on: boolean) => void;
  clear: () => void;
  startSelecting: () => void;
  stopSelecting: () => void;
  openExport: () => void;
  closeExport: () => void;
  openMove: () => void;
  closeMove: () => void;
};

const TaskSelectionContext = createContext<TaskSelectionContextValue | null>(null);
const NO_CYCLE = "__none__";
const NO_PHASE = "__none__";

/**
 * The board is still server-rendered, but selection necessarily needs a
 * small shared client island: a checkbox on each card has to update the
 * action menu and the other cards without a page reload. The context is
 * optional so TaskCard can remain safe to render from any other surface.
 */
export function useTaskSelection() {
  return useContext(TaskSelectionContext);
}

export function TaskSelectionCheckbox({
  taskId,
  title,
}: {
  taskId: string;
  title: string;
}) {
  const selection = useTaskSelection();
  if (!selection || !selection.selecting || !selection.availableIds.has(taskId)) return null;

  return (
    <input
      type="checkbox"
      checked={selection.selectedIds.has(taskId)}
      onChange={(event) => selection.toggle(taskId, event.target.checked)}
      aria-label={`Select ${title} for batch actions`}
      title="Select for batch actions"
      data-task-id={taskId}
      className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent-1)]"
    />
  );
}

export function TaskSelectionProvider({
  children,
  claimableTaskIds,
  movableTaskIds,
  exportableTasks,
  exportCycleId,
  canExport = false,
  branches,
  cycles,
  phases,
  returnTo,
}: {
  children: ReactNode;
  claimableTaskIds: string[];
  movableTaskIds: string[];
  exportableTasks: ExportableTask[];
  exportCycleId: string | null;
  canExport?: boolean;
  branches: MoveBranch[];
  cycles: MoveCycle[];
  phases: MovePhase[];
  returnTo: string;
}) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [selecting, setSelecting] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);

  const claimableIds = useMemo(() => new Set(claimableTaskIds), [claimableTaskIds]);
  const movableIds = useMemo(() => new Set(movableTaskIds), [movableTaskIds]);
  const exportableIds = useMemo(
    () => new Set(exportableTasks.map((task) => task.id)),
    [exportableTasks],
  );
  const availableIds = useMemo(() => {
    const ids = new Set(movableIds);
    for (const id of claimableIds) ids.add(id);
    for (const id of exportableIds) ids.add(id);
    return ids;
  }, [claimableIds, exportableIds, movableIds]);

  // Filter at the context boundary as well as when toggling. This keeps
  // a selection from surviving a filter/view change if the page is ever
  // kept alive by a client navigation.
  const selectedIds = useMemo(() => {
    const next = new Set<string>();
    for (const id of selected) {
      if (availableIds.has(id)) next.add(id);
    }
    return next;
  }, [availableIds, selected]);

  // Next's client navigation can preserve this client island while the
  // server supplies a different view/filter set. Prune the source state
  // as well as the derived value so a task cannot reappear selected when
  // the user navigates back to the earlier view. Done during render, keyed
  // on the inputs it depends on, rather than in an effect: React re-renders
  // straight away, so a stale selection or an open panel never paints.
  const [seenInputs, setSeenInputs] = useState({ availableIds, canExport, exportCycleId });
  if (
    seenInputs.availableIds !== availableIds ||
    seenInputs.canExport !== canExport ||
    seenInputs.exportCycleId !== exportCycleId
  ) {
    setSeenInputs({ availableIds, canExport, exportCycleId });
    const next = new Set([...selected].filter((id) => availableIds.has(id)));
    const unchanged = next.size === selected.size && [...selected].every((id) => next.has(id));
    if (!unchanged) setSelected(next);
    setExportOpen(false);
    setMoveOpen(false);
  }

  const selectedClaimableTaskIds = useMemo(
    () => claimableTaskIds.filter((id) => selectedIds.has(id)),
    [claimableTaskIds, selectedIds],
  );
  const selectedExportableTasks = useMemo(
    () => exportableTasks.filter((task) => selectedIds.has(task.id)),
    [exportableTasks, selectedIds],
  );
  const selectedMovableTaskIds = useMemo(
    () => movableTaskIds.filter((id) => selectedIds.has(id)),
    [movableTaskIds, selectedIds],
  );

  const toggle = (id: string, on: boolean) => {
    if (!availableIds.has(id)) return;
    setSelected((previous) => {
      const next = new Set(previous);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const setAll = (on: boolean) => {
    setSelected(on ? new Set(availableIds) : new Set());
  };
  const clear = () => {
    setSelected(new Set());
    setExportOpen(false);
    setMoveOpen(false);
  };
  // Leaving the process discards the selection along with it. Keeping a
  // hidden selection alive would leave the action menu promising "3 tasks
  // selected" that the user can no longer see or revise.
  const stopSelecting = () => {
    setSelecting(false);
    clear();
  };
  const startSelecting = () => {
    setSelecting(true);
  };
  const openExport = () => {
    if (canExport && exportCycleId) {
      setMoveOpen(false);
      setExportOpen(true);
    }
  };
  const openMove = () => {
    setExportOpen(false);
    setMoveOpen(true);
  };

  const value: TaskSelectionContextValue = {
    selecting,
    availableIds,
    selectedIds,
    selectedCount: selectedIds.size,
    selectedClaimableTaskIds,
    selectedExportableTasks,
    selectedMovableTaskIds,
    moveBranches: branches,
    moveCycles: cycles,
    movePhases: phases,
    returnTo,
    exportCycleId,
    canExport,
    exportOpen,
    moveOpen,
    toggle,
    setAll,
    clear,
    startSelecting,
    stopSelecting,
    openExport,
    closeExport: () => setExportOpen(false),
    openMove,
    closeMove: () => setMoveOpen(false),
  };

  return <TaskSelectionContext.Provider value={value}>{children}</TaskSelectionContext.Provider>;
}

// Keep the original default import working for callers outside the board
// while making the page's actual role explicit.
export default TaskSelectionProvider;

function ExportPanel({ selection }: { selection: TaskSelectionContextValue }) {
  if (!selection.exportCycleId) return null;

  return (
    <div className="mt-3 border-t border-[var(--border)] pt-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[length:var(--text-body)] font-semibold text-[var(--text)]">
          Export selected as a Task Pack
        </h3>
        <button type="button" onClick={selection.closeExport} className={BUTTON_SECONDARY}>
          Close
        </button>
      </div>
      {selection.selectedExportableTasks.length === 0 ? (
        <p className="mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">
          Select one or more cards in this event before exporting.
        </p>
      ) : (
        <form action={exportSelectedTasksAsPackAction} className="mt-3 flex max-w-[520px] flex-col gap-2">
          <input type="hidden" name="cycleId" value={selection.exportCycleId} />
          <input type="hidden" name="returnTo" value={selection.returnTo} />
          {selection.selectedExportableTasks.map((task) => (
            <input key={task.id} type="hidden" name="taskIds" value={task.id} />
          ))}
          <label className="flex flex-col gap-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
            Pack name
            <input
              type="text"
              name="name"
              required
              className={INPUT}
              placeholder="e.g. Prep weekend pack"
            />
          </label>
          <ul className="max-h-40 overflow-y-auto rounded-[var(--radius-sm)] border border-[var(--border)] p-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
            {selection.selectedExportableTasks.map((task) => (
              <li key={task.id} className="py-0.5">
                {task.title} <span>({task.branchName})</span>
              </li>
            ))}
          </ul>
          <button type="submit" className={`${BUTTON_PRIMARY} w-fit`}>
            Export selected
          </button>
        </form>
      )}
    </div>
  );
}

function MovePanel({ selection }: { selection: TaskSelectionContextValue }) {
  const [cycleChoice, setCycleChoice] = useState("");
  const [phaseChoice, setPhaseChoice] = useState("");
  const cycleNameById = new Map(selection.moveCycles.map((cycle) => [cycle.id, cycle.name]));
  const phaseOptions = cycleChoice && cycleChoice !== NO_CYCLE
    ? selection.movePhases.filter((phase) => phase.cycleId === cycleChoice)
    : [];

  return (
    <div className="mt-3 border-t border-[var(--border)] pt-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[length:var(--text-body)] font-semibold text-[var(--text)]">Move selected tasks</h3>
        <button type="button" onClick={selection.closeMove} className={BUTTON_SECONDARY}>
          Close
        </button>
      </div>
      {selection.selectedMovableTaskIds.length === 0 ? (
        <p className="mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">
          Select one or more cards before moving them.
        </p>
      ) : (
        <form action={bulkMoveTasksAction} className="mt-3 flex max-w-[620px] flex-col gap-2">
          {selection.selectedMovableTaskIds.map((id) => (
            <input key={id} type="hidden" name="taskIds" value={id} />
          ))}
          <input type="hidden" name="returnTo" value={selection.returnTo} />
          <label className="flex flex-col gap-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
            Branch
            <SelectField name="branchId" className={INPUT}>
              <option value="">Keep current branch</option>
              {selection.moveBranches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </SelectField>
          </label>
          <label className="flex flex-col gap-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
            Event
            <select
              name="cycleId"
              value={cycleChoice}
              onChange={(event) => {
                const nextCycle = event.target.value;
                setCycleChoice(nextCycle);
                setPhaseChoice(nextCycle === NO_CYCLE ? NO_PHASE : "");
              }}
              className={INPUT}
            >
              <option value="">Keep current event</option>
              <option value={NO_CYCLE}>No event (unscoped)</option>
              {selection.moveCycles.map((cycle) => (
                <option key={cycle.id} value={cycle.id}>
                  {cycle.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
            Phase
            <select
              name="phaseId"
              value={phaseChoice}
              onChange={(event) => setPhaseChoice(event.target.value)}
              disabled={!cycleChoice}
              className={INPUT}
            >
              <option value="">Keep current phase</option>
              {cycleChoice === NO_CYCLE && <option value={NO_PHASE}>No phase</option>}
              {phaseOptions.map((phase) => (
                <option key={phase.id} value={phase.id}>
                  {cycleNameById.get(phase.cycleId) ?? "Unknown event"} · {phase.name}
                </option>
              ))}
            </select>
          </label>
          <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
            Leave a field on &ldquo;keep current&rdquo; to change only the placement you choose. Choose a
            event before choosing a phase; an event change clears an incompatible phase, and each
            task is validated independently.
          </p>
          <button type="submit" className={`${BUTTON_PRIMARY} w-fit`}>
            Move selected
          </button>
        </form>
      )}
    </div>
  );
}

/**
 * The one place the batch-selection process starts and ends. Until it is
 * started this renders a single quiet button — no checkboxes, no counter,
 * no bordered bar — so the board reads as a board. Once started it owns
 * the whole interaction: select-all, the count, clearing, and leaving.
 */
export function TaskSelectionBar() {
  const selection = useTaskSelection();
  if (!selection) return null;
  if (!selection.selecting) {
    if (selection.availableIds.size === 0) return null;
    return (
      <div className="mt-4">
        <button
          type="button"
          onClick={selection.startSelecting}
          className={BUTTON_SECONDARY}
        >
          Select tasks
        </button>
        <span className="ml-3 text-[length:var(--text-meta)] text-[var(--text-muted)]">
          Tick cards to claim, export, or move them in one go.
        </span>
      </div>
    );
  }

  // Reachable even when a filter change emptied the selectable set, so the
  // process is never a dead end with checkboxes the user can't undo.
  const allSelected =
    selection.availableIds.size > 0 &&
    selection.selectedIds.size === selection.availableIds.size;

  return (
    <div className="mt-4 rounded-[var(--radius-md)] border border-[var(--border)] p-3">
      <div className="flex flex-wrap items-center gap-3">
        <label
          className={`flex items-center gap-2 text-[length:var(--text-body)] text-[var(--text)] ${
            selection.availableIds.size === 0 ? "opacity-50" : ""
          }`}
        >
          <input
            type="checkbox"
            checked={allSelected}
            disabled={selection.availableIds.size === 0}
            onChange={(event) => selection.setAll(event.target.checked)}
            className="h-4 w-4 accent-[var(--accent-1)]"
          />
          Select all tasks in this view
        </label>
        <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]" aria-live="polite">
          {selection.selectedCount} selected
        </span>
        {selection.selectedCount > 0 && (
          <button type="button" onClick={selection.clear} className="text-[length:var(--text-meta)] text-[var(--accent-1)] hover:underline">
            Clear selection
          </button>
        )}
        <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
          Claim, export, and move are available from the ⋯ menu; each action applies only to
          eligible selected cards. A tag filter can define a cluster to select in one step.
        </span>
        <button type="button" onClick={selection.stopSelecting} className={`${BUTTON_SECONDARY} ml-auto`}>
          Done
        </button>
      </div>
      {selection.exportOpen && <ExportPanel selection={selection} />}
      {selection.moveOpen && <MovePanel selection={selection} />}
    </div>
  );
}

export function TaskSelectionActionMenu() {
  const selection = useTaskSelection();
  if (!selection || selection.availableIds.size === 0) return null;

  return (
    <>
      {!selection.selecting ? (
        <button type="button" onClick={selection.startSelecting}>
          Select tasks…
        </button>
      ) : (
        <>
          <span className="px-3 py-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
            {selection.selectedCount === 0
              ? "Tick cards to enable batch actions"
              : `${selection.selectedCount} task${selection.selectedCount === 1 ? "" : "s"} selected`}
          </span>
          {selection.selectedClaimableTaskIds.length > 0 && (
            <form action={bulkClaimAction} className="contents">
              <input type="hidden" name="returnTo" value={selection.returnTo} />
              {selection.selectedClaimableTaskIds.map((id) => (
                <input key={id} type="hidden" name="taskIds" value={id} />
              ))}
              <button type="submit">
                Claim selected ({selection.selectedClaimableTaskIds.length} of {selection.selectedCount})
              </button>
            </form>
          )}
          {selection.canExport && (
            selection.exportCycleId ? (
              <button type="button" onClick={selection.openExport}>
                Export selected as a Task Pack ({selection.selectedExportableTasks.length} of {selection.selectedCount})
              </button>
            ) : (
              <span className="px-3 py-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                Narrow to one event to export a Task Pack
              </span>
            )
          )}
          {selection.selectedMovableTaskIds.length > 0 && (
            <button type="button" onClick={selection.openMove}>
              Move selected ({selection.selectedMovableTaskIds.length} of {selection.selectedCount})
            </button>
          )}
        </>
      )}
    </>
  );
}
