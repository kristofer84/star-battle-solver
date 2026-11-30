import { describe, expect, it } from 'vitest';
import { G8Schema } from '../src/logic/schemas/schemas/G8_pressuredExclusion';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import type { Reason } from '../src/logic/schemas/explanation/claims';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';
import { getAllSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';
import { expectQuotaRespected } from './helpers/techniqueAssertions';

const ctxOf = (state: PuzzleState) => ({ state: puzzleStateToBoardState(state), puzzleState: state });

/** The example board (2 stars per row/column/region) as `tests/testBoard.ts` lays it out. */
const EXAMPLE_REGIONS = [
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

/** The crosses simple-shapes places in the first two steps of a solve, plus (5,4). */
const EXAMPLE_STEP_1_CROSSES: Array<[number, number]> = [
  [0, 7], [1, 7], [2, 7], [3, 7], [4, 7], [5, 7],
  [6, 6], [7, 6], [8, 6], [9, 6],
  [6, 8], [7, 8], [8, 8], [9, 8],
];

function exampleBoardAfterTwoSteps(): PuzzleState {
  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: EXAMPLE_REGIONS });
  for (const [row, col] of EXAMPLE_STEP_1_CROSSES) state.cells[row][col] = 'cross';
  state.cells[5][4] = 'cross';
  return state;
}

function appAt(apps: SchemaApplication[], row: number, col: number): SchemaApplication | undefined {
  return apps.find((app) => app.params.row === row && app.params.col === col);
}

/** The rendered claims of an application, asserted to exist. */
function claimsText(app: SchemaApplication, state: PuzzleState): string {
  expect(app.claims, 'the application carries claims').toBeDefined();
  return renderClaims(app.claims!, puzzleStateToBoardState(state));
}

/** The hypothesis reason: a star here starves the witness unit. */
function reasonOf(app: SchemaApplication): Reason {
  expect(app.claims, 'the application carries claims').toBeDefined();
  expect(app.claims).toHaveLength(1);
  return app.claims![0].reason;
}

describe('G8_pressuredExclusion', () => {
  it('crosses the cell whose star would leave region H one cell short', async () => {
    const state = exampleBoardAfterTwoSteps();
    const apps = await G8Schema.apply(ctxOf(state));

    // Region 7 is E6, E7, F6 and G6. A star at F6 crosses out E6, E7 and G6,
    // leaving the region one cell (F6 itself) for two stars.
    const app = appAt(apps, 5, 5);
    expect(app).toBeDefined();
    expect(app!.schemaId).toBe('G8_pressuredExclusion');
    expect(app!.params).toMatchObject({
      row: 5,
      col: 5,
      unitKind: 'region',
      areaId: 7,
      blockedCells: 6,
      neededStars: 2,
      candidateCount: 1,
    });

    expect(app!.deductions).toEqual([
      { cell: 55, type: 'forceEmpty' },
      { kind: 'area', areaType: 'region', areaId: 7, candidates: [55], starsRequired: 2 },
    ]);

    expect(claimsText(app!, state)).toBe(
      'A star at R6C6 would leave region H with 1 cell for the 2 stars it still needs (R6C6), ' +
      'so R6C6 must be a cross.',
    );
    // The numbers the rule decided with: two stars still needed, one cell left
    // for them under the hypothesis.
    expect(reasonOf(app!)).toEqual({
      kind: 'wouldStarve',
      cell: 55,
      unit: { kind: 'region', index: 7 },
      needed: 2,
      viable: [55],
    });

    // The conclusion is a cross on a cell that is still empty, and it keeps
    // every quota: the same assertion the deleted technique's regression test made.
    expectQuotaRespected(state, {
      kind: 'place-cross',
      resultCells: [{ row: 5, col: 5 }],
      technique: 'G8_pressuredExclusion',
    });

    // The narrative highlights the cell the claim marks, not the witness unit:
    // a `CellClaim` carries cells, and the unit is named in `reason.unit`.
    const narrative = buildSchemaNarrative(app!, state);
    expect(narrative.baseHighlights?.cells).toEqual([{ row: 5, col: 5 }]);
    // The reason names the unit the star would starve, so it is highlighted.
    expect(narrative.baseHighlights?.regions).toEqual([7]);
  });

  it('is the first application on the board, as the technique’s row-major scan was', async () => {
    const state = exampleBoardAfterTwoSteps();
    const apps = await G8Schema.apply(ctxOf(state));
    expect(apps.length).toBeGreaterThan(0);
    expect([apps[0].params.row, apps[0].params.col]).toEqual([5, 5]);
  });

  it('names the row when a neighbouring row is the unit that cannot fit', async () => {
    // Row 3 has only two empty cells left, (3,2) and (3,3), and needs both. A
    // star at (2,2) is adjacent to them, so it would cross both out and leave
    // row 3 with nothing: (2,2) is a cross.
    const state = createEmptyPuzzleState(createEmptyPuzzleDef());
    for (let col = 0; col < 10; col += 1) {
      if (col !== 2 && col !== 3) state.cells[3][col] = 'cross';
    }

    const apps = await G8Schema.apply(ctxOf(state));
    const app = appAt(apps, 2, 2);
    expect(app).toBeDefined();
    expect(app!.params).toMatchObject({ unitKind: 'row', areaId: 3, neededStars: 2, candidateCount: 0 });
    expect(app!.deductions[0]).toEqual({ cell: 22, type: 'forceEmpty' });

    expect(claimsText(app!, state)).toBe(
      'A star at R3C3 would leave row 4 with 0 cells for the 2 stars it still needs, ' +
      'so R3C3 must be a cross.',
    );
    expect(reasonOf(app!)).toEqual({
      kind: 'wouldStarve',
      cell: 22,
      unit: { kind: 'row', index: 3 },
      needed: 2,
      viable: [],
    });

    const narrative = buildSchemaNarrative(app!, state);
    expect(narrative.baseHighlights?.cells).toEqual([{ row: 2, col: 2 }]);
    expect(narrative.baseHighlights?.rows).toEqual([3]);
  });

  it('declines when crossing the cell would leave a unit at exact fill', async () => {
    // Same board: (3,2) and (3,3) are exactly two cells for row 3's two stars.
    // Crossing one of them is E1/G2's answer, not this schema's.
    const state = createEmptyPuzzleState(createEmptyPuzzleDef());
    for (let col = 0; col < 10; col += 1) {
      if (col !== 2 && col !== 3) state.cells[3][col] = 'cross';
    }

    const apps = await G8Schema.apply(ctxOf(state));
    expect(appAt(apps, 3, 2)).toBeUndefined();
    expect(appAt(apps, 3, 3)).toBeUndefined();
  });

  it('does not fire on an empty board', async () => {
    const state = createEmptyPuzzleState(createEmptyPuzzleDef());
    expect(await G8Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('does not fire while every unit still has slack', async () => {
    // One star on the default board: no unit is close enough to its quota for a
    // hypothetical star to close it off.
    const state = createEmptyPuzzleState(createEmptyPuzzleDef());
    state.cells[0][0] = 'star';
    expect(await G8Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('only crosses cells that are still empty', async () => {
    const state = exampleBoardAfterTwoSteps();
    for (const app of await G8Schema.apply(ctxOf(state))) {
      const deduction = app.deductions[0];
      if ('kind' in deduction) continue;
      expect(deduction.type).toBe('forceEmpty');
      const row = Math.floor(deduction.cell / 10);
      const col = deduction.cell % 10;
      expect(state.cells[row][col]).toBe('empty');
    }
  });

  it('is registered at tier 2, after G6', () => {
    initSchemas();
    const schema = getSchema('G8_pressuredExclusion');
    expect(schema).toBeDefined();
    expect(schema!.tier).toBe(2);
    expect(schema!.priority).toBe(10);

    const ids = getAllSchemas().map((registered) => registered.id);
    expect(ids.indexOf('G8_pressuredExclusion')).toBeGreaterThan(ids.indexOf('G6_overcount'));
  });
});
