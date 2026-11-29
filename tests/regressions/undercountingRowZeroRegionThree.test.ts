import { describe, it, expect } from 'vitest';
import { createEmptyPuzzleState } from '../../src/types/puzzle';
import { G5Schema } from '../../src/logic/schemas/schemas/G5_undercount';
import { puzzleStateToBoardState } from '../../src/logic/schemas/model/state';

/**
 * Guard: the undercount rule must not fill row 0 ∩ region 3 with stars just
 * because both the row and the region still need two stars.
 *
 * Board: the example puzzle (2 stars per row/column/region) after the crosses
 * of solve steps 1-7. Row 0 still needs 2 stars and region 3 still needs 2
 * stars, and their intersection has exactly 2 empty cells, so a naive
 * "intersection size == stars needed" rule stars both of them. The solution
 * takes row 0's stars from regions 1 and 2, so (0,8) and (0,9) are crosses.
 * Bug history: a throwaway script (debugStep8.test.ts, removed in the
 * test-cleanup pass) traced undercounting making exactly that deduction at
 * step 8. When the technique became the `G5_undercount` schema the guard stayed:
 * the schema is read here instead of `findUndercountingHint`.
 */

const REGIONS = [
  [0, 0, 0, 1, 1, 1, 2, 2, 3, 3],
  [0, 0, 0, 1, 1, 1, 2, 2, 3, 3],
  [4, 4, 0, 0, 1, 2, 2, 2, 2, 3],
  [4, 0, 0, 0, 1, 2, 2, 3, 2, 3],
  [4, 0, 5, 0, 1, 7, 7, 3, 3, 3],
  [4, 0, 5, 1, 1, 7, 3, 3, 9, 3],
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

// Crosses placed by solve steps 1-7 on the example board.
const CROSSES_PLACED_SO_FAR: Array<[number, number]> = [
  [0, 7], [1, 7], [2, 7], [3, 7], [4, 7], [5, 7],
  [6, 6], [7, 6], [8, 6], [9, 6],
  [6, 8], [7, 8], [8, 8], [9, 8],
  [5, 4],
  [5, 5],
  [3, 5],
  [3, 6],
  [5, 6],
  [1, 5],
];

function boardAfterStepSeven() {
  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: REGIONS });
  for (const [r, c] of CROSSES_PLACED_SO_FAR) state.cells[r][c] = 'cross';
  return state;
}

describe('G5_undercount at step 8 of the example board', () => {
  it('does not star the row 0 / region 3 intersection', async () => {
    const state = boardAfterStepSeven();
    const applications = await G5Schema.apply({ state: puzzleStateToBoardState(state) });

    const stars = applications.flatMap((app) =>
      app.deductions
        .filter((deduction): deduction is { cell: number; type: 'forceStar' } =>
          !('kind' in deduction) && deduction.type === 'forceStar',
        )
        .map((deduction) => ({
          row: Math.floor(deduction.cell / state.def.size),
          col: deduction.cell % state.def.size,
        })),
    );

    // (0,8) and (0,9) are the two empty cells of row 0 ∩ region 3, and both
    // are crosses in the solution.
    expect(stars.map((cell) => `${cell.row},${cell.col}`)).not.toContain('0,8');
    expect(stars.map((cell) => `${cell.row},${cell.col}`)).not.toContain('0,9');

    // Every star the schema still claims has to be a star in the solution.
    const contradictions = stars
      .filter((cell) => !SOLUTION_STARS.has(`${cell.row},${cell.col}`))
      .map((cell) => `star at (${cell.row},${cell.col})`);
    expect(contradictions).toEqual([]);
  });
});
