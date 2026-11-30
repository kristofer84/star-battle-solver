import { describe, expect, it } from 'vitest';
import { G7Schema } from '../src/logic/schemas/schemas/G7_exclusion';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import type { Reason } from '../src/logic/schemas/explanation/claims';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleDef, PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';
import { getAllSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';
import { TEST_REGIONS } from './testBoard';
import { expectQuotaRespected } from './helpers/techniqueAssertions';

const ctxOf = (state: PuzzleState) => ({ state: puzzleStateToBoardState(state), puzzleState: state });

/** Empty board with a real ten-region map, so a unit can be full on its own. */
function regionBoard(): PuzzleState {
  return createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: TEST_REGIONS });
}

/** Empty ten-by-ten board whose only region is the whole board. */
function defaultBoard(): PuzzleState {
  return createEmptyPuzzleState(createEmptyPuzzleDef());
}

function appAt(apps: SchemaApplication[], row: number, col: number): SchemaApplication | undefined {
  return apps.find((app) => app.params.row === row && app.params.col === col);
}

function deductionCells(app: SchemaApplication): Array<{ cell: number; type: string }> {
  return app.deductions
    .filter((deduction): deduction is { cell: number; type: 'forceStar' | 'forceEmpty' } => !('kind' in deduction))
    .map((deduction) => ({ cell: deduction.cell, type: deduction.type }));
}

/** The rendered claims of an application, asserted to exist. */
function claimsText(app: SchemaApplication, state: PuzzleState): string {
  expect(app.claims, 'the application carries claims').toBeDefined();
  return renderClaims(app.claims!, puzzleStateToBoardState(state));
}

/** The one reason the cross rests on: the witness unit and its quota. */
function reasonOf(app: SchemaApplication): Reason {
  expect(app.claims, 'the application carries claims').toBeDefined();
  expect(app.claims).toHaveLength(1);
  return app.claims![0].reason;
}

describe('G7_exclusion', () => {
  it('crosses a cell whose star would overfill a row (the deleted technique’s first case)', async () => {
    // Row 0 already holds its two stars, so every other cell in it is a cross.
    const state = defaultBoard();
    state.cells[0][0] = 'star';
    state.cells[0][3] = 'star';

    const apps = await G7Schema.apply(ctxOf(state));
    const app = appAt(apps, 0, 1);
    expect(app).toBeDefined();
    expect(app!.schemaId).toBe('G7_exclusion');
    // Exclude the region too: the default board is one region, and it is full.
    expect(app!.params.units).toEqual(['row', 'region']);
    expect(app!.params.case).toBe('full');

    expect(app!.deductions).toEqual([{ cell: 1, type: 'forceEmpty' }]);
    // One claim per deduction, all reading the first broken unit (the row); it
    // names that unit, its placed count and every cell it crosses out. The other
    // broken units stay visible in `params.units` above.
    expect(claimsText(app!, state)).toBe(
      'row 1 already has all 2 of its stars, so R1C2, R1C3, R1C5, R1C6, R1C7, R1C8, R1C9 and R1C10 must all be crosses.',
    );
    expect(reasonOf(app!)).toEqual({
      kind: 'unitQuota',
      unit: { kind: 'row', index: 0 },
      need: 0,
      cells: [1, 2, 4, 5, 6, 7, 8, 9],
      placed: 2,
    });

    const narrative = buildSchemaNarrative(app!, state);
    // The narrative highlights the claim's cell. The witness unit is no longer a
    // row/region highlight: a `CellClaim` carries cells, not units.
    expect(narrative.baseHighlights?.cells).toEqual([{ row: 0, col: 1 }]);

    // The old technique's own assertion: the suggested cross is on row 0, and
    // applying it keeps every quota.
    expect(app!.params.row).toBe(0);
    expectQuotaRespected(state, {
      kind: 'place-cross',
      resultCells: [{ row: 0, col: 1 }],
      technique: 'G7_exclusion',
    });
  });

  it('crosses a cell whose star would leave a column too few cells (the deleted technique’s second case)', async () => {
    // Column 0 has a single empty cell and still needs two stars, so a star at
    // (0,0) would leave the column one star short with nowhere to put it.
    const state = defaultBoard();
    for (let r = 1; r < state.def.size; r += 1) {
      state.cells[r][0] = 'cross';
    }

    const apps = await G7Schema.apply(ctxOf(state));
    const app = appAt(apps, 0, 0);
    expect(app).toBeDefined();
    expect(app!.params.case).toBe('short');
    // The region still has cells elsewhere; only the column is short.
    expect(app!.params.units).toEqual(['column']);
    expect(deductionCells(app!)).toEqual([{ cell: 0, type: 'forceEmpty' }]);

    expect(claimsText(app!, state)).toBe(
      'A star at R1C1 would leave column 1 with 1 cell for the 2 stars it still needs (R1C1), ' +
      'so R1C1 must be a cross.',
    );
    expect(reasonOf(app!)).toEqual({
      kind: 'wouldStarve',
      cell: 0,
      unit: { kind: 'column', index: 0 },
      needed: 2,
      viable: [0],
    });
  });

  it('names a single full region and no other unit', async () => {
    // Region 0 is full after two stars; (0,1) sits in it, and its row and column
    // still have room.
    const state = regionBoard();
    state.cells[0][0] = 'star';
    state.cells[3][3] = 'star';

    const apps = await G7Schema.apply(ctxOf(state));
    const app = appAt(apps, 0, 1);
    expect(app).toBeDefined();
    expect(app!.params.units).toEqual(['region']);
    expect(app!.params.areaIds).toEqual([0]);
    expect(claimsText(app!, state)).toBe(
      'region A already has all 2 of its stars, so R1C2, R1C3, R2C1, R2C2, R2C3, R3C3, R3C4, R4C2, R4C3, R5C2, R5C4 and R6C2 must all be crosses.',
    );
    expect(reasonOf(app!)).toMatchObject({ kind: 'unitQuota', unit: { kind: 'region', index: 0 }, need: 0 });

    const narrative = buildSchemaNarrative(app!, state);
    expect(narrative.baseHighlights?.cells).toEqual([{ row: 0, col: 1 }]);
    // The full region is the unit the sentence names, so it is highlighted.
    expect(narrative.baseHighlights?.regions).toEqual([0]);
  });

  it('names a single full row and no other unit', async () => {
    // Row 0 is full; its two stars sit in different regions, so no region is.
    const state = regionBoard();
    state.cells[0][3] = 'star';
    state.cells[0][6] = 'star';

    const apps = await G7Schema.apply(ctxOf(state));
    const app = appAt(apps, 0, 0);
    expect(app).toBeDefined();
    expect(app!.params.units).toEqual(['row']);
    expect(claimsText(app!, state)).toBe(
      'row 1 already has all 2 of its stars, so R1C1, R1C2, R1C3, R1C5, R1C6, R1C8, R1C9 and R1C10 must all be crosses.',
    );
    expect(reasonOf(app!)).toMatchObject({ kind: 'unitQuota', unit: { kind: 'row', index: 0 }, need: 0 });

    const narrative = buildSchemaNarrative(app!, state);
    expect(narrative.baseHighlights?.cells).toEqual([{ row: 0, col: 0 }]);
    expect(narrative.baseHighlights?.regions).toEqual([]);
  });

  it('does not fire on an empty board', async () => {
    expect(await G7Schema.apply(ctxOf(defaultBoard()))).toEqual([]);
    expect(await G7Schema.apply(ctxOf(regionBoard()))).toEqual([]);
  });

  it('does not fire while every unit still has slack', async () => {
    const state = regionBoard();
    state.cells[5][5] = 'star';
    expect(await G7Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('does not fire on a unit that is exactly at its quota with room to spare', async () => {
    // Row 3 holds one star and has nine empty cells: nothing to exclude.
    const state = regionBoard();
    state.cells[3][3] = 'star';
    const apps = await G7Schema.apply(ctxOf(state));
    expect(appAt(apps, 3, 0)).toBeUndefined();
    expect(appAt(apps, 3, 4)).toBeUndefined();
  });

  it('only crosses cells that are still empty', async () => {
    const state = defaultBoard();
    state.cells[0][0] = 'star';
    state.cells[0][3] = 'star';

    for (const app of await G7Schema.apply(ctxOf(state))) {
      const [deduction] = app.deductions;
      if ('kind' in deduction) throw new Error('G7 emits cell deductions only');
      expect(deduction.type).toBe('forceEmpty');
      const row = Math.floor(deduction.cell / 10);
      const col = deduction.cell % 10;
      expect(state.cells[row][col]).toBe('empty');
    }
  });

  it('keeps the old row-major scan order', async () => {
    const state = defaultBoard();
    state.cells[0][0] = 'star';
    state.cells[0][3] = 'star';

    const apps = await G7Schema.apply(ctxOf(state));
    expect(apps.length).toBeGreaterThan(0);
    expect([apps[0].params.row, apps[0].params.col]).toEqual([0, 1]);
  });

  it('is registered at tier 2, between G6 and G8', () => {
    initSchemas();
    const schema = getSchema('G7_exclusion');
    expect(schema).toBeDefined();
    expect(schema!.tier).toBe(2);
    expect(schema!.priority).toBe(9);

    const ids = getAllSchemas().map((registered) => registered.id);
    expect(ids.indexOf('G7_exclusion')).toBeGreaterThan(ids.indexOf('G6_overcount'));
    expect(ids.indexOf('G7_exclusion')).toBeLessThan(ids.indexOf('G8_pressuredExclusion'));
  });

  it('works on a region map that is not the whole board', async () => {
    // Guard against the single-region default board hiding an index bug.
    const def: PuzzleDef = { size: 10, starsPerUnit: 2, regions: TEST_REGIONS };
    const state = createEmptyPuzzleState(def);
    state.cells[9][8] = 'star';
    state.cells[9][9] = 'star';

    const apps = await G7Schema.apply(ctxOf(state));
    // Row 9 is full. The two stars sit in region 9, but (9,0) is region 6, so
    // only the row is the reason for this cell.
    const app = appAt(apps, 9, 0);
    expect(app).toBeDefined();
    expect(app!.params.units).toEqual(['row']);
    expect(app!.deductions).toEqual([{ cell: 90, type: 'forceEmpty' }]);
  });
});
