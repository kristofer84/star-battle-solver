import { describe, expect, it } from 'vitest';
import { G15Schema } from '../src/logic/schemas/schemas/G15_lockedOutsideFootprint';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { getSchema, initSchemas } from '../src/logic/schemas/index';
import { recheckClaims } from '../src/logic/schemas/explanation/recheck';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import type { CellState, PuzzleDef } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';

const ctxOf = (state: ReturnType<typeof createEmptyPuzzleState>) => ({
  state: puzzleStateToBoardState(state),
  puzzleState: state,
});

function emptyGrid(size: number): CellState[][] {
  return Array.from({ length: size }, () =>
    Array.from({ length: size }, () => 'empty' as CellState),
  );
}

function cellMarks(app: SchemaApplication): Array<{ cell: number; type: string }> {
  return app.deductions
    .filter((deduction): deduction is { cell: number; type: 'forceStar' | 'forceEmpty' } => !('kind' in deduction))
    .map((deduction) => ({ cell: deduction.cell, type: deduction.type }));
}

function sortedCells(app: SchemaApplication, type: 'forceStar' | 'forceEmpty', size: number): string[] {
  return cellMarks(app)
    .filter((mark) => mark.type === type)
    .map((mark) => `${Math.floor(mark.cell / size)},${mark.cell % size}`)
    .sort();
}

/**
 * The board from the deleted `tests/lockedOutsideFootprint.test.ts`: rows 0-2
 * are saturated by regions 0 and 1 (fully inside) plus regions 2 and 3 (one
 * star each must fall inside), which leaves each of those two regions exactly
 * one star to place in its outside pair (D4/E4 and D7/E7). The pairs are
 * adjacent, so their shared neighbours are crosses.
 */
function outsidePairsDef(): PuzzleDef {
  const size = 10;
  const regions: number[][] = Array.from({ length: size }, () => Array(size).fill(9));
  for (let r = 0; r <= 1; r += 1) for (let c = 0; c <= 3; c += 1) regions[r][c] = 0;
  for (let r = 0; r <= 2; r += 1) for (let c = 4; c <= 9; c += 1) regions[r][c] = 1;
  for (let r = 1; r <= 4; r += 1) regions[r][3] = 2;
  for (let r = 1; r <= 2; r += 1) for (let c = 0; c <= 2; c += 1) regions[r][c] = 2;
  for (let r = 1; r <= 4; r += 1) regions[r][6] = 3;
  for (let r = 1; r <= 2; r += 1) for (let c = 4; c <= 5; c += 1) regions[r][c] = 3;
  return { size, starsPerUnit: 2, regions };
}

/**
 * 6×6, one star per unit. Row 3 is saturated by regions A/B/C (one star each,
 * all inside it), so region D must take its star in D1 — its only cell outside
 * the band, which is its whole outside candidate set.
 */
const singleCellRegionDef: PuzzleDef = {
  size: 6,
  starsPerUnit: 1,
  regions: [
    [0, 0, 1, 1, 1, 1],
    [0, 0, 1, 1, 1, 1],
    [2, 2, 2, 2, 2, 2],
    [3, 4, 4, 4, 4, 4],
    [4, 4, 4, 4, 4, 4],
    [5, 5, 5, 5, 5, 5],
  ],
};

describe('G15_lockedOutsideFootprint', () => {
  it('is registered at tier 3 with the schema id the guide names', () => {
    initSchemas();
    const schema = getSchema('G15_lockedOutsideFootprint');
    expect(schema).toBeDefined();
    expect(schema?.tier).toBe(3);
  });

  it('crosses the shared neighbours of an adjacent outside pair', async () => {
    const def = outsidePairsDef();
    const state = createEmptyPuzzleState(def);
    state.cells = emptyGrid(def.size);
    const apps = await G15Schema.apply(ctxOf(state));

    const rowBand = apps.find(
      (app) => app.params.bandKind === 'row' && app.params.bandIndices.join(',') === '0,1,2',
    );
    expect(rowBand).toBeDefined();
    if (!rowBand) return;

    // D3/D5 and E3/E5 touch D4 or E4; D6/D8 and E6/E8 touch D7 or E7.
    expect(sortedCells(rowBand, 'forceEmpty', def.size)).toEqual([
      '3,2', '3,4', '3,5', '3,7',
      '4,2', '4,4', '4,5', '4,7',
    ]);
    expect(sortedCells(rowBand, 'forceStar', def.size)).toEqual([]);

    // The locked sets are reported as wide facts, not only as cell marks.
    const wide = rowBand.deductions.filter((deduction) => 'kind' in deduction);
    expect(wide).toHaveLength(2);
    for (const deduction of wide) {
      if (!('kind' in deduction) || deduction.kind !== 'exclusive-set') continue;
      expect(deduction.starsRequired).toBe(1);
      expect(deduction.cells).toHaveLength(2);
    }
  });

  it('stars a region whose outside candidates are exactly its outside quota', async () => {
    const state = createEmptyPuzzleState(singleCellRegionDef);
    const apps = await G15Schema.apply(ctxOf(state));

    const starApp = apps.find((app) => sortedCells(app, 'forceStar', 6).length > 0);
    expect(starApp).toBeDefined();
    if (!starApp) return;
    // D1 is cell 3*6 + 0.
    expect(sortedCells(starApp, 'forceStar', 6)).toEqual(['3,0']);
  });

  it('stays silent when no band is saturated', async () => {
    const def: PuzzleDef = {
      size: 4,
      starsPerUnit: 1,
      regions: [
        [1, 1, 2, 2],
        [1, 1, 2, 2],
        [1, 1, 2, 2],
        [1, 1, 2, 2],
      ],
    };
    const state = createEmptyPuzzleState(def);
    const apps = await G15Schema.apply(ctxOf(state));
    expect(apps).toEqual([]);
  });

  it('explains the band, the outside quota and the footprint', async () => {
    const def = outsidePairsDef();
    const state = createEmptyPuzzleState(def);
    state.cells = emptyGrid(def.size);
    const board = puzzleStateToBoardState(state);
    const apps = await G15Schema.apply({ state: board, puzzleState: state });
    const rowBand = apps.find(
      (app) => app.params.bandKind === 'row' && app.params.bandIndices.join(',') === '0,1,2',
    );
    expect(rowBand).toBeDefined();
    if (!rowBand) return;

    // The band's own budget is not stated: every contribution is a lower bound
    // that the schema proves exact by summing, and `buildBandBudget` certifies
    // only its three closed cases, so it refuses this position (probed:
    // {kind:'inexact', region:2}). What is stated is the single-region
    // consequence each cross rests on.
    expect(rowBand.claims?.map((claim) => claim.reason.kind)).toEqual(
      new Array(8).fill('wouldStarve'),
    );
    const text = buildSchemaNarrative(rowBand, state).baseExplanation;
    expect(text).toMatch(
      /would leave region [A-J] with \d+ cells? outside rows 1–3 for the \d+ stars? it still needs there/,
    );
    expect(text).toContain('so R4C3 must be a cross');
    expect(text).toContain('so R4C8 must be a cross');
  });

  it('states the outside quota, and recheck recomputes it from the board', async () => {
    const def = outsidePairsDef();
    const state = createEmptyPuzzleState(def);
    const board = puzzleStateToBoardState(state);
    const apps = await G15Schema.apply({ state: board, puzzleState: state });
    const rowBand = apps.find(
      (app) => app.params.bandKind === 'row' && app.params.bandIndices.join(',') === '0,1,2',
    );
    expect(rowBand).toBeDefined();
    if (!rowBand) return;

    // The region still needs two stars in total; the sentence counts the one it
    // must place outside the saturated band, so the reason has to carry the
    // area as well as the number.
    const claim = rowBand.claims![0];
    expect(claim.reason.kind).toBe('wouldStarve');
    if (claim.reason.kind !== 'wouldStarve') return;
    expect(claim.reason.area).toEqual({ kind: 'outsideBand', band: { kind: 'rowBand', indices: [0, 1, 2] } });
    expect(buildSchemaNarrative(rowBand, state).baseExplanation).toContain(
      'for the 1 star it still needs there',
    );
    expect(recheckClaims(board, rowBand.claims!)).toEqual([]);

    // The old sentence counted the region's whole remaining stars but said they
    // were the ones it needs "there". With the area present that number no
    // longer passes the independent recomputation.
    const stale = rowBand.claims!.map((entry) =>
      entry.reason.kind === 'wouldStarve'
        ? { ...entry, reason: { ...entry.reason, needed: 2 } }
        : entry,
    );
    const problems = recheckClaims(board, stale);
    expect(problems.some((problem) => problem.field === 'wouldStarve.needed')).toBe(true);
  });
});
