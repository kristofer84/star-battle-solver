import { describe, it, expect } from 'vitest';
import { createEmptyPuzzleState } from '../../src/types/puzzle';
import type { PuzzleState } from '../../src/types/puzzle';
import { findNextHint } from '../../src/logic/techniques';
import { validateState } from '../../src/logic/validation';
import { expectQuotaRespected } from '../helpers/techniqueAssertions';

/**
 * Guard: every hint the solver produces on the published 10x10 example board
 * must agree with that board's known solution.
 *
 * Board: example.md / debugA1* puzzle, 2 stars per row/column/region.
 * Bug history (all removed in the test-cleanup pass): tests/debugWrongHint.test.ts,
 * tests/debugFaultyStar.test.ts and tests/debugSqueezeIteration8.test.ts each
 * found a step where a counting or schema technique starred a cell (e.g. (0,8),
 * (2,6), (4,1)) that is a cross in the solution, or crossed a cell that is a
 * star. This walks the same hint sequence and fails as soon as any placement
 * disagrees with the solution.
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

// The board's solution (validateState reports no issues for it).
const SOLUTION_STARS = [
  [0, 3], [0, 6],
  [1, 1], [1, 8],
  [2, 3], [2, 5],
  [3, 0], [3, 9],
  [4, 4], [4, 6],
  [5, 2], [5, 8],
  [6, 0], [6, 5],
  [7, 2], [7, 7],
  [8, 4], [8, 9],
  [9, 1], [9, 7],
] as const;

const STAR_SET = new Set(SOLUTION_STARS.map(([r, c]) => `${r},${c}`));

/** Cell-by-cell value a hint assigns, honouring mixed schema hints. */
function hintValue(
  hint: { kind: string; schemaCellTypes?: Map<string, 'star' | 'cross'> },
  cell: { row: number; col: number },
): 'star' | 'cross' {
  const explicit = hint.schemaCellTypes?.get(`${cell.row},${cell.col}`);
  if (explicit) return explicit;
  return hint.kind === 'place-star' ? 'star' : 'cross';
}

describe('example board: hint sequence stays consistent with the solution', () => {
  it('never places a star on a solution cross, or a cross on a solution star', async () => {
    const state: PuzzleState = createEmptyPuzzleState({
      size: 10,
      starsPerUnit: 2,
      regions: EXAMPLE_REGIONS,
    });

    const contradictions: string[] = [];
    let applied = 0;

    for (let iteration = 0; iteration < 12; iteration += 1) {
      const hint = await findNextHint(state);
      if (!hint) break;
      applied += 1;
      expectQuotaRespected(state, hint);

      for (const cell of hint.resultCells) {
        const value = hintValue(hint, cell);
        const isSolutionStar = STAR_SET.has(`${cell.row},${cell.col}`);
        if ((value === 'star') !== isSolutionStar) {
          contradictions.push(
            `iteration ${iteration}: ${hint.technique} placed ${value} at (${cell.row},${cell.col})`,
          );
        }
      }

      for (const cell of hint.resultCells) {
        state.cells[cell.row][cell.col] = hintValue(hint, cell);
      }

      const issues = validateState(state);
      expect(issues, `state invalid after ${hint.technique} at iteration ${iteration}`).toEqual([]);
    }

    // The solver must keep producing hints on an empty board.
    expect(applied).toBe(12);
    expect(contradictions).toEqual([]);
  });
});
