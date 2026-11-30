import { describe, expect, it } from 'vitest';
import { G34Schema } from '../src/logic/schemas/schemas/G34_trivialMarks';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';

/** Region id = column index, so a saturated row is not also a saturated region. */
function regionsByColumn(): number[][] {
  return Array.from({ length: 10 }, () => Array.from({ length: 10 }, (_, col) => col));
}

function board(marks: Array<[number, number, 'star' | 'cross']> = []): PuzzleState {
  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: regionsByColumn() });
  for (const [row, col, value] of marks) state.cells[row][col] = value;
  return state;
}

const ctxOf = (state: PuzzleState) => ({
  state: puzzleStateToBoardState(state),
  puzzleState: state,
});

function cellsOf(app: SchemaApplication): number[] {
  return app.deductions.map((deduction) => ('kind' in deduction ? -1 : deduction.cell));
}

function typesOf(app: SchemaApplication): string[] {
  return app.deductions.map((deduction) => ('kind' in deduction ? deduction.kind : deduction.type));
}

// The two cases below are the deleted tests/trivialMarks.test.ts, expressed
// against the schema: a saturated line and a star's neighbourhood.
describe('G34_trivialMarks', () => {
  it('crosses the empty cells of a row that already holds its stars', async () => {
    const state = board([
      [0, 0, 'star'],
      [0, 3, 'star'],
    ]);

    const apps = await G34Schema.apply(ctxOf(state));
    const app = apps[0];
    expect(app.schemaId).toBe('G34_trivialMarks');
    expect(app.params).toMatchObject({ case: 'saturated', unitKind: 'row', areaId: 0, cellCount: 8 });
    expect(cellsOf(app)).toEqual([1, 2, 4, 5, 6, 7, 8, 9]);
    expect(typesOf(app)).toEqual(new Array(8).fill('forceEmpty'));

    // The unit that is full, its placed count and every cell it crosses out.
    expect(app.claims).toHaveLength(8);
    for (const claim of app.claims!) {
      expect(claim.value).toBe('cross');
      expect(claim.reason).toMatchObject({
        kind: 'unitQuota',
        unit: { kind: 'row', index: 0 },
        need: 0,
        placed: 2,
        cells: [1, 2, 4, 5, 6, 7, 8, 9],
      });
    }
    expect(renderClaims(app.claims!, ctxOf(state).state)).toEqual(
      'row 1 already has all 2 of its stars, so R1C2, R1C3, R1C5, R1C6, R1C7, R1C8, R1C9 and R1C10 must all be crosses.',
    );

    const narrative = buildSchemaNarrative(app, state);
    expect(narrative.baseHighlights?.rows).toEqual([0]);
    expect(narrative.baseHighlights?.cells).toContainEqual({ row: 0, col: 1 });
  });

  it('crosses the empty cells of a column, and then of the region that is that column', async () => {
    // Two stars in column 0; region 0 is column 0 in this board, so the same
    // eight cells are stated twice — once by the column rule and once by the
    // region rule, in that order.
    const state = board([
      [0, 0, 'star'],
      [4, 0, 'star'],
    ]);

    const apps = await G34Schema.apply(ctxOf(state));
    expect(apps.slice(0, 2).map((app) => `${app.params.unitKind}:${app.params.areaId}`)).toEqual([
      'column:0',
      'region:0',
    ]);

    expect(apps[0].params).toMatchObject({ case: 'saturated', unitKind: 'column' });
    expect(cellsOf(apps[0])).toEqual([10, 20, 30, 50, 60, 70, 80, 90]);
    expect(renderClaims(apps[0].claims!, ctxOf(state).state)).toEqual(
      'column 1 already has all 2 of its stars, so R2C1, R3C1, R4C1, R6C1, R7C1, R8C1, R9C1 and R10C1 must all be crosses.',
    );

    expect(apps[1].params).toMatchObject({ case: 'saturated', unitKind: 'region', areaId: 0 });
    expect(renderClaims(apps[1].claims!, ctxOf(state).state)).toEqual(
      'region A already has all 2 of its stars, so R2C1, R3C1, R4C1, R6C1, R7C1, R8C1, R9C1 and R10C1 must all be crosses.',
    );
  });

  it('crosses the empty neighbours of a star and names the star', async () => {
    const state = board([[4, 4, 'star']]);

    const apps = await G34Schema.apply(ctxOf(state));
    expect(apps).toHaveLength(1);
    const app = apps[0];
    expect(app.params).toMatchObject({ case: 'adjacency', star: 44, cellCount: 8 });
    expect(cellsOf(app)).toEqual([33, 34, 35, 43, 45, 53, 54, 55]);

    expect(app.claims).toHaveLength(8);
    for (const claim of app.claims!) {
      expect(claim.reason).toMatchObject({
        kind: 'adjacency',
        stars: [44],
        cells: [33, 34, 35, 43, 45, 53, 54, 55],
      });
    }
    expect(renderClaims(app.claims!, ctxOf(state).state)).toEqual(
      'Stars cannot touch, not even diagonally, so every empty cell next to the star at R5C5 must be a cross: R4C4, R4C5, R4C6, R5C4, R5C6, R6C4, R6C5 and R6C6.',
    );

    const narrative = buildSchemaNarrative(app, state);
    expect(narrative.baseHighlights?.cells).toContainEqual({ row: 4, col: 4 });
  });

  it('puts quota saturation before adjacency, rows before columns', async () => {
    // Row 0 is saturated and holds a star, so both rules fire. The saturations
    // are scanned first, in the deleted hint's order.
    const state = board([
      [0, 0, 'star'],
      [0, 3, 'star'],
      [5, 5, 'star'],
    ]);

    const cases = (await G34Schema.apply(ctxOf(state))).map((app) => app.params.case);
    expect(cases[0]).toBe('saturated');
    expect(cases.indexOf('adjacency')).toBeGreaterThan(cases.lastIndexOf('saturated'));
  });

  it('says nothing on an empty board', async () => {
    expect(await G34Schema.apply(ctxOf(createEmptyPuzzleState(createEmptyPuzzleDef())))).toEqual([]);
  });

  it('says nothing when a star has no empty neighbour and no unit is saturated', async () => {
    const state = board([]);
    state.cells[4][4] = 'star';
    for (let row = 3; row <= 5; row += 1) {
      for (let col = 3; col <= 5; col += 1) {
        if (row !== 4 || col !== 4) state.cells[row][col] = 'cross';
      }
    }
    expect(await G34Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('does not fire without a PuzzleState to read', async () => {
    const state = createEmptyPuzzleState(createEmptyPuzzleDef());
    expect(await G34Schema.apply({ state: puzzleStateToBoardState(state) })).toEqual([]);
  });
});
