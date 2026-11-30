import { reactive } from 'vue';
import type { CellState, Coords, PuzzleState } from '../types/puzzle';
import type { Deduction } from '../types/deductions';
import type { TechniqueId } from '../types/hints';
import { createEmptyPuzzleDef, createEmptyPuzzleState, DEFAULT_STARS_PER_UNIT } from '../types/puzzle';
import { samplePuzzles } from '../specs/samplePuzzles';
import type { Hint } from '../types/hints';
import { clearVerificationCache } from '../logic/schemas/verification/verificationCache';
import type { Solvability } from '../logic/solvability';
import { neighbors8 } from '../logic/helpers';
import { isDebugEnabled } from '../utils/debugFlag';

export type Mode = 'editor' | 'play';
/** `cycle` is the original tap behaviour: empty → cross → star → empty. */
export type SelectionMode = 'region' | 'star' | 'cross' | 'erase' | 'cycle';

export interface TechniqueTest {
  technique: string;
  timeMs: number;
}

export interface LogEntry {
  timestamp: number;
  technique: string;
  timeMs: number;
  message: string;
  testedTechniques: TechniqueTest[];
  contributingTechniques?: string[];
}

export interface ConsoleLogEntry {
  timestamp: number;
  level: 'log' | 'debug' | 'info' | 'warn' | 'error';
  args: unknown[];
  formatted: string;
}

export interface DeductionBucket {
  total: number;
  byKind: Record<string, number>;
  byTechnique: Record<string, number>;
}

export interface DeductionStats {
  lastUpdated: number | null;
  generated: DeductionBucket;
  used: DeductionBucket;
}

export type RegionTheme = 'default' | 'pastel' | 'vibrant' | 'monochrome' | 'ocean' | 'forest' | 'sunset' | 'neon' | 'warm' | 'cool';

interface StoreState {
  mode: Mode;
  selectionMode: SelectionMode;
  selectedRegionId: number;
  puzzle: PuzzleState;
  currentHint: Hint | null;
  issues: string[];
  showRowColNumbers: boolean;
  showAreaLabels: boolean;
  /** Scroll the hint card into view when a hint arrives. */
  scrollToHint: boolean;
  history: PuzzleState[];
  historyIndex: number;
  logEntries: LogEntry[];
  preservedLogEntries: LogEntry[];
  showLog: boolean;
  consoleLogEntries: ConsoleLogEntry[];
  showDebugLog: boolean;
  regionTheme: RegionTheme;
  isThinking: boolean;
  currentTechnique: string | null;
  disabledTechniques: TechniqueId[];
  filteredDeductions: Deduction[];
  deductionStats: DeductionStats;
  showDeductionStats: boolean;
  // Cooperative cancellation for long-running solver work (hint / schema / trySolve).
  solveAbortController: AbortController | null;
  // True while "Try solve" loop is running (even between hint searches).
  isAutoSolving: boolean;
  // Auto-mark 8 neighbors as crosses when a star is placed in play mode.
  autoMarkNeighbors: boolean;
  // Whether the current marks still admit a completion, and whether the
  // techniques can make progress. Set by the bounded check, never by
  // `issues` (which stays about rule violations).
  solvability: Solvability;
}

const STORAGE_KEY = 'star-battle-10x10-v1';
const UI_STORAGE_KEY = 'star-battle-10x10-ui-v1';

interface StoredUIState {
  mode?: Mode;
  showRowColNumbers?: boolean;
  showAreaLabels?: boolean;
  scrollToHint?: boolean;
  showLog?: boolean;
  regionTheme?: RegionTheme;
  disabledTechniques?: TechniqueId[];
  showDebugLog?: boolean;
  showDeductionStats?: boolean;
  autoMarkNeighbors?: boolean;
}

/** Parse a bundled sample puzzle, or null if the data does not parse. */
function samplePuzzleState(): PuzzleState | null {
  const sample = samplePuzzles[0];
  if (!sample) return null;
  const rows = sample.data
    .trim()
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map((cell) => parseInt(cell, 10)));
  if (rows.length !== 10 || rows.some((row) => row.length !== 10)) return null;
  return createEmptyPuzzleState({ size: 10, starsPerUnit: DEFAULT_STARS_PER_UNIT, regions: rows });
}

/** True when this browser has never stored a board, i.e. a first visit. */
function isFirstVisit(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) === null;
  } catch {
    return false;
  }
}

function loadInitialPuzzle(): PuzzleState {
  if (typeof window === 'undefined') {
    return createEmptyPuzzleState(createEmptyPuzzleDef());
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      // First visit: start on a real puzzle in Play mode rather than a blank
      // editor, so there is something to press.
      return samplePuzzleState() ?? createEmptyPuzzleState(createEmptyPuzzleDef());
    }
    const parsed = JSON.parse(raw) as { puzzle?: PuzzleState };
    if (!parsed?.puzzle) return createEmptyPuzzleState(createEmptyPuzzleDef());
    return parsed.puzzle;
  } catch {
    return createEmptyPuzzleState(createEmptyPuzzleDef());
  }
}

function loadUIState(): StoredUIState {
  if (typeof window === 'undefined') {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(UI_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as StoredUIState;
  } catch {
    return {};
  }
}

function savePuzzleToStorage(puzzle: PuzzleState) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        puzzle,
      }),
    );
  } catch {
    // ignore storage errors
  }
}

function saveUIState(state: StoredUIState) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(UI_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

function currentUIState(): StoredUIState {
  // The three developer disclosures are gated by the debug flag. Writing the
  // in-memory value while the flag is off would erase a developer's stored
  // preference on any ordinary visit, so carry the loaded values forward then.
  return {
    mode: store.mode,
    showRowColNumbers: store.showRowColNumbers,
    showAreaLabels: store.showAreaLabels,
    scrollToHint: store.scrollToHint,
    showLog: debugEnabled ? store.showLog : uiState.showLog,
    regionTheme: store.regionTheme,
    disabledTechniques: store.disabledTechniques,
    showDebugLog: debugEnabled ? store.showDebugLog : uiState.showDebugLog,
    showDeductionStats: debugEnabled ? store.showDeductionStats : uiState.showDeductionStats,
    autoMarkNeighbors: store.autoMarkNeighbors,
  };
}

function persistUIState(overrides?: Partial<StoredUIState>) {
  const base = currentUIState();
  saveUIState({ ...base, ...overrides });
}

function deepClonePuzzleState(state: PuzzleState): PuzzleState {
  return {
    def: {
      size: state.def.size,
      starsPerUnit: state.def.starsPerUnit,
      regions: state.def.regions.map(row => [...row]),
    },
    cells: state.cells.map(row => [...row]),
  };
}

const initialPuzzle = loadInitialPuzzle();
const uiState = loadUIState();
const firstVisit = isFirstVisit();
/** Developer surface (log, debug log, deduction stats, entanglement viewer) is opt-in. */
const debugEnabled = isDebugEnabled();

export const store = reactive<StoreState>({
  mode: uiState.mode || (firstVisit ? 'play' : 'editor'),
  selectionMode: firstVisit && !uiState.mode ? 'cycle' : 'region',
  selectedRegionId: 1,
  puzzle: initialPuzzle,
  currentHint: null,
  issues: [],
  showRowColNumbers: uiState.showRowColNumbers ?? false,
  showAreaLabels: uiState.showAreaLabels ?? false,
  scrollToHint: uiState.scrollToHint ?? true,
  history: [deepClonePuzzleState(initialPuzzle)],
  historyIndex: 0,
  logEntries: [],
  preservedLogEntries: [],
  // Developer disclosures stay closed unless the debug flag is on, so a stale
  // "open" from a previous debug session cannot leak onto a normal visit.
  showLog: debugEnabled && (uiState.showLog ?? false),
  consoleLogEntries: [],
  showDebugLog: debugEnabled && (uiState.showDebugLog ?? false),
  regionTheme: uiState.regionTheme || 'default',
  isThinking: false,
  currentTechnique: null,
  disabledTechniques: uiState.disabledTechniques || [],
  filteredDeductions: [],
  deductionStats: {
    lastUpdated: null,
    generated: { total: 0, byKind: {}, byTechnique: {} },
    used: { total: 0, byKind: {}, byTechnique: {} },
  },
  showDeductionStats: debugEnabled && (uiState.showDeductionStats ?? false),
  solveAbortController: null,
  isAutoSolving: false,
  autoMarkNeighbors: uiState.autoMarkNeighbors ?? false,
  solvability: 'unknown',
});

/**
 * Start a new cooperative-cancellation scope for solver work.
 * Aborts any previous in-flight work.
 */
export function beginSolveRun(): AbortSignal {
  // Abort any previous run first (best effort).
  try {
    store.solveAbortController?.abort();
  } catch {
    // ignore
  }

  // Create a new controller for this run.
  store.solveAbortController = new AbortController();
  return store.solveAbortController.signal;
}

/**
 * Request the currently running solver work to stop as soon as it reaches a safe checkpoint.
 */
export function stopSolveRun(): void {
  try {
    store.solveAbortController?.abort();
  } catch {
    // ignore
  }
}

/**
 * Access the active solve signal (if any).
 */
export function getSolveSignal(): AbortSignal | null {
  return store.solveAbortController?.signal ?? null;
}

// Initialize theme on load
if (typeof document !== 'undefined') {
  document.documentElement.setAttribute('data-region-theme', store.regionTheme);
}

export function addLogEntry(entry: LogEntry) {
  // The log panel is part of the gated developer surface, so with the flag off
  // nothing consumes these entries; skipping them keeps state flat during play.
  if (!debugEnabled) return;
  store.logEntries.push(entry);
}

export function clearLog() {
  store.preservedLogEntries = [...store.logEntries];
  store.logEntries = [];
}

export function setShowLog(show: boolean) {
  store.showLog = show;
  persistUIState();
}

export function setShowDebugLog(show: boolean) {
  store.showDebugLog = show;
  persistUIState();
}

export function setShowDeductionStats(show: boolean) {
  store.showDeductionStats = show;
  persistUIState();
}

function buildBucket(deductions: Deduction[]): DeductionBucket {
  const byKind: Record<string, number> = {};
  const byTechnique: Record<string, number> = {};
  for (const d of deductions) {
    byKind[d.kind] = (byKind[d.kind] ?? 0) + 1;
    byTechnique[d.technique] = (byTechnique[d.technique] ?? 0) + 1;
  }
  return { total: deductions.length, byKind, byTechnique };
}

export function updateDeductionStats(generated: Deduction[], used: Deduction[]) {
  store.deductionStats = {
    lastUpdated: Date.now(),
    generated: buildBucket(generated),
    used: buildBucket(used),
  };
}

export function addConsoleLogEntry(entry: ConsoleLogEntry) {
  // Only the interceptor calls this, and it only runs while the developer panel
  // is open; the guard is belt-and-braces so a stray call cannot grow the buffer.
  if (!debugEnabled) return;
  store.consoleLogEntries.push(entry);
  // Limit console log entries to prevent memory issues (keep last 1000 entries)
  const MAX_CONSOLE_LOGS = 1000;
  if (store.consoleLogEntries.length > MAX_CONSOLE_LOGS) {
    store.consoleLogEntries.shift();
  }
}

export function clearConsoleLog() {
  store.consoleLogEntries = [];
}

export function setMode(mode: Mode) {
  store.mode = mode;
  // Editor paints regions, Play marks cells. Switching keeps a tool that
  // matches the new mode instead of leaving the previous one active.
  if (mode === 'editor') store.selectionMode = 'region';
  else if (store.selectionMode === 'region') store.selectionMode = 'cycle';
  savePuzzleToStorage(store.puzzle);
  persistUIState();
}

export function setScrollToHint(enabled: boolean) {
  store.scrollToHint = enabled;
  persistUIState();
}

export function setSelectionMode(mode: SelectionMode) {
  store.selectionMode = mode;
}

export function setSelectedRegion(id: number) {
  store.selectedRegionId = id;
}

export function setShowRowColNumbers(show: boolean) {
  store.showRowColNumbers = show;
  persistUIState();
}

export function setShowAreaLabels(show: boolean) {
  store.showAreaLabels = show;
  persistUIState();
}

export function setRegionTheme(theme: RegionTheme) {
  store.regionTheme = theme;
  persistUIState();
  // Update the root element's data attribute for CSS theme switching
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-region-theme', theme);
  }
}

export function setTechniqueEnabled(technique: TechniqueId, enabled: boolean) {
  const isDisabled = store.disabledTechniques.includes(technique);
  if (enabled && isDisabled) {
    store.disabledTechniques = store.disabledTechniques.filter((id) => id !== technique);
    persistUIState();
  } else if (!enabled && !isDisabled) {
    store.disabledTechniques = [...store.disabledTechniques, technique];
    persistUIState();
  }
}

export function enableAllTechniques() {
  if (store.disabledTechniques.length === 0) return;
  store.disabledTechniques = [];
  persistUIState();
}

export function isTechniqueEnabled(technique: TechniqueId): boolean {
  return !store.disabledTechniques.includes(technique);
}

/**
 * Which crosses were placed automatically for which star.
 *
 * Added because "auto-cross around" is a promise: if the star goes away, the
 * crosses it implied are no longer implied by anything. Keyed by the star's
 * cell, holding the cells that star crossed. Any manual mark on one of those
 * cells removes it from the record, so a cross the user took over is never
 * deleted behind their back.
 */
const autoCrossesByStar = new Map<string, string[]>();

function cellKey(cell: Coords): string {
  return `${cell.row},${cell.col}`;
}

function forgetCellFromAutoCrosses(key: string): void {
  for (const [starKey, cells] of autoCrossesByStar) {
    const remaining = cells.filter((c) => c !== key);
    if (remaining.length === 0) autoCrossesByStar.delete(starKey);
    else autoCrossesByStar.set(starKey, remaining);
  }
}

function recordAutoCrosses(star: Coords, crossed: Coords[]): void {
  const key = cellKey(star);
  if (crossed.length === 0) {
    autoCrossesByStar.delete(key);
    return;
  }
  autoCrossesByStar.set(key, crossed.map(cellKey));
}

/** Undo/redo/like-a-new-board: the recording no longer describes the board. */
function clearAutoCrossProvenance(): void {
  autoCrossesByStar.clear();
}

/** Drop the crosses this star implied, if they are still crosses. */
function removeAutoCrossesFor(star: Coords): void {
  const key = cellKey(star);
  const crossed = autoCrossesByStar.get(key);
  if (!crossed) return;
  for (const crossedKey of crossed) {
    const [rowStr, colStr] = crossedKey.split(',');
    const row = Number(rowStr);
    const col = Number(colStr);
    if (store.puzzle.cells[row]?.[col] === 'cross') {
      store.puzzle.cells[row][col] = 'empty';
    }
  }
  autoCrossesByStar.delete(key);
}

const MAX_HISTORY_SIZE = 100;

/**
 * Record the current board as a history entry.
 *
 * History is a list of completed states with the index pointing at the one the
 * store currently holds, so undo and redo are symmetric. Call this after the
 * mutation, not before: the previous version pushed the pre-change state and
 * never recorded the new one, which made redo restore a stale board.
 */
function commitToHistory() {
  // Drop any future entries once the user diverges from the undone timeline.
  if (store.historyIndex < store.history.length - 1) {
    store.history = store.history.slice(0, store.historyIndex + 1);
  }

  const snapshot = deepClonePuzzleState(store.puzzle);
  const last = store.history[store.history.length - 1];
  if (last && sameBoard(last, snapshot)) {
    store.historyIndex = store.history.length - 1;
    return;
  }

  store.history.push(snapshot);
  store.historyIndex = store.history.length - 1;

  if (store.history.length > MAX_HISTORY_SIZE) {
    store.history.shift();
    store.historyIndex--;
  }
}

function sameBoard(a: PuzzleState, b: PuzzleState): boolean {
  if (a.def.size !== b.def.size) return false;
  for (let r = 0; r < a.def.size; r += 1) {
    for (let c = 0; c < a.def.size; c += 1) {
      if (a.cells[r][c] !== b.cells[r][c]) return false;
      if (a.def.regions[r][c] !== b.def.regions[r][c]) return false;
    }
  }
  return true;
}

/** Start a fresh history timeline (used when a whole new puzzle is loaded). */
function resetHistory() {
  store.history = [deepClonePuzzleState(store.puzzle)];
  store.historyIndex = 0;
}

export function undo() {
  if (store.historyIndex > 0) {
    clearAutoCrossProvenance();
    store.historyIndex--;
    store.puzzle = deepClonePuzzleState(store.history[store.historyIndex]);
    clearVerificationCache();
    savePuzzleToStorage(store.puzzle);
  }
}

export function redo() {
  if (store.historyIndex < store.history.length - 1) {
    clearAutoCrossProvenance();
    store.historyIndex++;
    store.puzzle = deepClonePuzzleState(store.history[store.historyIndex]);
    clearVerificationCache();
    savePuzzleToStorage(store.puzzle);
  }
}

export function canUndo(): boolean {
  return store.historyIndex > 0;
}

export function canRedo(): boolean {
  return store.historyIndex < store.history.length - 1;
}

export function handleCellClickEditor(coords: Coords) {
  const id = store.selectedRegionId;
  if (store.puzzle.def.regions[coords.row][coords.col] === id) return;
  store.puzzle.def.regions[coords.row][coords.col] = id;
  commitToHistory();
  clearVerificationCache();
  savePuzzleToStorage(store.puzzle);
}

/**
 * Reset every cell to region 1, keeping the move undoable.
 *
 * Clearing is how a user starts over with a new puzzle, so it must not be the
 * one action that cannot be taken back.
 */
export function clearRegions() {
  const size = store.puzzle.def.size;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      store.puzzle.def.regions[r][c] = 1;
    }
  }
  commitToHistory();
  clearVerificationCache();
  savePuzzleToStorage(store.puzzle);
}

export function handleCellClickPlay(coords: Coords) {
  const current = store.puzzle.cells[coords.row][coords.col];
  const tool = store.selectionMode;
  let next: CellState;

  // Tap applies the selected tool. Tapping a cell that already holds that value
  // clears it, so one stray tap is undone by one more tap and a star is never
  // silently turned into a cross.
  if (tool === 'cross') {
    next = current === 'cross' ? 'empty' : 'cross';
  } else if (tool === 'erase') {
    next = 'empty';
  } else if (tool === 'star') {
    next = current === 'star' ? 'empty' : 'star';
  } else if (tool === 'cycle') {
    // The original behaviour, kept as a tool: one tap walks empty → cross → star.
    next = current === 'empty' ? 'cross' : current === 'cross' ? 'star' : 'empty';
  } else {
    // Legacy cycle, kept for callers that never set a tool.
    next = current === 'empty' ? 'cross' : current === 'cross' ? 'star' : 'empty';
  }

  // Only push to history if state actually changed
  if (next !== current) {
    // A star leaving takes its auto-crosses with it; a manual mark on a cell
    // that was auto-crossed means the user owns that cell now.
    if (current === 'star') removeAutoCrossesFor(coords);
    else forgetCellFromAutoCrosses(cellKey(coords));

    store.puzzle.cells[coords.row][coords.col] = next;
    if (next === 'star' && store.autoMarkNeighbors) {
      const size = store.puzzle.def.size;
      const crossed: Coords[] = [];
      for (const nb of neighbors8(coords, size)) {
        if (store.puzzle.cells[nb.row][nb.col] === 'empty') {
          store.puzzle.cells[nb.row][nb.col] = 'cross';
          crossed.push(nb);
        }
      }
      recordAutoCrosses(coords, crossed);
    }
    commitToHistory();
    clearVerificationCache();
    savePuzzleToStorage(store.puzzle);
  }
}

export function toggleAutoMarkNeighbors() {
  store.autoMarkNeighbors = !store.autoMarkNeighbors;
  persistUIState();
}

export function applyHintToState(hint: Hint | null) {
  if (!hint) return;
  // Skip if all cells are already marked correctly
  let allAlreadyMarked = true;
  for (const c of hint.resultCells) {
    const current = store.puzzle.cells[c.row][c.col];
    const target = hint.kind === 'place-cross' ? 'cross' : 'star';
    if (current !== target) {
      allAlreadyMarked = false;
      break;
    }
  }
  if (allAlreadyMarked) return; // Nothing to do
  
  for (const c of hint.resultCells) {
    // For schema-based hints with mixed types, use schemaCellTypes
    if (hint.schemaCellTypes) {
      const cellType = hint.schemaCellTypes.get(`${c.row},${c.col}`);
      if (cellType === 'star') {
        store.puzzle.cells[c.row][c.col] = 'star';
      } else if (cellType === 'cross') {
        store.puzzle.cells[c.row][c.col] = 'cross';
      }
    } else {
      // Standard hint application
      if (hint.kind === 'place-cross') {
        store.puzzle.cells[c.row][c.col] = 'cross';
      } else if (hint.kind === 'place-star') {
        store.puzzle.cells[c.row][c.col] = 'star';
        if (store.autoMarkNeighbors) {
          const size = store.puzzle.def.size;
          const crossed: Coords[] = [];
          for (const nb of neighbors8(c, size)) {
            if (store.puzzle.cells[nb.row][nb.col] === 'empty') {
              store.puzzle.cells[nb.row][nb.col] = 'cross';
              crossed.push(nb);
            }
          }
          recordAutoCrosses(c, crossed);
        }
      }
    }
  }
  commitToHistory();
  clearVerificationCache();
  savePuzzleToStorage(store.puzzle);
}

export function clearStarsAndCrosses() {
  const size = store.puzzle.def.size;
  clearAutoCrossProvenance();
  let hasChanges = false;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (store.puzzle.cells[r][c] === 'star' || store.puzzle.cells[r][c] === 'cross') {
        hasChanges = true;
        break;
      }
    }
    if (hasChanges) break;
  }
  
  if (hasChanges) {
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (store.puzzle.cells[r][c] === 'star' || store.puzzle.cells[r][c] === 'cross') {
          store.puzzle.cells[r][c] = 'empty';
        }
      }
    }
    commitToHistory();
    clearVerificationCache();
    savePuzzleToStorage(store.puzzle);
  }
}

export function replacePuzzleFromImport(regions: number[][], cells: CellState[][]) {
  const size = regions.length;
  const newPuzzle: PuzzleState = {
    def: {
      size,
      starsPerUnit: DEFAULT_STARS_PER_UNIT,
      regions,
    },
    cells,
  };
  
  store.puzzle = newPuzzle;
  clearAutoCrossProvenance();
  resetHistory();
  clearVerificationCache();
  store.mode = 'editor';
  store.selectionMode = 'region';
  store.selectedRegionId = 1;
  store.currentHint = null;
  store.issues = [];
  store.solvability = 'unknown';
  savePuzzleToStorage(store.puzzle);
}


