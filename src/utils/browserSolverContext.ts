/**
 * Browser wiring for the solver context (review P1-14).
 *
 * `src/logic` no longer imports the store or calls `requestAnimationFrame`; it
 * takes a `SolverContext` and reports through it. This module is the browser
 * implementation of that context: the store is the UI, so progress, the
 * deduction pool, the developer log and the spinner all land in it exactly as
 * they did when the solver wrote them directly.
 *
 * `src/main.ts` installs one instance at startup:
 *
 *     installBrowserSolverContext();
 *
 * Tests run without it, which is the point: `findNextHint` then falls back to
 * the no-op default context and needs neither jsdom nor a frame shim.
 */

import { addLogEntry, store, updateDeductionStats } from '../store/puzzleStore';
import {
  installSolverContext,
  type SolverContext,
  type YieldReason,
} from '../logic/solverContext';

type PuzzleStore = typeof store;

/** One `requestAnimationFrame` for `frame`, one macrotask for `tick`. */
function browserYield(reason: YieldReason): Promise<void> {
  if (reason === 'frame' && typeof requestAnimationFrame === 'function') {
    return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

export function createBrowserContext(puzzleStore: PuzzleStore = store): SolverContext {
  return {
    // Getters, not values: the store replaces the controller for every solve
    // run (`beginSolveRun`) and the technique list changes while playing.
    get signal() {
      return puzzleStore.solveAbortController?.signal ?? null;
    },
    get disabledTechniques() {
      return puzzleStore.disabledTechniques;
    },
    onProgress(label) {
      puzzleStore.currentTechnique = label;
    },
    progress() {
      return puzzleStore.currentTechnique;
    },
    yield: browserYield,
    now: () => performance.now(),
    onDeductions(used, generated) {
      puzzleStore.filteredDeductions = used;
      if (generated) updateDeductionStats(generated, used);
    },
    onLog(entry) {
      addLogEntry(entry);
    },
    onThinking(thinking) {
      puzzleStore.isThinking = thinking;
    },
  };
}

/** Install the store-backed context for the whole application. */
export function installBrowserSolverContext(puzzleStore: PuzzleStore = store): void {
  installSolverContext(createBrowserContext(puzzleStore));
}
