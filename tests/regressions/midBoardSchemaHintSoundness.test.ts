import { describe, it, expect } from 'vitest';
import { createEmptyPuzzleState } from '../../src/types/puzzle';
import type { PuzzleState } from '../../src/types/puzzle';
import { findNextHint } from '../../src/logic/techniques';
import { expectQuotaRespected } from '../helpers/techniqueAssertions';

/**
 * Guard: on the user's mid-solve board, the next hint must agree with that
 * board's solution. Six throwaway scripts (removed in the test-cleanup pass)
 * used this exact position and each claimed a band-quota (A1/A2) deduction that
 * contradicts the solution:
 *
 *   - debugA1Calculation.test.ts  A1 would force every row-0 / region-3 candidate
 *     to be a star, including (0,8), which is a cross.
 *   - debugA2Column5.test.ts      A2 would force every column-5 / region-7
 *     candidate to be a star, including (4,5), which is a cross.
 *   - debugA2Calculation.test.ts  A2 would force every column-8 / region-9
 *     candidate to be a cross, including (5,8), which is a star.
 *   - debugA2AllBands.test.ts     the same two A2 claims from the column side.
 *   - debugFaultyStar.test.ts / debugWrongHint.test.ts
 *     schema-based was reported to place a star outside the solution.
 */

const SOLUTION_STARS = new Set([
  '0,3', '0,6', '1,1', '1,8', '2,3', '2,5', '3,0', '3,9', '4,4',
  '4,6', '5,2', '5,8', '6,0', '6,5', '7,2', '7,7', '8,4', '8,9',
  '9,1', '9,7',
]);

// Board as the user left it: region label per cell, `s` = star, `x` = cross.
const MID_SOLVE_BOARD = `0 0 0 1 1 1x 2s 2x 3 3x
0 0 0 1 1 1x 2x 2x 3 3x
4 4 0 0 1 2 2 2x 2x 3
4 0 0 0 1x 2x 2x 3x 2x 3
4 0 5 0 1 7 7 3x 3 3x
4 0 5 1 1x 7x 3x 3x 9 3x
4 5 5 5 1x 7s 3x 8 9x 3x
4 4 5 5 5x 5x 5x 8 9x 9
4 4x 6 6 6 5x 5x 8 9x 9
6 6 6 5x 5 5x 5x 8 9x 9`;

function parseBoard(board: string): PuzzleState {
  const lines = board.trim().split('\n').map((line) => line.trim());
  const regions: number[][] = [];
  const marks: Array<{ row: number; col: number; state: 'star' | 'cross' }> = [];

  for (let r = 0; r < 10; r += 1) {
    const cells = lines[r].split(/\s+/);
    const regionRow: number[] = [];
    for (let c = 0; c < 10; c += 1) {
      const match = cells[c].match(/^(\d+)([xs]?)$/);
      if (!match) throw new Error(`bad cell at (${r},${c}): ${cells[c]}`);
      regionRow.push(parseInt(match[1], 10));
      if (match[2] === 's') marks.push({ row: r, col: c, state: 'star' });
      if (match[2] === 'x') marks.push({ row: r, col: c, state: 'cross' });
    }
    regions.push(regionRow);
  }

  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
  for (const mark of marks) state.cells[mark.row][mark.col] = mark.state;
  return state;
}

function hintValue(
  hint: { kind: string; schemaCellTypes?: Map<string, 'star' | 'cross'> },
  cell: { row: number; col: number },
): 'star' | 'cross' {
  const explicit = hint.schemaCellTypes?.get(`${cell.row},${cell.col}`);
  if (explicit) return explicit;
  return hint.kind === 'place-star' ? 'star' : 'cross';
}

describe('mid-solve board: next hint stays consistent with the solution', () => {
  it('does not contradict the known star set', async () => {
    const state = parseBoard(MID_SOLVE_BOARD);
    const hint = await findNextHint(state);

    expect(hint).not.toBeNull();
    if (!hint) return;
    expectQuotaRespected(state, hint);
    expect(hint.resultCells.length).toBeGreaterThan(0);

    const placed = hint.resultCells.map((cell) => ({
      key: `${cell.row},${cell.col}`,
      value: hintValue(hint, cell),
    }));

    // A1 claim: (0,8) must never be promoted to a star.
    expect(placed.filter((p) => p.key === '0,8' && p.value === 'star')).toEqual([]);
    // A2 column-5 claim: (4,5) is a cross, not a star.
    expect(placed.filter((p) => p.key === '4,5' && p.value === 'star')).toEqual([]);
    // A2 column-8 claim: (5,8) is a star, so it must not be crossed.
    expect(placed.filter((p) => p.key === '5,8' && p.value === 'cross')).toEqual([]);

    const contradictions = placed
      .filter((p) => (p.value === 'star') !== SOLUTION_STARS.has(p.key))
      .map((p) => `${hint.technique} placed ${p.value} at (${p.key})`);
    expect(contradictions).toEqual([]);
  });
});
