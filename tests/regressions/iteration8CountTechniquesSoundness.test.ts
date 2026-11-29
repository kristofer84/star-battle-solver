import { describe, it, expect } from 'vitest';
import { createEmptyPuzzleState } from '../../src/types/puzzle';
import type { PuzzleState } from '../../src/types/puzzle';
import { findNextHint } from '../../src/logic/techniques';
import { findFinnedCountsHint } from '../../src/logic/techniques/finnedCounts';
import { findSqueezeHint } from '../../src/logic/techniques/squeeze';
import { expectQuotaRespected } from '../helpers/techniqueAssertions';

/**
 * Guard: after the first eight hints on the published example board, the
 * counting techniques must not force stars on cells that are crosses in the
 * board's solution.
 *
 * Bug history (all on this exact board, iteration 8, reported by throwaway
 * scripts removed in the test-cleanup pass):
 *   - analyzeFinnedCountsBug.test.ts  finned-counts analysed row 0 / region 1 and
 *     would have forced every candidate, including (0,5) which is a cross.
 *   - debugIteration8NewIssue.test.ts  finned-counts put a star at (2,6) instead
 *     of (2,5).
 *   - debugSqueezeIteration8.test.ts   squeeze put stars at (4,1) and (4,3)
 *     instead of (4,4) and (4,6).
 */

const EXAMPLE_REGIONS = [
  [10, 10, 10, 1, 1, 1, 2, 2, 3, 3],
  [10, 10, 10, 1, 1, 1, 2, 2, 3, 3],
  [4, 4, 10, 10, 1, 2, 2, 2, 2, 3],
  [4, 10, 10, 10, 1, 2, 2, 3, 2, 3],
  [4, 10, 5, 10, 1, 7, 7, 3, 3, 3],
  [4, 10, 5, 1, 1, 7, 3, 3, 9, 3],
  [4, 5, 5, 5, 1, 7, 3, 8, 9, 3],
  [4, 4, 5, 5, 5, 5, 5, 8, 9, 9],
  [4, 4, 6, 6, 6, 5, 5, 8, 9, 9],
  [6, 6, 6, 5, 5, 5, 5, 8, 9, 9],
];

const SOLUTION_STARS = new Set([
  '0,3', '0,6', '1,1', '1,8', '2,3', '2,5', '3,0', '3,9', '4,4',
  '4,6', '5,2', '5,8', '6,0', '6,5', '7,2', '7,7', '8,4', '8,9',
  '9,1', '9,7',
]);

function hintValue(
  hint: { kind: string; schemaCellTypes?: Map<string, 'star' | 'cross'> },
  cell: { row: number; col: number },
): 'star' | 'cross' {
  const explicit = hint.schemaCellTypes?.get(`${cell.row},${cell.col}`);
  if (explicit) return explicit;
  return hint.kind === 'place-star' ? 'star' : 'cross';
}

type AnyHint = { kind: string; technique: string; resultCells: Array<{ row: number; col: number }>; schemaCellTypes?: Map<string, 'star' | 'cross'> };

function contradictions(hint: AnyHint | null): string[] {
  if (!hint) return [];
  const bad: string[] = [];
  for (const cell of hint.resultCells) {
    const value = hintValue(hint, cell);
    const isSolutionStar = SOLUTION_STARS.has(`${cell.row},${cell.col}`);
    if ((value === 'star') !== isSolutionStar) {
      bad.push(`${hint.technique} placed ${value} at (${cell.row},${cell.col})`);
    }
  }
  return bad;
}

async function buildStateAfterEightHints(): Promise<PuzzleState> {
  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: EXAMPLE_REGIONS });
  for (let iteration = 0; iteration < 8; iteration += 1) {
    const hint = await findNextHint(state);
    expect(hint, 'solver stopped before eight hints').not.toBeNull();
    if (!hint) return state;
    expectQuotaRespected(state, hint);
    for (const cell of hint.resultCells) {
      state.cells[cell.row][cell.col] = hintValue(hint, cell);
    }
  }
  return state;
}

// Both technique calls read the same iteration-8 state; build it once.
let cachedState: Promise<PuzzleState> | null = null;
function stateAfterEightHints(): Promise<PuzzleState> {
  cachedState ??= buildStateAfterEightHints();
  return cachedState;
}

describe('iteration 8 of the example board: counting techniques stay sound', () => {
  it('finned-counts does not force a star on a solution cross', async () => {
    const state = await stateAfterEightHints();
    const hint = findFinnedCountsHint(state);
    if (hint) expectQuotaRespected(state, hint);

    const cells = hint ? hint.resultCells.map((c) => `${c.row},${c.col}`) : [];
    // (0,5): row 0 / region 1 finned pattern that motivated the original debug file.
    expect(cells).not.toContain('0,5');
    // (2,6): the star debugIteration8NewIssue reported instead of (2,5).
    expect(cells).not.toContain('2,6');
    expect(contradictions(hint)).toEqual([]);
  });

  it('squeeze does not force a star on a solution cross in row 4', async () => {
    const state = await stateAfterEightHints();
    const hint = findSqueezeHint(state);
    if (hint) expectQuotaRespected(state, hint);

    const cells = hint ? hint.resultCells.map((c) => `${c.row},${c.col}`) : [];
    // (4,1) and (4,3) are region-10 cells that squeeze used to promote; the
    // row-4 stars are (4,4) and (4,6).
    expect(cells).not.toContain('4,1');
    expect(cells).not.toContain('4,3');
    expect(contradictions(hint)).toEqual([]);
  });
});
