/**
 * Is the board still completable?
 *
 * `findNextHint` answers within the constraints it can see. A wrong *cross* is one
 * the rules cannot falsify: it leaves plenty of trivial-marks work, so the solver
 * keeps producing confident hints for a position whose completion count is still
 * zero. (A mark that breaks a rule is different: `mainSolver` validates the board
 * after every proposed move and `findNextHint` returns null there, which the
 * `inconsistent` verdict below covers.) This module asks the one question the
 * techniques cannot: how many ways are there to finish these marks?
 *
 * The check is bounded (`maxCount: 1`, short timeout) and cached per board
 * signature, so it can run after a mark change without a visible cost.
 */
import type { PuzzleState } from '../types/puzzle';
import { countSolutionsAsync } from './search';
import { isPuzzleComplete } from './validation';

/** What the app tells the user about the board, once the check has run. */
export type Solvability = 'unknown' | 'inconsistent' | 'stuck' | 'complete';

/** What a bounded solution count alone can say. */
export type SolvabilityVerdict = 'complete' | 'inconsistent' | 'solvable' | 'unknown';

export interface SolvabilityProbe {
  verdict: SolvabilityVerdict;
  /** Completions found before stopping; capped by `maxCount`. */
  solutionsFound: number;
  /** True when the search hit its time budget (or was aborted). */
  timedOut: boolean;
  /** True when the answer came from the cache instead of a search. */
  cached: boolean;
}

export const DEFAULT_SOLVABILITY_MAX_COUNT = 1;
export const DEFAULT_SOLVABILITY_TIMEOUT_MS = 300;

/** The three messages this feature owns. `unknown` says nothing. */
export const SOLVABILITY_MESSAGES: Record<Exclude<Solvability, 'unknown'>, string> = {
  inconsistent: 'These marks cannot all be right: no solution keeps them.',
  stuck: 'No technique in the list applies to this position. A guess is needed, or a technique is missing.',
  complete: 'Puzzle complete.',
};

export function solvabilityMessage(verdict: Solvability): string | null {
  return verdict === 'unknown' ? null : SOLVABILITY_MESSAGES[verdict];
}

/**
 * A string that changes exactly when the board changes: empty board, new
 * regions, or any mark. Used as the cache key for a probe.
 */
export function puzzleSignature(state: PuzzleState): string {
  const { size, starsPerUnit, regions } = state.def;
  const parts: string[] = [`${size}:${starsPerUnit}`];
  for (let r = 0; r < size; r += 1) {
    parts.push(regions[r].join(','));
  }
  for (let r = 0; r < size; r += 1) {
    let row = '';
    for (let c = 0; c < size; c += 1) {
      const cell = state.cells[r][c];
      row += cell === 'star' ? 'S' : cell === 'cross' ? 'X' : '.';
    }
    parts.push(row);
  }
  return parts.join('|');
}

// One entry, not a map: an unchanged board repeats, a changed board misses.
// The store clears this on mutation, so a stale answer cannot survive one.
let cachedSignature: string | null = null;
let cachedProbe: SolvabilityProbe | null = null;

export function clearSolvabilityCache(): void {
  cachedSignature = null;
  cachedProbe = null;
}

export interface ProbeSolvabilityOptions {
  maxCount?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/**
 * Bounded solution count for the current marks.
 *
 * Verdicts are deliberately conservative: a timed-out search that found
 * nothing reports `unknown`, never `inconsistent`, because "no completion
 * within 300ms" is not "no completion".
 */
export async function probeSolvability(
  state: PuzzleState,
  options: ProbeSolvabilityOptions = {},
): Promise<SolvabilityProbe> {
  const signature = puzzleSignature(state);
  if (cachedSignature === signature && cachedProbe) {
    return { ...cachedProbe, cached: true };
  }

  const result = await countSolutionsAsync(state, {
    maxCount: options.maxCount ?? DEFAULT_SOLVABILITY_MAX_COUNT,
    timeoutMs: options.timeoutMs ?? DEFAULT_SOLVABILITY_TIMEOUT_MS,
    signal: options.signal,
  });

  let verdict: SolvabilityVerdict;
  if (result.aborted) {
    verdict = 'unknown';
  } else if (result.count > 0) {
    verdict = isPuzzleComplete(state) ? 'complete' : 'solvable';
  } else if (result.timedOut) {
    verdict = 'unknown';
  } else {
    verdict = 'inconsistent';
  }

  const probe: SolvabilityProbe = {
    verdict,
    solutionsFound: result.count,
    timedOut: result.timedOut || result.aborted,
    cached: false,
  };

  // Never cache "unknown" (aborted or out of time): the next call should get a
  // fresh budget rather than inherit this one's silence.
  if (!result.aborted && verdict !== 'unknown') {
    cachedSignature = signature;
    cachedProbe = probe;
  }

  return probe;
}

/**
 * Fold a probe and "no technique applied" into the store verdict.
 *
 * `stuck` requires the hint search to have run: existing solutions plus no
 * applicable technique. Without that fact the answer stays `unknown`.
 * A timed-out probe with no hint still counts as `stuck`, because "no
 * technique applies" is true regardless of how many completions there are.
 */
export function solvabilityFromProbe(
  probe: SolvabilityProbe,
  noHintFound: boolean,
): Solvability {
  if (probe.verdict === 'complete') return 'complete';
  if (probe.verdict === 'inconsistent') return 'inconsistent';
  return noHintFound ? 'stuck' : 'unknown';
}
