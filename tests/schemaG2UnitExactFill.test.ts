import { describe, expect, it } from 'vitest';
import { G2Schema } from '../src/logic/schemas/schemas/G2_unitExactFill';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import type { Reason } from '../src/logic/schemas/explanation/claims';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleDef, PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';
import { TEST_REGIONS } from './testBoard';

const testDef: PuzzleDef = { size: 10, starsPerUnit: 2, regions: TEST_REGIONS };

function appFor(apps: SchemaApplication[], unitKind: string, areaId: number): SchemaApplication | undefined {
  return apps.find((app) => app.params.unitKind === unitKind && app.params.areaId === areaId);
}

function forcedStarsIn(apps: SchemaApplication[], cellId: number): number {
  return apps.filter((app) =>
    app.deductions.some((deduction) => !('kind' in deduction) && deduction.cell === cellId && deduction.type === 'forceStar'),
  ).length;
}

const ctxOf = (state: PuzzleState) => ({ state: puzzleStateToBoardState(state) });

/** The rendered claims of an application, asserted to exist. */
function claimsText(app: SchemaApplication, state: PuzzleState): string {
  expect(app.claims, 'the application carries claims').toBeDefined();
  return renderClaims(app.claims!, puzzleStateToBoardState(state));
}

/** The single quota reason an application states, one per mark. */
function reasonsOf(app: SchemaApplication): Reason[] {
  expect(app.claims, 'the application carries claims').toBeDefined();
  return app.claims!.map((claim) => claim.reason);
}

// The three states below are the cases of the deleted tests/oneByN.test.ts,
// which was the exact-fill unit test.
describe('G2_unitExactFill', () => {
  it('stars the last empty cell of a row that needs exactly that many', async () => {
    const def = createEmptyPuzzleDef();
    const state = createEmptyPuzzleState(def);

    state.cells[0][0] = 'star';
    for (let c = 1; c < def.size; c += 1) {
      if (c === 5) continue;
      state.cells[0][c] = 'cross';
    }

    const apps = await G2Schema.apply(ctxOf(state));

    expect(apps).toHaveLength(1);
    const app = apps[0];
    expect(app.schemaId).toBe('G2_unitExactFill');
    expect(app.params.case).toBe('forcedStar');
    expect(app.params.unitKind).toBe('row');
    expect(app.params.areaId).toBe(0);
    expect(app.deductions).toEqual([{ cell: 5, type: 'forceStar' }]);

    expect(claimsText(app, state)).toBe(
      'row 1 still needs 1 star and has only R1C6 left, so R1C6 must be a star.',
    );
    // The sentence keeps the numbers the rule counted; assert them as values.
    expect(reasonsOf(app)).toEqual([
      { kind: 'unitQuota', unit: { kind: 'row', index: 0 }, need: 1, cells: [5], placed: 1 },
    ]);

    const narrative = buildSchemaNarrative(app, state);
    // The narrative now highlights the cells the claim names, not the unit; the
    // unit stays visible in the sentence and in the claim's `unit`.
    expect(narrative.baseHighlights?.cells).toEqual([{ row: 0, col: 5 }]);
  });

  it('stars the last empty cell of a column that needs exactly that many', async () => {
    const def = createEmptyPuzzleDef();
    const state = createEmptyPuzzleState(def);

    state.cells[0][0] = 'star';
    for (let r = 1; r < def.size; r += 1) {
      if (r === 7) continue;
      state.cells[r][0] = 'cross';
    }

    const apps = await G2Schema.apply(ctxOf(state));

    expect(apps).toHaveLength(1);
    expect(apps[0].params.unitKind).toBe('column');
    expect(apps[0].params.areaId).toBe(0);
    expect(apps[0].deductions).toEqual([{ cell: 70, type: 'forceStar' }]);
    expect(claimsText(apps[0], state)).toBe(
      'column 1 still needs 1 star and has only R8C1 left, so R8C1 must be a star.',
    );
    expect(reasonsOf(apps[0])).toEqual([
      { kind: 'unitQuota', unit: { kind: 'column', index: 0 }, need: 1, cells: [70], placed: 1 },
    ]);
  });

  it('stars the last empty cell of a region that needs exactly that many', async () => {
    const state = createEmptyPuzzleState(testDef);

    // Region 8 is the four cells of column 7 in rows 6-9 (0-based): 67, 77, 87, 97.
    state.cells[6][7] = 'star';
    state.cells[7][7] = 'cross';
    state.cells[8][7] = 'cross';

    const apps = await G2Schema.apply(ctxOf(state));

    const app = appFor(apps, 'region', 8);
    expect(app).toBeDefined();
    expect(app!.params.case).toBe('forcedStar');
    expect(app!.deductions).toEqual([{ cell: 97, type: 'forceStar' }]);
    expect(claimsText(app!, state)).toBe(
      'region I still needs 1 star and has only R10C8 left, so R10C8 must be a star.',
    );
    expect(reasonsOf(app!)).toEqual([
      { kind: 'unitQuota', unit: { kind: 'region', index: 8 }, need: 1, cells: [97], placed: 1 },
    ]);
  });

  it('crosses every remaining empty cell of a unit that already holds its quota', async () => {
    const state = createEmptyPuzzleState(testDef);
    state.cells[0][0] = 'star';
    state.cells[0][5] = 'star';

    const apps = await G2Schema.apply(ctxOf(state));

    const app = appFor(apps, 'row', 0);
    expect(app).toBeDefined();
    expect(app!.params.case).toBe('forcedEmpty');
    expect(app!.params.remainingStars).toBe(0);
    expect(app!.deductions).toEqual([1, 2, 3, 4, 6, 7, 8, 9].map((col) => ({ cell: col, type: 'forceEmpty' })));
    // One sentence per cross, each naming the cell it marks.
    expect(claimsText(app!, state)).toBe(
      'row 1 still needs 0 stars among 8 cells, so R1C2 must be a cross. ' +
      'row 1 still needs 0 stars among 8 cells, so R1C3 must be a cross. ' +
      'row 1 still needs 0 stars among 8 cells, so R1C4 must be a cross. ' +
      'row 1 still needs 0 stars among 8 cells, so R1C5 must be a cross. ' +
      'row 1 still needs 0 stars among 8 cells, so R1C7 must be a cross. ' +
      'row 1 still needs 0 stars among 8 cells, so R1C8 must be a cross. ' +
      'row 1 still needs 0 stars among 8 cells, so R1C9 must be a cross. ' +
      'row 1 still needs 0 stars among 8 cells, so R1C10 must be a cross.',
    );
    // The complement is the same quota count with nothing left to place, and the
    // two stars already in the row are the `placed` number.
    expect(reasonsOf(app!)).toEqual(
      [1, 2, 3, 4, 6, 7, 8, 9].map(() => ({
        kind: 'unitQuota' as const,
        unit: { kind: 'row' as const, index: 0 },
        need: 0,
        cells: [1, 2, 3, 4, 6, 7, 8, 9],
        placed: 2,
      })),
    );
  });

  // The two guards below are the cases of the deleted
  // tests/testOneByNAdjacency.test.ts.
  it('does not fill a column whose two empties are adjacent', async () => {
    const state = createEmptyPuzzleState({
      size: 10,
      starsPerUnit: 2,
      regions: Array(10).fill(null).map(() => Array(10).fill(1)),
    });

    // Column 4 needs 2 stars and has exactly 2 empties, rows 8 and 9: adjacent.
    for (let r = 0; r < 10; r += 1) {
      if (r !== 8 && r !== 9) state.cells[r][4] = 'cross';
    }

    const apps = await G2Schema.apply(ctxOf(state));
    expect(apps.filter((app) => app.params.case === 'forcedStar')).toEqual([]);
    expect(forcedStarsIn(apps, 84)).toBe(0);
    expect(forcedStarsIn(apps, 94)).toBe(0);
  });

  it('does not fill a column whose last empty cell touches an existing star', async () => {
    const state = createEmptyPuzzleState({
      size: 10,
      starsPerUnit: 2,
      regions: Array(10).fill(null).map(() => Array(10).fill(1)),
    });

    // Column 5 has its star at row 7, and the only empty left is (8,5), adjacent.
    state.cells[7][5] = 'star';
    for (let r = 0; r < 10; r += 1) {
      if (r !== 7 && r !== 8) state.cells[r][5] = 'cross';
    }

    const apps = await G2Schema.apply(ctxOf(state));
    expect(apps.filter((app) => app.params.case === 'forcedStar')).toEqual([]);
    expect(forcedStarsIn(apps, 85)).toBe(0);
  });

  it('does not fill a row when the fill would push a region past its quota', async () => {
    const def = createEmptyPuzzleDef();
    const state = createEmptyPuzzleState(def);

    // The whole board is region 1 with quota 2, and it already holds three stars
    // (the state is contradictory, exactly the board the technique declined on).
    state.cells[5][0] = 'star';
    state.cells[6][2] = 'star';
    state.cells[0][0] = 'star';
    for (let c = 1; c < def.size; c += 1) {
      if (c === 5) continue;
      state.cells[0][c] = 'cross';
    }

    const apps = await G2Schema.apply(ctxOf(state));
    expect(apps.filter((app) => app.params.case === 'forcedStar')).toEqual([]);
    expect(forcedStarsIn(apps, 5)).toBe(0);
  });

  it('does not fill a region when the fill would push a row past its quota', async () => {
    const state = createEmptyPuzzleState(testDef);

    // Region 8 needs one more star at (9,7), but row 9 already holds its two.
    state.cells[6][7] = 'star';
    state.cells[7][7] = 'cross';
    state.cells[8][7] = 'cross';
    state.cells[9][0] = 'star';
    state.cells[9][3] = 'star';

    const apps = await G2Schema.apply(ctxOf(state));
    expect(appFor(apps, 'region', 8)).toBeUndefined();
    expect(forcedStarsIn(apps, 97)).toBe(0);
  });

  it('does not fire on an empty board', async () => {
    const state = createEmptyPuzzleState(createEmptyPuzzleDef());
    const apps = await G2Schema.apply(ctxOf(state));
    expect(apps).toEqual([]);
  });

  it('does not fire on a completed board', async () => {
    const state = createEmptyPuzzleState(createEmptyPuzzleDef());
    for (let r = 0; r < 10; r += 1) {
      for (let c = 0; c < 10; c += 1) {
        state.cells[r][c] = 'cross';
      }
    }
    const apps = await G2Schema.apply(ctxOf(state));
    expect(apps).toEqual([]);
  });
});
