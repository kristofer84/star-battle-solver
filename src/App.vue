<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue';
import StarBattleBoard from './components/StarBattleBoard.vue';
import RegionPicker from './components/RegionPicker.vue';
import ModeToolbar from './components/ModeToolbar.vue';
import { samplePuzzles } from './specs/samplePuzzles';
import HintPanel from './components/HintPanel.vue';
import EntanglementViewer from './components/EntanglementViewer.vue';

// Build-time information (injected by Vite at build time)
const commitHash = __COMMIT_HASH__;
const buildTime = __BUILD_TIME__;

import {
  store,
  setMode,
  setSelectionMode,
  setScrollToHint,
  setSelectedRegion,
  handleCellClickEditor,
  handleCellClickPlay,
  applyHintToState,
  replacePuzzleFromImport,
  clearStarsAndCrosses,
  clearRegions,
  setShowRowColNumbers,
  setShowAreaLabels,
  undo,
  redo,
  canUndo,
  canRedo,
  clearLog,
  setShowLog,
  setShowDebugLog,
  setShowDeductionStats,
  clearConsoleLog,
  setRegionTheme,
  setTechniqueEnabled,
  enableAllTechniques,
  isTechniqueEnabled,
  addLogEntry,
  beginSolveRun,
  stopSolveRun,
  toggleAutoMarkNeighbors,
  type RegionTheme,
} from './store/puzzleStore';
import { startConsoleCapture, stopConsoleCapture } from './utils/consoleInterceptor';
import { isDebugEnabled, clearDebugStoredPreference } from './utils/debugFlag';
import {
  isCaseAnalysisHint,
  readAllowCaseAnalysis,
  schemasByTier,
  writeAllowCaseAnalysis,
} from './components/techniqueGuide';
import type { Coords, CellState } from './types/puzzle';
import type { Hint, TechniqueId } from './types/hints';
import { validateState, validateRegions, getRuleViolations, isPuzzleComplete } from './logic/validation';
import { findNextHint, techniquesInOrder, techniqueNameById, liveTechniques } from './logic/techniques';
import {
  probeSolvability,
  clearSolvabilityCache,
  puzzleSignature,
  solvabilityFromProbe,
  solvabilityMessage,
} from './logic/solvability';
import { yieldToBrowser } from './logic/yieldUtils';

const importText = ref('');
const importError = ref<string | null>(null);
const logPanelRef = ref<HTMLElement | null>(null);
const debugLogPanelRef = ref<HTMLElement | null>(null);
const selectedPuzzle = ref<string>('');
const showEntanglementViewer = ref(false);
const selectedPatternId = ref<string | null>(null);
const showTechniqueManager = ref(false);

// Developer surface (log, debug log, deduction stats, entanglement viewer,
// console capture). Off unless the URL or localStorage opts in; see
// src/utils/debugFlag.ts.
const debugEnabled = isDebugEnabled();
const developerOpen = ref(false);
const debugPreferenceCleared = ref(false);

/** Capture console output only while the developer panel is open. */
function syncConsoleCapture() {
  if (debugEnabled && developerOpen.value) {
    startConsoleCapture();
  } else {
    stopConsoleCapture();
  }
}

function toggleDeveloperPanel() {
  developerOpen.value = !developerOpen.value;
  syncConsoleCapture();
}

function forgetDebugPreference() {
  clearDebugStoredPreference();
  debugPreferenceCleared.value = true;
}

const showThinkingIndicator = computed(() => store.isThinking || store.isAutoSolving);
const expandedLogEntries = ref(new Set<string>());
function toggleLogEntry(key: string) {
  if (expandedLogEntries.value.has(key)) {
    expandedLogEntries.value.delete(key);
  } else {
    expandedLogEntries.value.add(key);
  }
  expandedLogEntries.value = new Set(expandedLogEntries.value);
}

const regionThemeOptions: Array<{ value: RegionTheme; label: string }> = [
  { value: 'default', label: 'Default' },
  { value: 'pastel', label: 'Pastel' },
  { value: 'vibrant', label: 'Vibrant' },
  { value: 'monochrome', label: 'Monochrome' },
  { value: 'ocean', label: 'Ocean' },
  { value: 'forest', label: 'Forest' },
  { value: 'sunset', label: 'Sunset' },
  { value: 'neon', label: 'Neon' },
  { value: 'warm', label: 'Warm' },
  { value: 'cool', label: 'Cool' },
];

/**
 * The registry is one row wide since the last non-schema body was deleted:
 * `schema-based`, which is every rule. The counter counts what can actually be
 * switched off, so it reads "1 of 1" rather than claiming a technique list.
 */
const enabledTechniqueCount = computed(
  () => liveTechniques.filter((tech) => !store.disabledTechniques.includes(tech.id)).length,
);

/** Guide tiers of every registered rule, for the technique manager (P2-7). */
const tierGroups = computed(() => schemasByTier());

/**
 * "Allow case analysis" (P2-8). Default on, stored in localStorage because the
 * store is not where a UI preference belongs and this toggle changes only what
 * the panel shows. When it is off a branch-schema hint is treated as no hint at
 * all, which is what the branch pass contributes: it is the last pass, it runs
 * only after every counting rule has found nothing, and no other rule can
 * produce its move.
 */
const CASE_ANALYSIS_OFF_MESSAGE =
  'This position needs case analysis, which is turned off. Turn on "Allow case analysis" under Techniques to see the move.';

function uiStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

const allowCaseAnalysis = ref(readAllowCaseAnalysis(uiStorage()));

function onToggleCaseAnalysis(event: Event) {
  const allowed = (event.target as HTMLInputElement).checked;
  allowCaseAnalysis.value = allowed;
  writeAllowCaseAnalysis(uiStorage(), allowed);
}

/** True when this hint may not be shown because it comes from a case split. */
function caseAnalysisWithheld(hint: Hint | null): boolean {
  return !!hint && !allowCaseAnalysis.value && isCaseAnalysisHint(hint);
}

watch(selectedPuzzle, () => {
  loadPredefinedPuzzle();
});

// Bundled puzzles live in src/specs/samplePuzzles.ts so the store can offer one
// on a first visit (see loadInitialPuzzle).
const predefinedPuzzles = samplePuzzles;

const violations = computed(() => getRuleViolations(store.puzzle));

function formatLogTimestamp(timestamp: number): string {
  const date = new Date(timestamp);
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const seconds = String(date.getSeconds()).padStart(2, '0');
  const milliseconds = String(date.getMilliseconds()).padStart(3, '0');
  return `${hours}:${minutes}:${seconds}.${milliseconds}`;
}


function onCellClick(coords: Coords) {
  if (store.mode === 'editor') {
    handleCellClickEditor(coords);
  } else {
    handleCellClickPlay(coords);
  }
  store.issues = validateState(store.puzzle);
}

/**
 * Solvability signal (P1-3). One bounded solution count answers "can these
 * marks still be finished?", which the techniques never ask: on an impossible
 * board `findNextHint` still finds trivial-marks work.
 *
 * Cost control: the count is cached per board signature, runs at most once per
 * 400ms of quiet after a mark change, and never runs inside an auto-solve loop
 * (the loop's end does one check instead).
 */
const SOLVABILITY_DEBOUNCE_MS = 400;
let solvabilityTimer: ReturnType<typeof setTimeout> | null = null;
let solvabilityController: AbortController | null = null;

const solvabilitySignature = computed(() => puzzleSignature(store.puzzle));

function cancelPendingSolvabilityCheck() {
  if (solvabilityTimer !== null) {
    clearTimeout(solvabilityTimer);
    solvabilityTimer = null;
  }
}

async function runSolvabilityCheck(noHintFound: boolean) {
  cancelPendingSolvabilityCheck();
  solvabilityController?.abort();
  const controller = new AbortController();
  solvabilityController = controller;
  const probe = await probeSolvability(store.puzzle, { signal: controller.signal });
  if (controller.signal.aborted) return;
  store.solvability = solvabilityFromProbe(probe, noHintFound);
}

function scheduleSolvabilityCheck() {
  if (store.mode !== 'play' || store.isAutoSolving) return;
  cancelPendingSolvabilityCheck();
  solvabilityTimer = setTimeout(() => {
    solvabilityTimer = null;
    if (store.mode !== 'play' || store.isAutoSolving) return;
    void runSolvabilityCheck(false);
  }, SOLVABILITY_DEBOUNCE_MS);
}

// Every board change voids the previous verdict: marks moved, so the answer
// about the old board says nothing about this one.
watch(solvabilitySignature, () => {
  clearSolvabilityCache();
  store.solvability = 'unknown';
  scheduleSolvabilityCheck();
});

const solvabilityNotice = computed(() => {
  if (store.solvability === 'inconsistent' || store.solvability === 'stuck') {
    return solvabilityMessage(store.solvability);
  }
  return null;
});

function onChangeMode(mode: 'editor' | 'play') {
  if (mode === 'play') {
    const regionIssues = validateRegions(store.puzzle.def);
    if (regionIssues.length) {
      // Stay in editor and surface issues.
      store.issues = regionIssues;
      return;
    }
  }
  setMode(mode);
  // Entering play is a fresh board as far as the signal is concerned: a board
  // restored from storage may already be contradictory.
  if (mode === 'play') scheduleSolvabilityCheck();
}

const hintCardRef = ref<HTMLElement | null>(null);
watch(
  () => store.currentHint,
  (hint) => {
    if (!hint || !store.scrollToHint) return;
    // A phone shows the board full-width, so the hint lands below the fold.
    nextTick(() => hintCardRef.value?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
  },
);

const regionsUsed = computed(() => new Set(store.puzzle.def.regions.flat()).size);
const canEnterPlay = computed(() => validateRegions(store.puzzle.def).length === 0);

function onChangeSelection(mode: 'region' | 'star' | 'cross' | 'erase' | 'cycle') {
  setSelectionMode(mode);
}

function onSelectRegion(id: number) {
  setSelectedRegion(id);
}

function onChangeTheme(theme: RegionTheme) {
  setRegionTheme(theme);
}

function onPatternClick(patternId: string) {
  selectedPatternId.value = patternId;
  showEntanglementViewer.value = true;
}

async function requestHint() {
  const signal = beginSolveRun();
  // Set thinking state immediately so UI can update
  store.isThinking = true;
  store.currentTechnique = null;

  // Allow Vue to update the DOM
  await nextTick();
  if (signal.aborted) {
    store.isThinking = false;
    store.currentTechnique = null;
    return;
  }
  // Wait for browser to paint the spinner
  await new Promise(resolve => {
    requestAnimationFrame(() => {
      setTimeout(resolve, 100); // Give enough time for spinner to be visible
    });
  });
  if (signal.aborted) {
    store.isThinking = false;
    store.currentTechnique = null;
    return;
  }

  // Now call findNextHint (it will manage isThinking from here)
  const hint = await findNextHint(store.puzzle);
  if (caseAnalysisWithheld(hint)) {
    store.currentHint = null;
    store.issues = [CASE_ANALYSIS_OFF_MESSAGE];
    return;
  }
  store.currentHint = hint;
  if (!hint) {
    store.issues = signal.aborted
      ? ['Stopped.']
      : ['No further logical hint found with current techniques.'];
    if (!signal.aborted) {
      // Solutions may exist (a technique is missing) or not (the marks are
      // contradictory). The bounded count is what separates the two.
      await runSolvabilityCheck(true);
    }
  } else {
    store.issues = [];
  }
}

function applyHint() {
  applyHintToState(store.currentHint);
  store.currentHint = null; // Clear hint after applying
  store.issues = validateState(store.puzzle);
}

async function trySolve() {
  if (store.mode !== 'play') return;
  const signal = beginSolveRun();
  store.isAutoSolving = true;
  store.currentHint = null;

  const startTime = performance.now();
  const maxIterations = 500; // Safety limit
  let iteration = 0;
  let hintsApplied = 0;
  // Propagated to the single check at the end of the run: an auto-solve that
  // ran out of hints is exactly the ``stuck`` case.
  let endedWithoutHint = false;

  try {
    while (iteration < maxIterations) {
      if (signal.aborted) {
        const endTime = performance.now();
        const totalTimeMs = endTime - startTime;

        addLogEntry({
          timestamp: Date.now(),
          technique: 'Try Solve',
          timeMs: totalTimeMs,
          message: `Stopped: User cancelled. Applied ${hintsApplied} step${hintsApplied !== 1 ? 's' : ''} (${totalTimeMs.toFixed(2)}ms total)`,
          testedTechniques: [],
        });

        store.currentHint = null;
        store.issues = ['Stopped.'];
        return;
      }
    // Check if puzzle is already complete
    if (isPuzzleComplete(store.puzzle)) {
      const endTime = performance.now();
      const totalTimeMs = endTime - startTime;

      // Add summary log entry
      addLogEntry({
        timestamp: Date.now(),
        technique: 'Try Solve',
        timeMs: totalTimeMs,
        message: `Solved puzzle in ${hintsApplied} step${hintsApplied !== 1 ? 's' : ''} (${totalTimeMs.toFixed(2)}ms total)`,
        testedTechniques: [],
      });

      store.issues = [];
      store.currentHint = null;
      return;
    }

    // Find next hint
    const hint = await findNextHint(store.puzzle);

    // A withheld case-split hint ends the run the same way an exhausted solver
    // does, and is reported as such: the board is not stuck, the setting is.
    if (caseAnalysisWithheld(hint)) {
      store.currentHint = null;
      store.issues = [CASE_ANALYSIS_OFF_MESSAGE];
      return;
    }

    if (!hint) {
      const endTime = performance.now();
      const totalTimeMs = endTime - startTime;

      // Add summary log entry
      addLogEntry({
        timestamp: Date.now(),
        technique: 'Try Solve',
        timeMs: totalTimeMs,
        message: `Stopped: No more hints found. Applied ${hintsApplied} step${hintsApplied !== 1 ? 's' : ''} (${totalTimeMs.toFixed(2)}ms total)`,
        testedTechniques: [],
      });

      store.currentHint = null;
      store.issues = signal.aborted
        ? ['Stopped.']
        : ['No further logical hint found with current techniques.'];
      endedWithoutHint = !signal.aborted;
      return;
    }

    // Apply the hint immediately
    applyHintToState(hint);
    store.currentHint = null;
    store.issues = validateState(store.puzzle);
    hintsApplied++;

    // Check for basic constraint violations (error cells)
    const violations = getRuleViolations(store.puzzle);
    const hasViolations = violations.rows.size > 0 ||
      violations.cols.size > 0 ||
      violations.regions.size > 0 ||
      violations.adjacentCells.size > 0;

    if (hasViolations) {
      const endTime = performance.now();
      const totalTimeMs = endTime - startTime;

      // Add summary log entry
      addLogEntry({
        timestamp: Date.now(),
        technique: 'Try Solve',
        timeMs: totalTimeMs,
        message: `Stopped: Basic constraint violated (error cells detected). Applied ${hintsApplied} step${hintsApplied !== 1 ? 's' : ''} (${totalTimeMs.toFixed(2)}ms total)`,
        testedTechniques: [],
      });

      store.currentHint = null;
      return;
    }

    // Yield to allow UI to update (prefer rAF so the browser can paint).
    await yieldToBrowser();

    iteration++;
  }

  // Reached max iterations
  const endTime = performance.now();
  const totalTimeMs = endTime - startTime;

  // Add summary log entry
  addLogEntry({
    timestamp: Date.now(),
    technique: 'Try Solve',
    timeMs: totalTimeMs,
    message: `Stopped: Reached maximum iterations (${maxIterations}). Applied ${hintsApplied} step${hintsApplied !== 1 ? 's' : ''} (${totalTimeMs.toFixed(2)}ms total)`,
    testedTechniques: [],
  });

  store.currentHint = null;
  store.issues = ['Reached maximum iterations. Puzzle may be unsolvable with current techniques.'];
  } finally {
    store.isAutoSolving = false;
    // One check for the whole run, not one per applied hint.
    if (store.mode === 'play') void runSolvabilityCheck(endedWithoutHint);
  }
}

function stopSolve() {
  stopSolveRun();
}

function clearBoard() {
  clearStarsAndCrosses();
  store.issues = validateState(store.puzzle);
}

function onTechniqueToggle(technique: TechniqueId, event: Event) {
  const enabled = (event.target as HTMLInputElement).checked;
  setTechniqueEnabled(technique, enabled);
}

function onEnableAllTechniques() {
  enableAllTechniques();
}

function handleUndo() {
  undo();
  store.issues = validateState(store.puzzle);
}

function handleRedo() {
  redo();
  store.issues = validateState(store.puzzle);
}

function handleKeyDown(event: KeyboardEvent) {
  const target = event.target as HTMLElement;
  if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return;

  // Undo and redo work in both modes: the editor repaints regions, and a
  // mis-tap there is as recoverable as one in play.
  const modifier = event.metaKey || event.ctrlKey;
  if (modifier && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    if (event.shiftKey) handleRedo();
    else handleUndo();
    return;
  }
  if (modifier && event.key.toLowerCase() === 'y') {
    event.preventDefault();
    handleRedo();
    return;
  }

  if (store.mode !== 'play') return;

  if (event.key.toLowerCase() === 'h') {
    event.preventDefault();
    requestHint();
  } else if (event.key.toLowerCase() === 'a') {
    event.preventDefault();
    applyHint();
  } else if (event.key.toLowerCase() === 's') {
    event.preventDefault();
    setSelectionMode('star');
  } else if (event.key.toLowerCase() === 'x') {
    event.preventDefault();
    setSelectionMode('cross');
  } else if (event.key.toLowerCase() === 'e') {
    event.preventDefault();
    setSelectionMode('erase');
  }
}

function encodePuzzleToUrl(): string {
  const text = formatPuzzleString();
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodePuzzleFromUrl(encoded: string): { regions: number[][]; cells: CellState[][] } | null {
  try {
    const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const text = atob(base64);
    const result = parsePuzzleString(text);
    if (result.error) return null;
    return { regions: result.regions, cells: result.cells };
  } catch {
    return null;
  }
}

function updateUrlFromPuzzle() {
  const encoded = encodePuzzleToUrl();
  const url = new URL(window.location.href);
  url.searchParams.set('p', encoded);
  window.history.replaceState(null, '', url.toString());
}

onMounted(() => {
  window.addEventListener('keydown', handleKeyDown);

  const params = new URLSearchParams(window.location.search);
  const encoded = params.get('p');
  if (encoded) {
    const decoded = decodePuzzleFromUrl(encoded);
    if (decoded) {
      replacePuzzleFromImport(decoded.regions, decoded.cells);
      store.issues = validateRegions(store.puzzle.def);
    }
  }

  // A board restored from storage can already carry a contradictory cross, so
  // the first verdict is not waited for until the first tap.
  if (store.mode === 'play') scheduleSolvabilityCheck();
});

watch(
  () => store.puzzle,
  () => { updateUrlFromPuzzle(); },
  { deep: true },
);

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeyDown);
  stopConsoleCapture();
});

function parsePuzzleString(raw: string): { regions: number[][]; cells: CellState[][]; error: string | null } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { regions: [], cells: [], error: 'Paste a 10×10 grid first.' };
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length !== 10) {
    return { regions: [], cells: [], error: `Expected 10 rows, found ${lines.length}.` };
  }

  const regions: number[][] = [];
  const cells: CellState[][] = [];

  for (let r = 0; r < 10; r += 1) {
    const parts = lines[r].split(/\s+/).filter((p) => p.length > 0);
    if (parts.length !== 10) {
      return { regions: [], cells: [], error: `Row ${r + 1} has ${parts.length} entries, expected 10.` };
    }

    const regionRow: number[] = [];
    const cellRow: CellState[] = [];

    for (let c = 0; c < 10; c += 1) {
      const token = parts[c];
      const match = token.match(/^(\d+)([sxSX])?$/);
      if (!match) {
        return { regions: [], cells: [], error: `Invalid token "${token}" at row ${r + 1}, col ${c + 1}. Use e.g. "3", "3s", "3x".` };
      }
      let regionId = parseInt(match[1], 10);
      const mark = match[2];

      // Accept 0..9 input (0 -> A, 1 -> B, ..., 9 -> J)
      if (regionId < 0 || regionId > 9) {
        return { regions: [], cells: [], error: `Region id ${regionId} at row ${r + 1}, col ${c + 1} is out of range 0–9 (A–J).` };
      }

      regionRow.push(regionId);

      let cellState: CellState = 'empty';
      if (mark) {
        if (mark.toLowerCase() === 's') cellState = 'star';
        else if (mark.toLowerCase() === 'x') cellState = 'cross';
      }
      cellRow.push(cellState);
    }

    regions.push(regionRow);
    cells.push(cellRow);
  }

  return { regions, cells, error: null };
}

function applyImport() {
  importError.value = null;
  const result = parsePuzzleString(importText.value);
  if (result.error) {
    importError.value = result.error;
    return;
  }

  replacePuzzleFromImport(result.regions, result.cells);
  store.issues = validateRegions(store.puzzle.def);
}

function formatPuzzleString(): string {
  const rows: string[] = [];
  for (let r = 0; r < 10; r += 1) {
    const tokens: string[] = [];
    for (let c = 0; c < 10; c += 1) {
      let regionId = store.puzzle.def.regions[r][c];
      // Map region 10 to 0 for output
      if (regionId === 10) regionId = 0;

      const cellState = store.puzzle.cells[r][c];
      let token = String(regionId);
      if (cellState === 'star') {
        token += 's';
      } else if (cellState === 'cross') {
        token += 'x';
      }
      tokens.push(token);
    }
    rows.push(tokens.join(' '));
  }
  return rows.join('\n');
}

async function copyPuzzle() {
  try {
    const puzzleString = formatPuzzleString();
    await navigator.clipboard.writeText(puzzleString);
    // Optionally show a brief success message
    importError.value = null;
  } catch (err) {
    importError.value = 'Failed to copy puzzle to clipboard.';
  }
}

async function copyShareLink() {
  try {
    updateUrlFromPuzzle();
    await navigator.clipboard.writeText(window.location.href);
    importError.value = null;
  } catch {
    importError.value = 'Failed to copy link to clipboard.';
  }
}

function loadPredefinedPuzzle() {
  if (!selectedPuzzle.value) return;

  const puzzle = predefinedPuzzles.find(p => p.name === selectedPuzzle.value);
  if (!puzzle) return;

  importError.value = null;
  importText.value = puzzle.data;
  const result = parsePuzzleString(importText.value);
  if (result.error) {
    importError.value = result.error;
    return;
  }

  replacePuzzleFromImport(result.regions, result.cells);
  store.issues = validateRegions(store.puzzle.def);
  // Clear selection after loading
  selectedPuzzle.value = '';
}

// Auto-scroll log to bottom when new entries are added
function scrollLogToBottom() {
  nextTick(() => {
    if (logPanelRef.value) {
      logPanelRef.value.scrollTop = logPanelRef.value.scrollHeight;
    }
  });
}

// Auto-scroll debug log to bottom when new entries are added
function scrollDebugLogToBottom() {
  nextTick(() => {
    if (debugLogPanelRef.value) {
      debugLogPanelRef.value.scrollTop = debugLogPanelRef.value.scrollHeight;
    }
  });
}

// Watch for changes to log entries and auto-scroll
watch(
  () => [store.logEntries.length, store.preservedLogEntries.length, store.showLog],
  () => {
    if (store.showLog) {
      scrollLogToBottom();
    }
  }
);

// Watch for changes to console log entries and auto-scroll
watch(
  () => [store.consoleLogEntries.length, store.showDebugLog],
  () => {
    if (store.showDebugLog) {
      scrollDebugLogToBottom();
    }
  }
);
</script>

<template>
  <div class="app-shell">
    <div class="card">
      <div class="card-header">
        <div>
          <div style="font-weight: 600">
            Star Battle 10×10 · 2★
          </div>
          <div class="subtle-text">
            Editor and board
          </div>
        </div>
        <div class="pill">
          10×10 · 2★
        </div>
      </div>

      <ModeToolbar :mode="store.mode" :selection-mode="store.selectionMode"
        :show-row-col-numbers="store.showRowColNumbers" :show-area-labels="store.showAreaLabels" :can-undo="canUndo()"
        :can-redo="canRedo()" :region-theme="store.regionTheme" :theme-options="regionThemeOptions"
        :auto-mark-neighbors="store.autoMarkNeighbors"
        :regions-used="regionsUsed" :can-enter-play="canEnterPlay" :scroll-to-hint="store.scrollToHint"
        @change-mode="onChangeMode" @change-selection="onChangeSelection" @request-hint="requestHint"
        @clear-regions="clearRegions"
        @apply-hint="applyHint" @try-solve="trySolve" @stop-solve="stopSolve" @clear="clearBoard"
        @toggle-row-col-numbers="() => setShowRowColNumbers(!store.showRowColNumbers)"
        @toggle-area-labels="() => setShowAreaLabels(!store.showAreaLabels)" @undo="handleUndo" @redo="handleRedo"
        @change-theme="onChangeTheme" @toggle-auto-mark-neighbors="toggleAutoMarkNeighbors"
        @toggle-scroll-to-hint="setScrollToHint(!store.scrollToHint)" />

      <div v-if="store.mode === 'editor'" class="editor-layout">
        <div class="editor-layout__board">
          <StarBattleBoard :state="store.puzzle" selection-mode="region" :selected-region-id="store.selectedRegionId"
            :hint-highlight="store.currentHint?.highlights ?? null" :result-cells="store.currentHint?.resultCells ?? []"
            :show-row-col-numbers="store.showRowColNumbers" :violations="violations" mode="editor"
            @cell-click="onCellClick" />
        </div>
        <div class="editor-layout__side">
          <RegionPicker :selected-id="store.selectedRegionId" @select-region="onSelectRegion" />
          <div class="issues-list" v-if="store.issues.length">
            <div>Issues</div>
            <ul>
              <li v-for="issue in store.issues" :key="issue">
                {{ issue }}
              </li>
            </ul>
          </div>
        </div>
      </div>

      <div v-else style="margin-top: 0.6rem">
        <StarBattleBoard :state="store.puzzle" :selection-mode="store.selectionMode"
          :selected-region-id="store.selectedRegionId" :hint-highlight="store.currentHint?.highlights ?? null"
          :result-cells="store.currentHint?.resultCells ?? []" :show-row-col-numbers="store.showRowColNumbers"
          :show-area-labels="store.showAreaLabels || !!store.currentHint" :violations="violations" mode="play"
          @cell-click="onCellClick" />
        <div v-if="showThinkingIndicator" class="thinking-indicator">
          <div class="thinking-spinner"></div>
          <span>
            <template v-if="store.currentTechnique">Testing {{ store.currentTechnique }}...</template>
            <template v-else>Looking for hint...</template>
          </span>
        </div>
        <div v-if="isPuzzleComplete(store.puzzle)" class="completion-status">
          Puzzle complete
        </div>
        <div class="issues-list" v-else-if="store.issues.length">
          <div>Status</div>
          <ul>
            <li v-for="issue in store.issues" :key="issue">
              {{ issue }}
            </li>
          </ul>
        </div>
        <div v-if="solvabilityNotice" class="solvability-status"
          :class="`solvability-status--${store.solvability}`">
          {{ solvabilityNotice }}
        </div>
      </div>
    </div>

    <div class="card" ref="hintCardRef">
      <HintPanel
        v-if="store.mode === 'play' && !store.isAutoSolving"
        :hint="store.currentHint"
        :solvability="store.solvability"
        :deductions="store.filteredDeductions"
        @pattern-click="onPatternClick"
      />

      <div class="toggle-stack" style="margin-top: 1rem">
        <!-- Developer surface: hidden unless ?debug=1 or sbs:debug=1. -->
        <template v-if="debugEnabled">
          <div class="toggle-block toggle-block--developer">
            <button type="button" class="btn secondary toggle-button" @click="toggleDeveloperPanel()">
              <span class="material-symbols-outlined btn__icon" aria-hidden="true">construction</span>
              <span class="btn__label">{{ developerOpen ? 'Hide' : 'Show' }} developer tools</span>
            </button>
            <div v-if="developerOpen" class="panel-after-toggle developer-panel">
              <div class="developer-panel__note">
                Console capture runs only while this panel is open.
                <template v-if="debugPreferenceCleared">Stored preference cleared.</template>
                <template v-else>
                  Enabled by <code>?debug=1</code> or <code>sbs:debug=1</code> in localStorage.
                  <button type="button" class="developer-panel__link" @click="forgetDebugPreference()">
                    Forget stored preference
                  </button>
                </template>
              </div>

              <div class="toggle-block">
                <button type="button" class="btn secondary toggle-button"
                  @click="showEntanglementViewer = !showEntanglementViewer">
                  <span class="material-symbols-outlined btn__icon" aria-hidden="true">auto_awesome_motion</span>
                  <span class="btn__label">{{ showEntanglementViewer ? 'Hide' : 'Show' }} entanglement patterns</span>
                </button>
                <div v-if="showEntanglementViewer" class="panel-after-toggle panel-after-toggle--entanglement">
                  <div class="embedded-card">
                    <EntanglementViewer :selected-pattern-id="selectedPatternId"
                      @pattern-selected="selectedPatternId = $event" />
                  </div>
                </div>
              </div>

              <template v-if="store.mode === 'play'">
                <div class="toggle-block">
                  <button type="button" class="btn secondary toggle-button" @click="setShowLog(!store.showLog)">
                    <span class="material-symbols-outlined btn__icon" aria-hidden="true">list_alt</span>
                    <span class="btn__label">{{ store.showLog ? 'Hide' : 'Show' }} log</span>
                  </button>
                  <div v-if="store.showLog" class="panel-after-toggle">
                    <div class="panel-with-icon">
                      <button v-if="store.logEntries.length > 0 || store.preservedLogEntries.length > 0" type="button"
                        class="panel-clear-icon" aria-label="Clear log" @click="clearLog()">
                        <span class="material-symbols-outlined" aria-hidden="true">delete_sweep</span>
                      </button>
                      <div ref="logPanelRef" class="log-panel">
                        <div v-if="store.preservedLogEntries.length > 0" class="log-section">
                          <div class="log-section-header">Preserved log</div>
                          <div class="log-entries">
                            <div v-for="(entry, index) in store.preservedLogEntries" :key="`preserved-${index}`"
                              class="log-entry">
                              <div class="log-header">
                                <span class="log-timestamp">{{ formatLogTimestamp(entry.timestamp) }}</span>
                                <button
                                  v-if="entry.testedTechniques && entry.testedTechniques.length > 0"
                                  class="log-technique log-technique--expandable"
                                  :aria-expanded="expandedLogEntries.has(`preserved-${index}`)"
                                  @click="toggleLogEntry(`preserved-${index}`)">
                                  {{ entry.technique }}
                                </button>
                                <span v-else class="log-technique">{{ entry.technique }}</span>
                                <span class="log-time">
                                  ({{ entry.timeMs.toFixed(2) }}ms
                                  <span v-if="entry.testedTechniques && entry.testedTechniques.length > 0">
                                    / {{entry.testedTechniques.reduce((sum, t) => sum + t.timeMs, 0).toFixed(2)}}ms total
                                  </span>)
                                </span>
                              </div>
                              <div class="log-message">{{ entry.message }}</div>
                              <div v-if="entry.contributingTechniques && entry.contributingTechniques.length > 0" class="log-contributors">
                                via: {{ entry.contributingTechniques.join(', ') }}
                              </div>
                              <div v-if="expandedLogEntries.has(`preserved-${index}`) && entry.testedTechniques && entry.testedTechniques.length > 0"
                                class="log-tested-techniques">
                                <div v-for="t in entry.testedTechniques" :key="t.technique" class="log-tested-row">
                                  <span class="log-tested-name">{{ t.technique }}</span>
                                  <span class="log-tested-time">{{ t.timeMs.toFixed(1) }}ms</span>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>

                        <div v-if="store.preservedLogEntries.length > 0 && store.logEntries.length > 0" class="log-splitter">
                      
                        </div>

                        <div v-if="store.logEntries.length > 0" class="log-section">
                          <div class="log-section-header">Current log</div>
                          <div class="log-entries">
                            <div v-for="(entry, index) in store.logEntries" :key="`current-${index}`" class="log-entry">
                              <div class="log-header">
                                <span class="log-timestamp">{{ formatLogTimestamp(entry.timestamp) }}</span>
                                <button
                                  v-if="entry.testedTechniques && entry.testedTechniques.length > 0"
                                  class="log-technique log-technique--expandable"
                                  :aria-expanded="expandedLogEntries.has(`current-${index}`)"
                                  @click="toggleLogEntry(`current-${index}`)">
                                  {{ entry.technique }}
                                </button>
                                <span v-else class="log-technique">{{ entry.technique }}</span>
                                <span class="log-time">
                                  ({{ entry.timeMs.toFixed(2) }}ms
                                  <span v-if="entry.testedTechniques && entry.testedTechniques.length > 0">
                                    / {{entry.testedTechniques.reduce((sum, t) => sum + t.timeMs, 0).toFixed(2)}}ms total
                                  </span>)
                                </span>
                              </div>
                              <div class="log-message">{{ entry.message }}</div>
                              <div v-if="entry.contributingTechniques && entry.contributingTechniques.length > 0" class="log-contributors">
                                via: {{ entry.contributingTechniques.join(', ') }}
                              </div>
                              <div v-if="expandedLogEntries.has(`current-${index}`) && entry.testedTechniques && entry.testedTechniques.length > 0"
                                class="log-tested-techniques">
                                <div v-for="t in entry.testedTechniques" :key="t.technique" class="log-tested-row">
                                  <span class="log-tested-name">{{ t.technique }}</span>
                                  <span class="log-tested-time">{{ t.timeMs.toFixed(1) }}ms</span>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>

                        <div v-if="store.logEntries.length === 0 && store.preservedLogEntries.length === 0" class="log-empty">
                          No log entries yet. Request a hint to see solver progress.
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div class="toggle-block">
                  <button type="button" class="btn secondary toggle-button" @click="setShowDebugLog(!store.showDebugLog)">
                    <span class="material-symbols-outlined btn__icon" aria-hidden="true">bug_report</span>
                    <span class="btn__label">{{ store.showDebugLog ? 'Hide' : 'Show' }} debug log</span>
                  </button>
                  <div v-if="store.showDebugLog" class="panel-after-toggle">
                    <div class="panel-with-icon">
                      <button v-if="store.consoleLogEntries.length > 0" type="button" class="panel-clear-icon"
                        aria-label="Clear debug log" @click="clearConsoleLog()">
                        <span class="material-symbols-outlined" aria-hidden="true">delete</span>
                      </button>
                      <div ref="debugLogPanelRef" class="debug-log-panel">
                        <div class="debug-log-header">
                          <div class="log-section-header">Console Debug Log</div>
                          <div class="debug-log-count">{{ store.consoleLogEntries.length }} entries</div>
                        </div>
                        <div v-if="store.consoleLogEntries.length > 0" class="debug-log-entries">
                          <div v-for="(entry, index) in store.consoleLogEntries" :key="index"
                            :class="['debug-log-entry', `debug-log-entry--${entry.level}`]">
                            <div class="debug-log-header-line">
                              <span class="debug-log-timestamp">{{ formatLogTimestamp(entry.timestamp) }}</span>
                              <span :class="['debug-log-level', `debug-log-level--${entry.level}`]">
                                {{ entry.level.toUpperCase() }}
                              </span>
                            </div>
                            <div class="debug-log-content">{{ entry.formatted }}</div>
                          </div>
                        </div>
                        <div v-else class="log-empty">
                          No console logs yet. Console output will appear here.
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div class="toggle-block">
                  <button type="button" class="btn secondary toggle-button" @click="setShowDeductionStats(!store.showDeductionStats)">
                    <span class="material-symbols-outlined btn__icon" aria-hidden="true">analytics</span>
                    <span class="btn__label">{{ store.showDeductionStats ? 'Hide' : 'Show' }} deduction stats</span>
                  </button>
                  <div v-if="store.showDeductionStats" class="panel-after-toggle">
                    <div class="deduction-stats-panel">
                      <div v-if="store.deductionStats.lastUpdated === null" class="log-empty">
                        No stats yet. Request a hint to see deduction stats.
                      </div>
                      <template v-else>
                        <div class="deduction-stats-section">
                          <div class="deduction-stats-heading">
                            Generated
                            <span class="deduction-stats-total">{{ store.deductionStats.generated.total }}</span>
                          </div>
                          <div v-if="store.deductionStats.generated.total > 0" class="deduction-stats-rows">
                            <div v-for="[kind, count] in Object.entries(store.deductionStats.generated.byKind)" :key="kind" class="deduction-stats-row">
                              <span class="deduction-stats-label">{{ kind }}</span>
                              <span class="deduction-stats-count">{{ count }}</span>
                            </div>
                          </div>
                        </div>
                        <div class="deduction-stats-section">
                          <div class="deduction-stats-heading">
                            Used
                            <span class="deduction-stats-total">{{ store.deductionStats.used.total }}</span>
                          </div>
                          <div v-if="store.deductionStats.used.total > 0" class="deduction-stats-rows">
                            <div v-for="[kind, count] in Object.entries(store.deductionStats.used.byKind)" :key="kind" class="deduction-stats-row">
                              <span class="deduction-stats-label">{{ kind }}</span>
                              <span class="deduction-stats-count">{{ count }}</span>
                            </div>
                          </div>
                        </div>
                        <div class="deduction-stats-section">
                          <div class="deduction-stats-heading">By technique (used)</div>
                          <div v-if="store.deductionStats.used.total > 0" class="deduction-stats-rows">
                            <div v-for="[techId, count] in Object.entries(store.deductionStats.used.byTechnique)" :key="techId" class="deduction-stats-row">
                              <span class="deduction-stats-label">{{ techniqueNameById[techId as keyof typeof techniqueNameById] ?? techId }}</span>
                              <span class="deduction-stats-count">{{ count }}</span>
                            </div>
                          </div>
                          <div v-else class="log-empty">None</div>
                        </div>
                      </template>
                    </div>
                  </div>
                </div>
              </template>
            </div>
          </div>
        </template>

        <template v-if="store.mode === 'play'">
          <div class="toggle-block">
            <button type="button" class="btn secondary toggle-button"
              @click="showTechniqueManager = !showTechniqueManager">
              <span class="material-symbols-outlined btn__icon" aria-hidden="true">extension</span>
              <span class="btn__label">{{ showTechniqueManager ? 'Hide' : 'Show' }} techniques ({{ enabledTechniqueCount
              }}/{{ liveTechniques.length }})</span>
            </button>
            <div v-if="showTechniqueManager" class="panel-after-toggle">
              <div class="technique-manager">
                <div class="technique-manager__header">
                  <div class="technique-manager__title">Which rules the solver may use</div>
                  <div class="technique-manager__actions">
                    <button type="button" class="btn tertiary" @click="onEnableAllTechniques()">
                      <span class="material-symbols-outlined btn__icon" aria-hidden="true">select_all</span>
                      <span class="btn__label">Enable all</span>
                    </button>
                  </div>
                </div>
                <div class="technique-grid">
                  <label v-for="tech in techniquesInOrder" :key="tech.id" class="technique-toggle"
                    :class="{ 'technique-toggle--inert': tech.disabled }">
                    <input v-if="!tech.disabled" type="checkbox" :checked="isTechniqueEnabled(tech.id)"
                      @change="onTechniqueToggle(tech.id, $event)" />
                    <div class="technique-toggle__info">
                      <div class="technique-toggle__name">{{ tech.name }}</div>
                      <div class="technique-toggle__id">
                        {{ tech.disabled ? 'Registered, but its body returns nothing' : 'Every rule in the tiers below runs inside it' }}
                      </div>
                    </div>
                  </label>
                </div>

                <label class="technique-toggle technique-toggle--case">
                  <input type="checkbox" :checked="allowCaseAnalysis" @change="onToggleCaseAnalysis" />
                  <div class="technique-toggle__info">
                    <div class="technique-toggle__name">Allow case analysis</div>
                    <div class="technique-toggle__id">
                      Rules that assume a cell, follow what it forces, and rule the assumption out
                      (tier 3). Slower than counting, and the move they find is not reachable any
                      other way. Off means those hints are withheld instead of shown.
                    </div>
                  </div>
                </label>

                <div class="technique-tiers">
                  <div class="technique-tiers__title">Rules by guide tier</div>
                  <div v-for="group in tierGroups" :key="group.tier" class="technique-tiers__row">
                    <span class="technique-tiers__heading">{{ group.heading }}</span>
                    <span class="technique-tiers__count">
                      {{ group.schemaIds.length }} rule{{ group.schemaIds.length === 1 ? '' : 's' }}<template
                        v-if="group.branchCount"> · {{ group.branchCount }} by case analysis</template>
                    </span>
                  </div>
                  <div class="subtle-text">
                    Named one by one in <code>TECHNIQUES.md</code>, in this order.
                  </div>
                </div>
              </div>
            </div>
          </div>
        </template>
      </div>

      <div v-if="store.mode === 'editor'" class="editor-import-section">
        <div style="font-size: 0.85rem; font-weight: 600; margin-bottom: 0.35rem">
          Load predefined puzzle
        </div>
        <select v-model="selectedPuzzle"
          style="width: 100%; padding: 0.3rem 0.5rem; border-radius: 0.5rem; border: 1px solid rgba(148, 163, 184, 0.4); background: rgba(15, 23, 42, 0.9); color: #e5e7eb; font-size: 0.8rem; cursor: pointer; margin-bottom: 1rem;">
          <option value="">Select a puzzle...</option>
          <option v-for="puzzle in predefinedPuzzles" :key="puzzle.name" :value="puzzle.name">
            {{ puzzle.name }}
          </option>
        </select>
        <div style="font-size: 0.85rem; font-weight: 600; margin-bottom: 0.35rem">
          Paste 10×10 puzzle
        </div>
        <div class="subtle-text" style="margin-bottom: 0.35rem">
          Space-separated entries, each like <code>3</code>, <code>3s</code> (star), or <code>3x</code> (cross).
          Use digits 0–9; 0 will be mapped to region 10.
        </div>
        <textarea v-model="importText" rows="10"
          style="width: 100%; resize: vertical; border-radius: 0.5rem; border: 1px solid rgba(148,163,184,0.5); background:#020617; color:#e5e7eb; padding:0.5rem; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace; font-size:0.8rem;" />
        <div class="form-actions">
          <button type="button" class="btn secondary" @click="applyImport">
            <span class="material-symbols-outlined btn__icon" aria-hidden="true">file_upload</span>
            <span class="btn__label">Apply pasted puzzle</span>
          </button>
          <button type="button" class="btn secondary" @click="copyPuzzle">
            <span class="material-symbols-outlined btn__icon" aria-hidden="true">content_copy</span>
            <span class="btn__label">Copy current puzzle</span>
          </button>
          <button type="button" class="btn secondary" @click="copyShareLink">
            <span class="material-symbols-outlined btn__icon" aria-hidden="true">share</span>
            <span class="btn__label">Copy share link</span>
          </button>
          <span v-if="importError" style="color:#f97373; font-size:0.78rem;">
            {{ importError }}
          </span>
        </div>
      </div>

    </div>

    <div class="app-footer">
      <span class="footer-text">{{ commitHash }} · {{ buildTime }}</span>
    </div>
  </div>
</template>
