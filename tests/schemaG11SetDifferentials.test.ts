import { describe, expect, it } from 'vitest';
import { G11Schema } from '../src/logic/schemas/schemas/G11_setDifferentials';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleDef, PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';
import { getAllSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';

const ctxOf = (state: PuzzleState) => ({ state: puzzleStateToBoardState(state), puzzleState: state });

/** Columns 0-4 are region 0, columns 5-9 region 1: one row meets both. */
function halfRowRegions(size: number): number[][] {
  return Array.from({ length: size }, () =>
    Array.from({ length: size }, (_, col) => (col < size / 2 ? 0 : 1)),
  );
}

/** One region per column, so a row meets each region in a single cell. */
function columnRegions(size: number): number[][] {
  return Array.from({ length: size }, () =>
    Array.from({ length: size }, (_, col) => col),
  );
}

const HALF_ROW_DEF: PuzzleDef = { size: 10, starsPerUnit: 2, regions: halfRowRegions(10) };
const COLUMN_DEF: PuzzleDef = { size: 6, starsPerUnit: 2, regions: columnRegions(6) };

function appFor(
  apps: SchemaApplication[],
  unitKind: string,
  areaId: number,
  regionA: number,
  regionB: number,
): SchemaApplication | undefined {
  return apps.find(
    (app) =>
      app.params.unitKind === unitKind
      && app.params.areaId === areaId
      && app.params.regionA === regionA
      && app.params.regionB === regionB,
  );
}

function deductionCells(app: SchemaApplication): Array<{ cell: number; type: string }> {
  return app.deductions
    .filter((deduction): deduction is { cell: number; type: 'forceStar' | 'forceEmpty' } => !('kind' in deduction))
    .map((deduction) => ({ cell: deduction.cell, type: deduction.type }));
}

describe('G11_setDifferentials', () => {
  it('crosses the difference when the smaller shape already accounts for the unit quota', async () => {
    const state = createEmptyPuzzleState(HALF_ROW_DEF);

    // Row 0 needs one more star and region A (columns 1-5) has no cell left
    // outside row 0, so that star is A's. The row can hold nothing beyond its
    // one remaining star, so region B's cells in row 0 stay empty.
    state.cells[0][2] = 'star';
    for (let row = 1; row < 10; row += 1) {
      for (let col = 0; col < 5; col += 1) state.cells[row][col] = 'cross';
    }

    const app = appFor(await G11Schema.apply(ctxOf(state)), 'row', 0, 0, 1);
    expect(app).toBeDefined();
    expect(app!.params.case).toBe('crosses');
    expect(app!.params.shapeA).toEqual([0, 1, 2, 3, 4]);
    expect(app!.params.shapeB).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(app!.params.difference).toEqual([5, 6, 7, 8, 9]);
    expect(app!.params.lowA).toBe(1);
    expect(app!.params.capB).toBe(1);
    expect(app!.params.upperInDifference).toBe(0);
    expect(app!.params.forced).toEqual([5, 6, 7, 8, 9]);

    expect(app!.deductions[0]).toEqual({
      kind: 'area',
      areaType: 'row',
      areaId: 0,
      candidates: [5, 6, 7, 8, 9],
      maxStars: 0,
    });
    expect(deductionCells(app!)).toEqual([
      { cell: 5, type: 'forceEmpty' },
      { cell: 6, type: 'forceEmpty' },
      { cell: 7, type: 'forceEmpty' },
      { cell: 8, type: 'forceEmpty' },
      { cell: 9, type: 'forceEmpty' },
    ]);

    // The difference holds none of the unit's stars: row 1 needs one, at most
    // one fits in the cells it shares with A and B, and A's lower bound takes
    // that one, so B's cells in the row are crosses.
    expect(app!.claims).toHaveLength(5);
    for (const claim of app!.claims!) {
      expect(claim.value).toBe('cross');
      expect(claim.reason).toMatchObject({
        kind: 'differential',
        unit: { kind: 'row', index: 0 },
        regionA: 0,
        regionB: 1,
        unitNeed: 1,
        lowA: 1,
        capB: 1,
        cells: [5, 6, 7, 8, 9],
      });
    }
    expect(renderClaims(app!.claims!, ctxOf(state).state)).toEqual(
      'row 1 needs 1 star more, and the cells row 1 shares with regions A and B can hold at most 1 of them. region A needs at least 1 of those, so region B can hold none there: R1C6, R1C7, R1C8, R1C9 and R1C10 must all be crosses.',
    );

    const narrative = buildSchemaNarrative(app!, state);
    expect(narrative.baseHighlights?.rows).toEqual([0]);
    expect(narrative.baseHighlights?.regions).toEqual([0, 1]);
    expect(narrative.baseHighlights?.cells).toEqual([
      { row: 0, col: 5 },
      { row: 0, col: 6 },
      { row: 0, col: 7 },
      { row: 0, col: 8 },
      { row: 0, col: 9 },
    ]);
  });

  it('stars the difference when the smaller shape cannot hold the unit quota', async () => {
    const state = createEmptyPuzzleState(COLUMN_DEF);

    // Row 0 keeps only columns A and F free. Region A already holds one of its
    // two stars, so it can hold one more; the row needs two, and only column F
    // is left to take the other.
    for (const col of [1, 2, 3, 4]) state.cells[0][col] = 'cross';
    state.cells[3][0] = 'star';

    const app = appFor(await G11Schema.apply(ctxOf(state)), 'row', 0, 0, 5);
    expect(app).toBeDefined();
    expect(app!.params.case).toBe('stars');
    expect(app!.params.difference).toEqual([5]);
    expect(app!.params.lowB).toBe(2);
    expect(app!.params.capA).toBe(1);
    expect(app!.params.lowerInDifference).toBe(1);

    expect(app!.deductions).toEqual([
      { kind: 'exclusive-set', cells: [5], starsRequired: 1 },
      { cell: 5, type: 'forceStar' },
    ]);
    expect(app!.claims?.map((claim) => claim.reason.kind)).toEqual(['unitQuota']);
    // The stars case is stated as the saturated unit it rests on: row 1 needs
    // two stars and has exactly two cells left. The differential itself is not a
    // unit, so the sentence names row 1's whole live set rather than only the
    // difference the hint marks.
    expect(buildSchemaNarrative(app!, state).baseExplanation).toBe(
      'row 1 still needs 2 stars and has only 2 cells left, so R1C1 and R1C6 must both be stars.',
    );
  });

  it('does not fire when the difference is only partly bounded', async () => {
    const state = createEmptyPuzzleState(HALF_ROW_DEF);

    // Same shape as the firing case, but region A still has an empty cell outside
    // row 0, so the row's remaining star can be spent there: nothing is left to
    // say about region B's cells in row 0.
    state.cells[0][2] = 'star';
    for (let row = 1; row < 10; row += 1) {
      for (let col = 0; col < 5; col += 1) state.cells[row][col] = 'cross';
    }
    state.cells[5][1] = 'empty';

    const apps = await G11Schema.apply(ctxOf(state));
    expect(appFor(apps, 'row', 0, 0, 1)).toBeUndefined();
  });

  it('does not fire on an empty board', async () => {
    const state = createEmptyPuzzleState(HALF_ROW_DEF);
    expect(await G11Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('is registered at tier 2, after G10', () => {
    initSchemas();
    const schema = getSchema('G11_setDifferentials');
    expect(schema).toBeDefined();
    expect(schema!.tier).toBe(2);
    expect(schema!.priority).toBe(13);

    const ids = getAllSchemas().map((registered) => registered.id);
    expect(ids.indexOf('G11_setDifferentials')).toBeGreaterThan(ids.indexOf('G10_squeeze'));
  });
});
