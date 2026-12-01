import { describe, it, expect } from 'vitest';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderReason } from '../src/logic/schemas/explanation/render';
import { validateClaims } from '../src/logic/schemas/explanation/validate';
import type { CellClaim } from '../src/logic/schemas/explanation/claims';
import type { SchemaDeduction } from '../src/logic/schemas/types';

/**
 * The `cageQuota` sentence.
 *
 * It used to read "region B must place exactly 1 star in rows 1–2, and its 2×2
 * block R1C3 to R2C4 lies wholly inside it, so that block holds one of those
 * stars, so R2C7 must be a cross": a block lying inside a region does not mean
 * the region puts a star in it, and two "so" clauses in a row hid the missing
 * step. The sentence now states the band's packing first (its empty cells all
 * lie in its blocks, which therefore hold one star each) and then the region's
 * side of it (blocks wholly inside it account for every star it has left).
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

const board = puzzleStateToBoardState(
  createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: REGIONS }),
);

/** Region B's block R1C5 to R2C6, and the band's other blocks in rows 1–2. */
const BLOCK_B = [4, 5, 14, 15];
const BAND_BLOCKS = [[2, 3, 12, 13], BLOCK_B, [16, 17, 26, 27], [8, 9, 18, 19]];

function claimWith(reason: CellClaim['reason'], cell: number): CellClaim {
  return { cell, value: 'cross', reason };
}

describe('cageQuota sentence', () => {
  it('states the band premise and the region quota for one block', () => {
    const claim = claimWith(
      {
        kind: 'cageQuota',
        unit: { kind: 'region', index: 1 },
        band: { kind: 'rowBand', indices: [0, 1] },
        quota: 1,
        blocks: [BLOCK_B],
        bandBlocks: BAND_BLOCKS,
        candidates: [2, 3, 4, 12, 13, 14, 16, 17, 8, 9, 18],
        cells: [3],
      },
      3,
    );

    expect(renderReason(claim.reason, claim, board)).toBe(
      'region B still needs 1 star in rows 1–2, and rows 1–2 still need 4 stars; every empty cell there lies inside one of 4 disjoint 2×2 blocks, so each block holds exactly one of them. The block R1C5 to R2C6 lies wholly inside region B, so it holds one of those stars, and that is every star region B still needs: R1C4 must be a cross.',
    );
  });

  it('reads as one argument when several blocks fill the quota', () => {
    const claim = claimWith(
      {
        kind: 'cageQuota',
        unit: { kind: 'region', index: 1 },
        band: { kind: 'rowBand', indices: [0, 1] },
        quota: 2,
        blocks: [[2, 3, 12, 13], BLOCK_B],
        bandBlocks: BAND_BLOCKS,
        candidates: [2, 3, 4, 12, 13, 14, 16, 17, 8, 9, 18],
        cells: [6],
      },
      6,
    );

    expect(renderReason(claim.reason, claim, board)).toBe(
      'region B still needs 2 stars in rows 1–2, and rows 1–2 still need 4 stars; every empty cell there lies inside one of 4 disjoint 2×2 blocks, so each block holds exactly one of them. The blocks R1C3 to R2C4 and R1C5 to R2C6 lie wholly inside region B, so they hold 2 of those stars, and that is every star region B still needs: R1C7 must be a cross.',
    );
  });

  it('names the marked cell, not the whole set, when the verifier narrows to one', () => {
    const claim = claimWith(
      {
        kind: 'cageQuota',
        unit: { kind: 'region', index: 1 },
        band: { kind: 'rowBand', indices: [0, 1] },
        quota: 1,
        blocks: [BLOCK_B],
        bandBlocks: [BLOCK_B],
        candidates: [4, 14],
        cells: [3],
      },
      3,
    );

    expect(renderReason(claim.reason, claim, board)).toBe(
      'region B still needs 1 star in rows 1–2, and rows 1–2 still need 1 star; every empty cell there lies inside a single 2×2 block, which therefore holds it. The block R1C5 to R2C6 lies wholly inside region B, so it holds that star, and that is every star region B still needs: R1C4 must be a cross.',
    );
  });
});

describe('cageQuota claim validation', () => {
  function problemsWith(reason: CellClaim['reason'], cells: number[]): string[] {
    const claims = cells.map((cell) => claimWith(reason, cell));
    const deductions: SchemaDeduction[] = cells.map((cell) => ({ type: 'forceEmpty', cell }));
    return validateClaims(claims, deductions, board).map((problem) => problem.problem);
  }

  const wellFormed: CellClaim['reason'] = {
    kind: 'cageQuota',
    unit: { kind: 'region', index: 1 },
    band: { kind: 'rowBand', indices: [0, 1] },
    quota: 1,
    blocks: [BLOCK_B],
    bandBlocks: BAND_BLOCKS,
    candidates: [4, 14],
    cells: [3],
  };

  it('accepts a claim whose numbers add up', () => {
    expect(problemsWith(wellFormed, [3])).toEqual([]);
  });

  it('rejects a mark inside the unit blocks', () => {
    expect(problemsWith({ ...wellFormed, cells: [4] }, [4])).toEqual(
      expect.arrayContaining(['cageQuota marks a cell inside its blocks']),
    );
  });

  it('rejects a candidate outside the band blocks', () => {
    // R2C2 is an empty cell of the band that the sentence would silently drop,
    // which is exactly the star the old rule ignored.
    expect(problemsWith({ ...wellFormed, candidates: [11, 4, 14] }, [3])).toEqual(
      expect.arrayContaining(['cageQuota candidate lies outside the band blocks']),
    );
  });

  it('rejects a unit block the band does not have', () => {
    expect(problemsWith({ ...wellFormed, blocks: [[22, 23, 32, 33]], bandBlocks: [BLOCK_B] }, [3]))
      .toEqual(expect.arrayContaining(['cageQuota block is not one of the band blocks']));
  });

  it('rejects a quota that does not match the block count', () => {
    expect(problemsWith({ ...wellFormed, quota: 2 }, [3])).toEqual(
      expect.arrayContaining(['cageQuota quota does not match its block count']),
    );
  });
});
