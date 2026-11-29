import { describe, it, expect } from 'vitest';
import { createEmptyPuzzleState } from '../../src/types/puzzle';
import { G8Schema } from '../../src/logic/schemas/schemas/G8_pressuredExclusion';
import { puzzleStateToBoardState } from '../../src/logic/schemas/model/state';
import { regionCells } from '../../src/logic/helpers';
import { expectQuotaRespected } from '../helpers/techniqueAssertions';

/**
 * Guard: the pressured-exclusion rule must keep rejecting (5,5), and must reject
 * it as a cross rather than promoting it to a star.
 *
 * Board: the example puzzle (2 stars per row/column/region) after the crosses
 * simple-shapes places in the first two steps, including (5,4).
 * Reason the rejection is sound, independent of the rule: region 7 is
 * {(4,5), (4,6), (5,5), (6,5)}; a star at (5,5) crosses all three of its
 * neighbours, leaving zero cells for the region's second star.
 * Bug history: a throwaway script (debugPressuredExclusion.test.ts, removed in
 * the test-cleanup pass) was written because a pressured-exclusion hint was
 * suspected of being a false positive on this board; the deduction turned out
 * to be correct and is pinned here.
 *
 * The rule is `G8_pressuredExclusion` since ports 7-9 of
 * `specs/schema-engine.md`; the technique file this test used to call is gone,
 * and the quota assertion stays with the cell assertion.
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

const STEP_1_CROSSES: Array<[number, number]> = [
  [0, 7], [1, 7], [2, 7], [3, 7], [4, 7], [5, 7],
  [6, 6], [7, 6], [8, 6], [9, 6],
  [6, 8], [7, 8], [8, 8], [9, 8],
];

function boardAfterTwoSteps() {
  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: REGIONS });
  for (const [r, c] of STEP_1_CROSSES) state.cells[r][c] = 'cross';
  state.cells[5][4] = 'cross';
  return state;
}

describe('pressured exclusion on the example board', () => {
  it('region 7 cannot afford a star at (5,5)', () => {
    const state = boardAfterTwoSteps();
    const region7 = regionCells(state, 7);
    const neighboursOfCentre = region7.filter(
      (cell) => Math.abs(cell.row - 5) <= 1 && Math.abs(cell.col - 5) <= 1,
    );
    const remainingForSecondStar = region7.filter(
      (cell) => !neighboursOfCentre.includes(cell),
    );

    expect(region7).toHaveLength(4);
    // A star at (5,5) crosses itself and every other region-7 cell, so the
    // region could never reach its two stars.
    expect(remainingForSecondStar).toHaveLength(0);
  });

  it('marks (5,5) as a cross and never as a star', async () => {
    const state = boardAfterTwoSteps();
    const apps = await G8Schema.apply({
      state: puzzleStateToBoardState(state),
      puzzleState: state,
    });

    const app = apps.find((entry) => entry.params.row === 5 && entry.params.col === 5);
    expect(app).toBeDefined();
    expect(app!.deductions).toContainEqual({ cell: 55, type: 'forceEmpty' });
    expect(
      app!.deductions.some((deduction) => !('kind' in deduction) && deduction.type === 'forceStar'),
    ).toBe(false);

    expectQuotaRespected(state, {
      kind: 'place-cross',
      resultCells: [{ row: 5, col: 5 }],
      technique: 'G8_pressuredExclusion',
    });
  });
});
