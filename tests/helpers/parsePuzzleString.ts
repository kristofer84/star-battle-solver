import { createEmptyPuzzleState } from '../../src/types/puzzle';
import type { PuzzleState } from '../../src/types/puzzle';

/**
 * Parse the user puzzle notation used by the regression and schema tests.
 *
 * Ten rows of ten whitespace-separated cells. A cell is `<regionId>`, or
 * `<regionId>s` for a placed star, or `<regionId>x` for a placed cross:
 *
 * ```
 * 0x 0x 0x 1s 1x 2s
 * 0  0x 3  3x 1  1
 * ```
 *
 * Region ids are read per cell, so a row may name the same region twice. The
 * function throws on a malformed cell instead of guessing, because a typo in a
 * fixture otherwise turns into a wrong "proof" somewhere downstream.
 *
 * This replaces the five near-identical local `parsePuzzle` copies that had
 * drifted apart (review P2-10).
 */
export function parsePuzzleString(
  puzzleStr: string,
  size = 10,
  starsPerUnit = 2,
): PuzzleState {
  const lines = puzzleStr
    .trim()
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length !== size) {
    throw new Error(`parsePuzzleString: expected ${size} rows, got ${lines.length}`);
  }

  const regions: number[][] = [];
  const marks: Array<{ row: number; col: number; value: 'star' | 'cross' }> = [];

  for (let row = 0; row < size; row += 1) {
    const tokens = lines[row].split(/\s+/);
    if (tokens.length !== size) {
      throw new Error(`parsePuzzleString: row ${row} has ${tokens.length} cells, expected ${size}`);
    }
    const regionRow: number[] = [];
    for (let col = 0; col < size; col += 1) {
      const match = tokens[col].match(/^(\d+)([xs]?)$/);
      if (!match) {
        throw new Error(`parsePuzzleString: bad cell at (${row},${col}): ${tokens[col]}`);
      }
      regionRow.push(parseInt(match[1], 10));
      if (match[2] === 's') marks.push({ row, col, value: 'star' });
      else if (match[2] === 'x') marks.push({ row, col, value: 'cross' });
    }
    regions.push(regionRow);
  }

  const state = createEmptyPuzzleState({ size, starsPerUnit, regions });
  for (const mark of marks) state.cells[mark.row][mark.col] = mark.value;
  return state;
}
