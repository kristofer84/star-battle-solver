import { describe, it, expect } from 'vitest';
import { createEmptyPuzzleState } from '../../src/types/puzzle';
import type { PuzzleState } from '../../src/types/puzzle';
import { findEntanglementPatternHint } from '../../src/logic/techniques/entanglementPatterns';
import { getRuleViolations, validateState } from '../../src/logic/validation';
import { expectQuotaRespected } from '../helpers/techniqueAssertions';

/**
 * Guard: entanglement-pattern deductions on the user's board must not cross a
 * cell that is a star in that board's solution, and must not list a cell twice.
 *
 * Board: the 10x10 board the user was solving when they reported a faulty hint.
 * Bug history: two throwaway scripts (debugPatternMatchingUserPuzzle and
 * debugExactUserPuzzle, both removed in the test-cleanup pass) showed pattern
 * [39220f] matching a candidate that was not on the "outer ring" and thereby
 * forcing a cross on a cell the completed puzzle shows as a star. The pattern id
 * in play today is [161030], and it still emits a cross on a solution star: (8,3).
 *
 * KNOWN OPEN DEFECT: both tests below currently fail. They are kept red on
 * purpose - see tests/regressions/README-entanglement.md.
 */

const USER_BOARD = `0x 0x 0x 0x 0s 1x 1 1 1 1x
2 2x 2s 0x 1x 1x 1 1x 1 3x
2 2x 0x 0x 1 3 3 3 3 3x
4x 4x 0s 4x 3 3 3x 3 3x 8
4x 4x 0x 4x 3x 3 3 7 7x 8
5x 4s 4x 4s 6x 6x 7x 7x 8x 8x
5x 6x 4x 6x 6x 6 6 7 7x 8
5s 6x 6x 6 7 7 7x 7x 8x 8
5x 5x 5x 6 6x 7x 9 9 9 9x
5x 5s 6x 6 9 9 9 9x 9 9x`;

// The completed puzzle the user supplied for the same board.
const COMPLETED_BOARD = `0x 0x 0x 0x 0s 1x 1x 1x 1s 1x
2s 2x 2s 0x 1x 1x 1x 1x 1x 3x
2x 2x 0x 0x 1s 3x 3s 3x 3x 3x
4x 4x 0s 4x 3x 3x 3x 3x 3x 8s
4x 4x 0x 4x 3x 3s 3x 7s 7x 8x
5x 4s 4x 4s 6x 6x 7x 7x 8x 8x
5x 6x 4x 6x 6x 6s 6x 7s 7x 8x
5s 6x 6x 6x 7x 7x 7x 7x 8x 8s
5x 5x 5x 6s 6x 7x 9s 9x 9x 9x
5x 5s 6x 6x 9x 9x 9x 9x 9s 9x`;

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

describe('user board: entanglement-pattern deductions', () => {
  it('never forces a value that contradicts the completed solution', () => {
    const state = parseBoard(USER_BOARD);
    const completed = parseBoard(COMPLETED_BOARD);

    // Sanity: both boards are rule-clean, so `completed` is a valid witness.
    expect(validateState(state)).toEqual([]);
    const violations = getRuleViolations(completed);
    expect([
      ...violations.rows,
      ...violations.cols,
      ...violations.regions,
      ...violations.adjacentCells,
    ]).toEqual([]);

    const hint = findEntanglementPatternHint(state);
    expect(hint).not.toBeNull();
    if (!hint) return;
    expectQuotaRespected(state, hint);

    const contradictions = hint.resultCells
      .filter((cell) => hintValue(hint, cell) !== completed.cells[cell.row][cell.col])
      .map((cell) => `pattern [${hint.patternId}] forced ${hintValue(hint, cell)} at (${cell.row},${cell.col}), solution has ${completed.cells[cell.row][cell.col]}`);

    expect(contradictions).toEqual([]);
  });

  it('lists each result cell only once', () => {
    const state = parseBoard(USER_BOARD);
    const hint = findEntanglementPatternHint(state);
    expect(hint).not.toBeNull();
    if (!hint) return;
    expectQuotaRespected(state, hint);

    const keys = hint.resultCells.map((cell) => `${cell.row},${cell.col}`);
    expect(keys).toEqual([...new Set(keys)]);
  });
});
