import { describe, expect, it } from 'vitest';
import { findPartialUndercountingHint } from '../src/logic/techniques/partialUndercounting';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleDef } from '../src/types/puzzle';

/**
 * Partial undercounting stayed a technique when the undercounting rule itself
 * became the `G5_undercount` schema; this is the coverage that lived in the
 * deleted tests/undercounting.test.ts ("Partial Undercounting" section), kept
 * deterministic and small.
 */

/** One region per column, so a band's region contributions are easy to see. */
function columnRegions(size: number): number[][] {
  return Array.from({ length: size }, () =>
    Array.from({ length: size }, (_, col) => col),
  );
}

const DEF: PuzzleDef = { size: 6, starsPerUnit: 1, regions: columnRegions(6) };

describe('partial undercounting', () => {
  it('stars the only candidate of a region that has to fill a saturated band', () => {
    const state = createEmptyPuzzleState(DEF);

    // Row 0 keeps only (0,5) free, and column 5 (= region F) keeps only (0,5)
    // free, so the row is filled by a contribution region F cannot avoid.
    for (const col of [0, 1, 2, 3, 4]) state.cells[0][col] = 'cross';
    for (const row of [1, 2, 3, 4, 5]) state.cells[row][5] = 'cross';

    const hint = findPartialUndercountingHint(state);

    expect(hint).not.toBeNull();
    expect(hint!.technique).toBe('partial-undercounting');
    expect(hint!.kind).toBe('place-star');
    expect(hint!.resultCells).toEqual([{ row: 0, col: 5 }]);
    expect(hint!.highlights?.rows).toEqual([0]);
    expect(hint!.highlights?.regions).toContain(5);
  });

  it('returns null on an empty board', () => {
    const state = createEmptyPuzzleState(DEF);
    expect(findPartialUndercountingHint(state)).toBeNull();
  });
});
