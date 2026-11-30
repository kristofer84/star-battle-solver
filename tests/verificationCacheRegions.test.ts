import { beforeEach, describe, expect, it } from 'vitest';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import {
  clearVerificationCache,
  getCached,
  makePositionKey,
  makeVerificationKey,
  setCached,
  setCachedConsistency,
  getCachedConsistency,
} from '../src/logic/schemas/verification/verificationCache';
import type { VerifiedCandidate } from '../src/logic/schemas/verification/schemaHintVerifier';

/**
 * Regression for review P2-15: the key covered size, starsPerUnit and the cell
 * grid, but not the region layout. Two puzzles can have identical marks and
 * different regions, and then one puzzle's "proved" answer was served to the
 * other. In the app the store clears the cache on every mutation, which is why
 * this never showed up in play; it is still a wrong answer waiting for a caller
 * that swaps puzzles without clearing.
 */

/** Same cells, different layout: one region per column, and its mirror. */
const COLUMN_REGIONS = Array.from({ length: 10 }, () =>
  Array.from({ length: 10 }, (_, col) => col),
);
const MIRRORED_COLUMN_REGIONS = Array.from({ length: 10 }, () =>
  Array.from({ length: 10 }, (_, col) => 9 - col),
);

function stateWith(regions: number[][], marks: Array<[number, number, 'star' | 'cross']>) {
  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
  for (const [row, col, value] of marks) state.cells[row][col] = value;
  return state;
}

const MARKS: Array<[number, number, 'star' | 'cross']> = [
  [0, 0, 'star'],
  [0, 1, 'cross'],
  [4, 5, 'star'],
];

const candidate: VerifiedCandidate = {
  status: 'proved',
  assignment: { row: 2, col: 3, value: 'cross' },
  proof: [],
};

describe('verification cache key', () => {
  beforeEach(() => {
    clearVerificationCache();
  });

  it('separates two region layouts that share the same marks', () => {
    const a = stateWith(COLUMN_REGIONS, MARKS);
    const b = stateWith(MIRRORED_COLUMN_REGIONS, MARKS);

    // The cell grid is identical, so the old key was identical too.
    expect(JSON.stringify(a.cells)).toBe(JSON.stringify(b.cells));
    expect(JSON.stringify(a.def.regions)).not.toBe(JSON.stringify(b.def.regions));

    expect(makePositionKey(a)).not.toBe(makePositionKey(b));
    const assignment = { row: 2, col: 3, value: 'cross' as const };
    expect(makeVerificationKey(a, assignment)).not.toBe(makeVerificationKey(b, assignment));
  });

  it('does not serve a cached proof from one layout to the other', () => {
    const a = stateWith(COLUMN_REGIONS, MARKS);
    const b = stateWith(MIRRORED_COLUMN_REGIONS, MARKS);
    const assignment = { row: 2, col: 3, value: 'cross' as const };

    setCached(makeVerificationKey(a, assignment), candidate);
    expect(getCached(makeVerificationKey(a, assignment))).toBe(candidate);
    expect(getCached(makeVerificationKey(b, assignment))).toBeUndefined();

    setCachedConsistency(makePositionKey(a), true);
    expect(getCachedConsistency(makePositionKey(a))).toBe(true);
    expect(getCachedConsistency(makePositionKey(b))).toBeUndefined();
  });

  it('still hits for the identical puzzle', () => {
    const a = stateWith(COLUMN_REGIONS, MARKS);
    const twin = stateWith(COLUMN_REGIONS, MARKS);
    const assignment = { row: 2, col: 3, value: 'cross' as const };

    setCached(makeVerificationKey(a, assignment), candidate);
    expect(makeVerificationKey(a, assignment)).toBe(makeVerificationKey(twin, assignment));
    expect(getCached(makeVerificationKey(twin, assignment))).toBe(candidate);
  });
});
