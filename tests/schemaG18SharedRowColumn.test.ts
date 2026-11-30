import { describe, expect, it } from 'vitest';
import { G18Schema } from '../src/logic/schemas/schemas/G18_sharedRowColumn';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import type { Reason } from '../src/logic/schemas/explanation/claims';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { getAllSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';

const ctxOf = (state: PuzzleState) => ({
  state: puzzleStateToBoardState(state),
  puzzleState: state,
});

/** The region layout of `tests/sharedRowColumn.test.ts`, case 1. */
const ROW_REGIONS = [
  [1, 1, 1, 2, 2, 2, 2, 3, 3, 3],
  [1, 1, 1, 2, 2, 2, 2, 3, 3, 3],
  [4, 4, 4, 4, 4, 4, 4, 4, 4, 4],
  [5, 5, 5, 5, 5, 5, 5, 5, 5, 5],
  [6, 6, 6, 6, 6, 6, 6, 6, 6, 6],
  [7, 7, 7, 7, 7, 7, 7, 7, 7, 7],
  [8, 8, 8, 8, 8, 8, 8, 8, 8, 8],
  [9, 9, 9, 9, 9, 9, 9, 9, 9, 9],
  [10, 10, 10, 10, 10, 10, 10, 10, 10, 10],
  [10, 10, 10, 10, 10, 10, 10, 10, 10, 10],
];

/** The region layout of `tests/sharedRowColumn.test.ts`, column case. */
const COL_REGIONS = [
  [1, 1, 1, 1, 1, 2, 2, 2, 2, 2],
  [1, 1, 1, 1, 1, 2, 2, 2, 2, 2],
  [1, 1, 1, 1, 1, 2, 2, 2, 2, 2],
  [1, 1, 1, 1, 1, 2, 2, 2, 2, 2],
  [3, 3, 3, 3, 3, 3, 3, 3, 3, 3],
  [3, 3, 3, 3, 3, 3, 3, 3, 3, 3],
  [3, 3, 3, 3, 3, 3, 3, 3, 3, 3],
  [4, 4, 4, 4, 4, 4, 4, 4, 4, 4],
  [4, 4, 4, 4, 4, 4, 4, 4, 4, 4],
  [5, 5, 5, 5, 5, 5, 5, 5, 5, 5],
];

/** Everything crossed, then the listed cells emptied. */
function boardWith(regions: number[][], empties: Array<[number, number]>): PuzzleState {
  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
  for (let row = 0; row < 10; row += 1) {
    for (let col = 0; col < 10; col += 1) state.cells[row][col] = 'cross';
  }
  for (const [row, col] of empties) state.cells[row][col] = 'empty';
  return state;
}

/** The rendered claims of an application, asserted to exist. */
function claimsText(app: SchemaApplication, state: PuzzleState): string {
  expect(app.claims, 'the application carries claims').toBeDefined();
  return renderClaims(app.claims!, puzzleStateToBoardState(state));
}

/**
 * The band budget every claim rests on: the unit's remaining stars, and one star
 * per confined region - the two numbers that make the rest of the unit empty.
 */
function budgetOf(app: SchemaApplication): Extract<Reason, { kind: 'saturation' }> {
  expect(app.claims, 'the application carries claims').toBeDefined();
  for (const claim of app.claims!) {
    expect(claim.reason.kind).toBe('saturation');
  }
  const reason = app.claims![0].reason;
  if (reason.kind !== 'saturation') throw new Error('expected a saturation claim');
  return reason;
}

describe('G18_sharedRowColumn', () => {
  it('crosses the rest of a row two regions have to fill (the deleted technique’s row case)', async () => {
    // Regions B and C each need two stars and have candidates only in row 1, so
    // the row's two stars are theirs and region D's cells there are crosses.
    const state = boardWith(ROW_REGIONS, [
      [0, 0],
      [0, 2],
      [0, 4],
      [0, 6],
      [0, 7],
      [0, 8],
      [0, 9],
    ]);

    const apps = await G18Schema.apply(ctxOf(state));
    const app = apps.find((entry) => entry.params.unitKind === 'row' && entry.params.areaId === 0);
    expect(app).toBeDefined();
    expect(app!.schemaId).toBe('G18_sharedRowColumn');
    expect(app!.params).toMatchObject({
      remainingStars: 2,
      regionIds: [1, 2],
      confinedCells: [0, 2, 4, 6],
      forcedEmpty: [7, 8, 9],
    });
    expect(app!.deductions).toEqual([
      { cell: 7, type: 'forceEmpty' },
      { cell: 8, type: 'forceEmpty' },
      { cell: 9, type: 'forceEmpty' },
    ]);

    expect(claimsText(app!, state)).toBe(
      'row 1 still needs 2 stars; region B still needs 1 star in row 1; region C still needs 1 star in row 1; '
      + 'so R1C8 must be a cross. ' +
      'row 1 still needs 2 stars; region B still needs 1 star in row 1; region C still needs 1 star in row 1; '
      + 'so R1C9 must be a cross. ' +
      'row 1 still needs 2 stars; region B still needs 1 star in row 1; region C still needs 1 star in row 1; '
      + 'so R1C10 must be a cross.',
    );
    // The saturated band: the row's two stars, and one star each from B and C.
    const budget = budgetOf(app!);
    expect(budget.budget.needInBand).toBe(2);
    expect(budget.budget.contributions).toEqual([
      { region: 1, stars: 1, placed: 0, exact: true },
      { region: 2, stars: 1, placed: 0, exact: true },
    ]);
    expect(budget.budget.remainingForTarget).toBe(0);

    const narrative = buildSchemaNarrative(app!, state);
    expect(narrative.baseHighlights?.cells).toEqual([
      { row: 0, col: 7 },
      { row: 0, col: 8 },
      { row: 0, col: 9 },
    ]);
  });

  it('crosses the rest of a column two regions have to fill (the deleted technique’s column case)', async () => {
    const state = boardWith(COL_REGIONS, [
      [0, 0],
      [2, 0],
      [4, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
    ]);

    const apps = await G18Schema.apply(ctxOf(state));
    const app = apps.find((entry) => entry.params.unitKind === 'column' && entry.params.areaId === 0);
    expect(app).toBeDefined();
    expect(app!.params).toMatchObject({
      remainingStars: 2,
      regionIds: [1, 3],
      forcedEmpty: [70, 80, 90],
    });
    expect(claimsText(app!, state)).toBe(
      'column 1 still needs 2 stars; region B still needs 1 star in column 1; region D still needs 1 star in column 1; '
      + 'so R8C1 must be a cross. ' +
      'column 1 still needs 2 stars; region B still needs 1 star in column 1; region D still needs 1 star in column 1; '
      + 'so R9C1 must be a cross. ' +
      'column 1 still needs 2 stars; region B still needs 1 star in column 1; region D still needs 1 star in column 1; '
      + 'so R10C1 must be a cross.',
    );
    const budget = budgetOf(app!);
    expect(budget.budget.band).toEqual({ kind: 'colBand', indices: [0] });
    expect(budget.budget.contributions.map((entry) => entry.region)).toEqual([1, 3]);

    const narrative = buildSchemaNarrative(app!, state);
    expect(narrative.baseHighlights?.cells).toEqual([
      { row: 7, col: 0 },
      { row: 8, col: 0 },
      { row: 9, col: 0 },
    ]);
  });

  it('keeps only one region when the unit has one star left', async () => {
    // Row 0 already holds a star, so its last star is the one region B has to
    // place there and region C's cells in the row are crosses.
    const state = boardWith(ROW_REGIONS, [
      [0, 0],
      [0, 2],
      [0, 4],
      [0, 6],
      [0, 7],
      [0, 8],
      [0, 9],
    ]);
    state.cells[0][2] = 'star';

    const apps = await G18Schema.apply(ctxOf(state));
    const app = apps.find((entry) => entry.params.unitKind === 'row' && entry.params.areaId === 0);
    expect(app).toBeDefined();
    expect(app!.params).toMatchObject({ remainingStars: 1, regionIds: [1] });
    expect(app!.params.forcedEmpty).toEqual([4, 6, 7, 8, 9]);
  });

  it('does not fire when fewer regions are confined than the unit needs', async () => {
    // Region B is confined to row 1, but regions C and D can each place both of
    // their stars in row 2, so only one of the row's two slots is spoken for and
    // nothing outside region B is excluded.
    const state = boardWith(ROW_REGIONS, [
      [0, 0],
      [0, 2],
      [0, 4],
      [0, 6],
      [0, 7],
      [0, 8],
      [0, 9],
      [1, 4],
      [1, 6],
      [1, 7],
      [1, 9],
    ]);
    const apps = await G18Schema.apply(ctxOf(state));
    expect(apps.find((entry) => entry.params.unitKind === 'row' && entry.params.areaId === 0)).toBeUndefined();
  });

  it('leaves a unit that is already full to G2_unitExactFill', async () => {
    const state = boardWith(ROW_REGIONS, [
      [0, 0],
      [0, 2],
      [0, 4],
      [0, 6],
      [0, 7],
      [0, 8],
      [0, 9],
    ]);
    state.cells[0][0] = 'star';
    state.cells[0][2] = 'star';

    const apps = await G18Schema.apply(ctxOf(state));
    expect(apps.find((entry) => entry.params.unitKind === 'row' && entry.params.areaId === 0)).toBeUndefined();
  });

  it('does not fire on an empty board', async () => {
    expect(await G18Schema.apply(ctxOf(createEmptyPuzzleState(createEmptyPuzzleDef())))).toEqual([]);
  });

  it('only crosses cells that are still empty', async () => {
    const state = boardWith(ROW_REGIONS, [
      [0, 0],
      [0, 2],
      [0, 4],
      [0, 6],
      [0, 7],
      [0, 8],
      [0, 9],
    ]);
    for (const app of await G18Schema.apply(ctxOf(state))) {
      for (const deduction of app.deductions) {
        if ('kind' in deduction) throw new Error('G18 emits cell deductions only');
        expect(deduction.type).toBe('forceEmpty');
        expect(state.cells[Math.floor(deduction.cell / 10)][deduction.cell % 10]).toBe('empty');
      }
    }
  });

  it('is registered at tier 2, after G17', () => {
    initSchemas();
    const schema = getSchema('G18_sharedRowColumn');
    expect(schema).toBeDefined();
    expect(schema!.tier).toBe(2);
    expect(schema!.priority).toBe(18);

    const ids = getAllSchemas().map((registered) => registered.id);
    expect(ids.indexOf('G18_sharedRowColumn')).toBeGreaterThan(ids.indexOf('G17_adjacentExclusion'));
    expect(ids.indexOf('G18_sharedRowColumn')).toBeLessThan(ids.indexOf('G14_compositeShapes'));
  });
});
