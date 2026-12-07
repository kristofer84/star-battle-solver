/**
 * Star Battle search: completion counting.
 *
 * One engine, two entry points. {@link countSolutions} is the synchronous
 * reference the tests use; {@link countSolutionsAsync} is the same count behind
 * a cancellation-aware wrapper for the interactive path (the schema verifier and
 * the branch pass). Both share {@link runCount}, so a count cannot mean one
 * thing in a test and another in the solver.
 *
 * ## Why the engine looks like this
 *
 * It used to be two hand-copied DFS bodies that decided one *cell* at a time in
 * row-major order: star or cross, 100 binary decisions deep, pruned only by
 * "each unit still has enough empty cells". Measured on the published example
 * board, counting completions of a 10x10 2-star position cost 200-1200 ms, and
 * every forcedness proof the schema verifier makes is one such count. That was
 * the whole per-hint cost budget of the solver (see `specs/`), so the search
 * shape, not the rules, was what made a hint slow.
 *
 * The engine now enumerates *stars per row* instead: row r has to end with
 * exactly `starsPerUnit` stars, so the branch is over which still-placeable
 * columns of that row take them. Depth is `size` instead of `size²`, and the
 * cross decisions disappear, because a cell is a cross exactly when nothing
 * places a star there. Two consequences:
 *
 * - The cross work is skipped, not approximated. Every enumerated assignment is
 *   a set of star cells; adjacency is enforced by an `adjCount` counter per cell
 *   (incremented for the 8 neighbours on placement, O(8) per star), column and
 *   region quotas by their counts. The block rule the old bodies also checked
 *   (no two stars in a 2×2) is implied by adjacency, so it is not re-checked.
 * - `maxDepth` counts rows decided, not cells decided. It is only used by
 *   `tests/solver.test.ts` ("with only 5 levels of depth we can't complete a
 *   10×10"), which holds either way.
 *
 * Counts are the same as before: validated against the old implementation on 20
 * positions of the example board (empty, partially marked, and 12 random
 * star/cross patterns) before the old bodies were removed, and the whole test
 * suite after. Speed on those same positions: 4816 ms -> 64 ms in total, with
 * the single worst case (exhausting a 10x10 2-star position under one assumed
 * star) at 9.6 ms instead of 339 ms.
 *
 * Region quotas are checked for equality at the leaf. Columns do not need it: a
 * row always ends with exactly `starsPerUnit` stars, so the total is
 * `size * starsPerUnit`, and with every column capped at that value and exactly
 * `size` columns, "all at most" is the same as "all exactly". Regions are capped
 * the same way but there may be more of them than rows, so the equality check is
 * explicit there.
 */

import type { PuzzleDef, PuzzleState, CellState, Coords } from '../types/puzzle';
import { createEmptyPuzzleState } from '../types/puzzle';
import { yieldToBrowser } from './yieldUtils';

/**
 * Specialized row-by-row solver for 10×10, 2★ Star Battle puzzles.
 * This is used only in tests; it assumes size === 10 and starsPerUnit === 2.
 */
export function solvePuzzle(def: PuzzleDef): PuzzleState | null {
  if (def.size !== 10 || def.starsPerUnit !== 2) {
    return null;
  }

  const size = def.size;
  const starsPerUnit = def.starsPerUnit;
  const regionIds = Array.from(new Set(def.regions.flat()));

  // Column and region star counts accumulated as we go.
  const colCounts = new Array(size).fill(0);
  const regionCounts = new Map<number, number>();

  // Store chosen star columns for each row to materialize the solution later
  const rowStars: [number, number][] = new Array(size);

  function rowHasCapacityAfter(r: number): boolean {
    // For columns, ensure that with remaining rows we can still reach 2 stars.
    for (let c = 0; c < size; c += 1) {
      const remainingRows = size - (r + 1);
      if (colCounts[c] > starsPerUnit) return false;
      if (colCounts[c] + remainingRows < starsPerUnit) return false;
    }
    return true;
  }

  function solveRow(row: number, prevCols: number[]): boolean {
    if (row === size) {
      // All rows assigned; verify exact quotas.
      for (let c = 0; c < size; c += 1) {
        if (colCounts[c] !== starsPerUnit) return false;
      }
      for (const id of regionIds) {
        if ((regionCounts.get(id) ?? 0) !== starsPerUnit) return false;
      }
      return true;
    }

    // Try all column pairs (c1,c2) with |c1-c2| >= 2 for this row.
    for (let c1 = 0; c1 < size; c1 += 1) {
      for (let c2 = c1 + 2; c2 < size; c2 += 1) {
        const cols = [c1, c2];

        // Check adjacency with previous row's stars.
        let ok = true;
        for (const pc of prevCols) {
          for (const cc of cols) {
            if (Math.abs(pc - cc) <= 1) {
              ok = false;
              break;
            }
          }
        }
        if (!ok) continue;

        // Column and region quota checks for this row.
        for (const cc of cols) {
          if (colCounts[cc] >= starsPerUnit) {
            ok = false;
            break;
          }
          const regionId = def.regions[row][cc];
          const currentRegionCount = regionCounts.get(regionId) ?? 0;
          if (currentRegionCount >= starsPerUnit) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;

        // Apply this row's stars.
        for (const cc of cols) {
          colCounts[cc] += 1;
          const regionId = def.regions[row][cc];
          regionCounts.set(regionId, (regionCounts.get(regionId) ?? 0) + 1);
        }
        rowStars[row] = [c1, c2];

        // Feasibility check with remaining rows.
        if (rowHasCapacityAfter(row) && solveRow(row + 1, cols)) {
          return true;
        }

        // Undo.
        for (const cc of cols) {
          colCounts[cc] -= 1;
          const regionId = def.regions[row][cc];
          regionCounts.set(regionId, (regionCounts.get(regionId) ?? 0) - 1);
        }
      }
    }

    return false;
  }

  const success = solveRow(0, []);
  if (!success) return null;

  const state = createEmptyPuzzleState(def);
  for (let r = 0; r < size; r += 1) {
    const [c1, c2] = rowStars[r];
    state.cells[r][c1] = 'star';
    state.cells[r][c2] = 'star';
  }

  return state;
}

/**
 * Options for solution counting
 */
export interface CountSolutionsOptions {
  /** Maximum number of solutions to count before stopping (default: Infinity) */
  maxCount?: number;
  /** Timeout in milliseconds (default: 5000ms) */
  timeoutMs?: number;
  /**
   * Maximum search depth (default: Infinity). Depth is the number of rows
   * already resolved, which is what the old cell-order search counted as
   * "cells decided": both are a bound on how far into the board the search got.
   */
  maxDepth?: number;
  /**
   * Deterministic work budget, in search nodes (default: Infinity). Preferred to
   * `timeoutMs` wherever the *answer* must not depend on the machine: the same
   * board and the same budget visit the same nodes on a loaded box and an idle
   * one, while a millisecond budget does not.
   */
  maxNodes?: number;
}

/**
 * Result of solution counting
 */
export interface CountSolutionsResult {
  /** Number of solutions found (may be capped by maxCount) */
  count: number;
  /** Whether the search was stopped early due to timeout */
  timedOut: boolean;
  /**
   * Whether the search was stopped early by the deterministic node budget
   * ({@link CountSolutionsOptions.maxNodes}). Machine independent, so a caller
   * that must reach the same verdict on a busy box and an idle one bounds nodes
   * and checks this instead of racing the clock.
   */
  nodesExhausted: boolean;
  /** Whether the search was stopped early due to reaching maxCount */
  cappedAtMax: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// Search layout: the parts that depend only on the puzzle definition
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Immutable per-definition tables. A `PuzzleDef` never changes, so these are
 * built once and shared by every count on that board: the dense region index
 * (region ids are arbitrary numbers, the counters are indexed by position) and
 * the flat 8-neighbour lists. Before, each call rebuilt both from scratch.
 */
interface SearchLayout {
  size: number;
  starsPerUnit: number;
  cellCount: number;
  /** Dense region index per cell. */
  regionOf: Int32Array;
  regionTotal: number;
  /** Neighbour list slices: cell c owns `neighList[neighStart[c] .. neighStart[c+1])`. */
  neighStart: Int32Array;
  neighList: Int32Array;
}

const layoutCache = new WeakMap<PuzzleDef, SearchLayout>();

function layoutFor(def: PuzzleDef): SearchLayout {
  const cached = layoutCache.get(def);
  if (cached) return cached;

  const { size, starsPerUnit, regions } = def;
  const cellCount = size * size;
  const regionOf = new Int32Array(cellCount);
  const regionIndexById = new Map<number, number>();
  let regionTotal = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const id = regions[r][c];
      let index = regionIndexById.get(id);
      if (index === undefined) {
        index = regionTotal;
        regionIndexById.set(id, index);
        regionTotal += 1;
      }
      regionOf[r * size + c] = index;
    }
  }

  const neighStart = new Int32Array(cellCount + 1);
  const neighList = new Int32Array(cellCount * 8);
  let cursor = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      neighStart[r * size + c] = cursor;
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          if (dr === 0 && dc === 0) continue;
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
            neighList[cursor] = nr * size + nc;
            cursor += 1;
          }
        }
      }
    }
  }
  neighStart[cellCount] = cursor;

  const layout: SearchLayout = { size, starsPerUnit, cellCount, regionOf, regionTotal, neighStart, neighList };
  layoutCache.set(def, layout);
  return layout;
}

// ─────────────────────────────────────────────────────────────────────────────
// The engine
// ─────────────────────────────────────────────────────────────────────────────

interface CountRunOptions {
  maxCount: number;
  maxDepth: number;
  timeoutMs: number;
  /** Deterministic work budget: visits before the search gives up. */
  maxNodes?: number;
  signal?: AbortSignal | null;
  /**
   * Called once per completion, with the star cells of that completion, before
   * it is counted. {@link enumerateCompletions} uses it to keep the boards
   * themselves rather than just how many there were; a count leaves it unset so
   * the leaf costs nothing extra.
   */
  onCompletion?: (stars: number[]) => void;
}

interface CountRun {
  count: number;
  timedOut: boolean;
  /**
   * The node budget ran out before the search finished.
   *
   * Separate from `timedOut` on purpose: a node count is a property of the board,
   * a millisecond count is a property of the machine, so a caller that needs the
   * same answer on a busy box and an idle one bounds nodes and treats this flag
   * as "not finished" while leaving `timedOut` for the safety valve.
   */
  nodesExhausted: boolean;
  cappedAtMax: boolean;
  aborted: boolean;
}

/** Cell values the engine keeps: undecided, star, cross. */
const UNKNOWN = 0;
const STAR = 1;
const CROSS = 2;

/** The star cells of the board the engine is holding, as row-major cell ids. */
function starCells(cellValue: Uint8Array): number[] {
  const stars: number[] = [];
  for (let cell = 0; cell < cellValue.length; cell += 1) {
    if (cellValue[cell] === STAR) stars.push(cell);
  }
  return stars;
}

/**
 * Count completions of `state`, capped at `maxCount`.
 *
 * Stopping conditions, in the order the node checks them: cancellation (sets
 * `aborted` and `timedOut`), wall clock (sets `timedOut`), depth (silent prune,
 * no flag), and the count cap. A run that hits none of them sets `completed`.
 */
function runCount(state: PuzzleState, options: CountRunOptions): CountRun {
  const { maxCount, maxDepth, timeoutMs, signal, onCompletion } = options;
  const layout = layoutFor(state.def);
  const { size, starsPerUnit, cellCount, regionOf, regionTotal, neighStart, neighList } = layout;

  const cellValue = new Uint8Array(cellCount); // UNKNOWN | STAR | CROSS
  const rowStars = new Int32Array(size);
  const colStars = new Int32Array(size);
  const regionStars = new Int32Array(regionTotal);
  /** Stars in the 8-neighbourhood of each cell. */
  const adjCount = new Int32Array(cellCount);

  const startTime = Date.now();
  const maxNodes = options.maxNodes ?? Number.POSITIVE_INFINITY;
  let nodes = 0;
  let nodesExhausted = false;
  let timedOut = false;
  let aborted = false;
  let count = 0;

  const invalid: CountRun = {
    count: 0,
    timedOut: false,
    nodesExhausted: false,
    cappedAtMax: false,
    aborted: false,
  };

  // Seed the counters from the marks already on the board. A board that already
  // breaks a quota or holds two adjacent stars has no completion.
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const mark = state.cells[r][c];
      if (mark === 'empty') continue;
      const cell = r * size + c;
      if (mark === 'cross') {
        cellValue[cell] = CROSS;
        continue;
      }
      const region = regionOf[cell];
      if (rowStars[r] >= starsPerUnit || colStars[c] >= starsPerUnit || regionStars[region] >= starsPerUnit) {
        return invalid;
      }
      for (let i = neighStart[cell]; i < neighStart[cell + 1]; i += 1) {
        if (cellValue[neighList[i]] === STAR) return invalid;
      }
      cellValue[cell] = STAR;
      rowStars[r] += 1;
      colStars[c] += 1;
      regionStars[region] += 1;
      for (let i = neighStart[cell]; i < neighStart[cell + 1]; i += 1) adjCount[neighList[i]] += 1;
    }
  }

  /** Columns still placeable in the current row, sliced per row by `row * size`. */
  const available = new Int32Array(cellCount);

  function place(cell: number, row: number, col: number): void {
    cellValue[cell] = STAR;
    rowStars[row] += 1;
    colStars[col] += 1;
    regionStars[regionOf[cell]] += 1;
    for (let i = neighStart[cell]; i < neighStart[cell + 1]; i += 1) adjCount[neighList[i]] += 1;
  }

  function unplace(cell: number, row: number, col: number): void {
    cellValue[cell] = UNKNOWN;
    rowStars[row] -= 1;
    colStars[col] -= 1;
    regionStars[regionOf[cell]] -= 1;
    for (let i = neighStart[cell]; i < neighStart[cell + 1]; i += 1) adjCount[neighList[i]] -= 1;
  }

  function resolveRow(row: number): void {
    nodes += 1;
    if (nodes > maxNodes) {
      nodesExhausted = true;
      return;
    }
    if (signal?.aborted) {
      aborted = true;
      timedOut = true;
      return;
    }
    if (Date.now() - startTime > timeoutMs) {
      timedOut = true;
      return;
    }
    if (row > maxDepth) return;
    if (count >= maxCount) return;

    if (row === size) {
      // Every row holds exactly starsPerUnit stars, so columns are exact too;
      // regions are capped but may be more numerous than rows.
      for (let region = 0; region < regionTotal; region += 1) {
        if (regionStars[region] !== starsPerUnit) return;
      }
      if (onCompletion) onCompletion(starCells(cellValue));
      count += 1;
      return;
    }

    // A column takes at most one star per row, so it needs at least as many
    // rows as it still needs stars. `size - row` rows remain, this one included.
    for (let col = 0; col < size; col += 1) {
      if (starsPerUnit - colStars[col] > size - row) return;
    }

    const needed = starsPerUnit - rowStars[row];
    if (needed === 0) {
      resolveRow(row + 1);
      return;
    }

    const sliceStart = row * size;
    let availableCount = 0;
    for (let col = 0; col < size; col += 1) {
      const cell = row * size + col;
      if (
        cellValue[cell] === UNKNOWN &&
        adjCount[cell] === 0 &&
        colStars[col] < starsPerUnit &&
        regionStars[regionOf[cell]] < starsPerUnit
      ) {
        available[sliceStart + availableCount] = col;
        availableCount += 1;
      }
    }
    if (availableCount < needed) return;

    chooseColumns(row, sliceStart, availableCount, needed, 0);
  }

  function chooseColumns(
    row: number,
    sliceStart: number,
    availableCount: number,
    left: number,
    from: number,
  ): void {
    if (left === 0) {
      resolveRow(row + 1);
      return;
    }
    for (let i = from; i <= availableCount - left; i += 1) {
      if (timedOut || nodesExhausted || aborted || count >= maxCount) return;
      const col = available[sliceStart + i];
      const cell = row * size + col;
      // The choice made earlier in this row can have closed this column or this
      // region (adjacency inside the row, a second star filling a region).
      if (adjCount[cell] !== 0 || colStars[col] >= starsPerUnit || regionStars[regionOf[cell]] >= starsPerUnit) {
        continue;
      }
      place(cell, row, col);
      chooseColumns(row, sliceStart, availableCount, left - 1, i + 1);
      unplace(cell, row, col);
      if (timedOut || nodesExhausted || aborted || count >= maxCount) return;
    }
  }

  resolveRow(0);

  return {
    count,
    // Same rule as before: a cap that was reached before the clock ran out.
    cappedAtMax: count >= maxCount && !timedOut && !nodesExhausted,
    timedOut,
    nodesExhausted,
    aborted,
  };
}

/**
 * Count the number of solutions for a given puzzle state.
 * This uses backtracking to explore all possible completions of the puzzle.
 *
 * @param state - The current puzzle state (may be partially filled)
 * @param options - Options for controlling the search
 * @returns Result containing count, timeout status, and capped status
 */
export function countSolutions(
  state: PuzzleState,
  options: CountSolutionsOptions = {}
): CountSolutionsResult {
  const { maxCount = Infinity, timeoutMs = 2000, maxDepth = Infinity, maxNodes } = options;
  const run = runCount(state, { maxCount, timeoutMs, maxDepth, maxNodes, signal: null });
  return {
    count: run.count,
    timedOut: run.timedOut,
    nodesExhausted: run.nodesExhausted,
    cappedAtMax: run.cappedAtMax,
  };
}

/**
 * Options for {@link enumerateCompletions}. Same shape as a count, because it is
 * the same search: the difference is only that the boards are kept.
 */
export interface EnumerateCompletionsOptions {
  /** Stop after this many completions. A run that stops here is not exhaustive. */
  maxCount?: number;
  /** Wall-clock ceiling for the whole enumeration. A valve, not the bound. */
  timeoutMs?: number;
  /**
   * Deterministic work budget, in search nodes. Preferred wherever the *result*
   * must not depend on the machine: a node count is a property of the position.
   */
  maxNodes?: number;
  signal?: AbortSignal | null;
}

/**
 * The result of an enumeration, with the flag that decides whether it may be
 * used as evidence.
 */
export interface EnumerateCompletionsResult {
  /** Every completion the search found, each as its sorted star cell ids. */
  completions: number[][];
  /**
   * True only when the search finished on its own: it did not hit
   * {@link EnumerateCompletionsOptions.maxCount}, the clock, or cancellation.
   *
   * This is the soundness gate for every caller. A truncated enumeration is a
   * *sample* of the completions, so agreement inside it proves nothing; only an
   * exhaustive one can be read as "every completion".
   */
  exhaustive: boolean;
  timedOut: boolean;
  /** The node budget ran out before the search finished. */
  nodesExhausted: boolean;
  cappedAtMax: boolean;
  aborted: boolean;
}

/**
 * Enumerate the completions of `state`, up to a cap.
 *
 * The capped exhaustive primitive: a rule that wants "what does every completion
 * of this board agree on?" asks here rather than approximating it. The cap and
 * the clock are what keep it a bounded tier of the solver instead of a search
 * wearing a costume, and `exhaustive` is what keeps it sound: an enumeration
 * that stopped early has seen only some of the boards, so a caller must emit
 * nothing rather than the agreement it observed.
 *
 * Cost on a 10x10 with two stars per unit is dominated by how *many* completions
 * exist, not by how many cells are decided: the engine enumerates stars per row,
 * so each completion is cheap and the cap is the whole budget. Measured on the
 * soundness corpus and on the widest boards of the example walk (see
 * `tests/allCompletions.test.ts`): 200 completions is single-digit milliseconds.
 */
export function enumerateCompletions(
  state: PuzzleState,
  options: EnumerateCompletionsOptions = {},
): EnumerateCompletionsResult {
  const { maxCount = 200, timeoutMs = 400, maxNodes, signal = null } = options;
  const completions: number[][] = [];
  const run = runCount(state, {
    maxCount,
    timeoutMs,
    maxNodes,
    maxDepth: Infinity,
    signal,
    onCompletion: (stars) => completions.push(stars),
  });
  return {
    completions,
    // `cappedAtMax` is set only when the cap was reached before the clock ran
    // out, so a run that was both capped and slow is still not exhaustive.
    exhaustive: !run.timedOut && !run.aborted && !run.nodesExhausted && !(completions.length >= maxCount),
    timedOut: run.timedOut,
    nodesExhausted: run.nodesExhausted,
    cappedAtMax: run.cappedAtMax,
    aborted: run.aborted,
  };
}

/**
 * Async/cooperative variant of countSolutions().
 *
 * - Supports cancellation via AbortSignal, checked at every search node.
 * - Yields to the browser after a search that took longer than `yieldEveryMs`,
 *   so back-to-back searches cannot starve the UI.
 *
 * It used to yield *inside* the search every 1024 nodes, because one count ran
 * for hundreds of milliseconds. With the row-order engine a count on a 10x10 is
 * single-digit milliseconds (see the module comment), so the yield moved outside:
 * the search is not interrupted, and a caller that runs many counts still gets a
 * frame between them.
 *
 * This is intended for interactive UI flows (schema forcedness verification, etc.).
 */
export interface CountSolutionsAsyncOptions extends CountSolutionsOptions {
  signal?: AbortSignal;
  /** Minimum time between yields (ms). Default: 16 (≈ 1 frame). */
  yieldEveryMs?: number;
}

export interface CountSolutionsAsyncResult extends CountSolutionsResult {
  aborted: boolean;
}
export async function countSolutionsAsync(
  state: PuzzleState,
  options: CountSolutionsAsyncOptions = {}
): Promise<CountSolutionsAsyncResult> {
  const {
    maxCount = Infinity,
    timeoutMs = 2000,
    maxDepth = Infinity,
    maxNodes,
    signal,
    yieldEveryMs = 16,
  } = options;

  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const run = runCount(state, { maxCount, timeoutMs, maxDepth, maxNodes, signal: signal ?? null });

  const finishedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (yieldEveryMs > 0 && finishedAt - startedAt >= yieldEveryMs) {
    await yieldToBrowser();
  }

  return {
    count: run.count,
    timedOut: run.timedOut,
    nodesExhausted: run.nodesExhausted,
    cappedAtMax: run.cappedAtMax,
    aborted: run.aborted,
  };
}
