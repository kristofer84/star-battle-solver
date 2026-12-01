import { describe, expect, it } from 'vitest';
import { G1Schema } from '../src/logic/schemas/schemas/G1_blockSingleStar';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import type { CellClaim } from '../src/logic/schemas/explanation/claims';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleDef, PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';

const SIZE = 10;

/** Published example board (tests/testExampleBoard.test.ts). */
const EXAMPLE_REGIONS = [
  [10, 10, 10, 1, 1, 1, 2, 2, 3, 3],
  [10, 10, 10, 1, 1, 1, 2, 2, 3, 3],
  [4, 4, 10, 10, 1, 2, 2, 2, 2, 3],
  [4, 10, 10, 10, 1, 2, 2, 3, 2, 3],
  [4, 10, 5, 10, 1, 7, 7, 3, 3, 3],
  [4, 10, 5, 1, 1, 7, 3, 3, 9, 3],
  [4, 5, 5, 5, 1, 7, 3, 8, 9, 3],
  [4, 4, 5, 5, 5, 5, 5, 8, 9, 9],
  [4, 4, 6, 6, 6, 5, 5, 8, 9, 9],
  [6, 6, 6, 5, 5, 5, 5, 8, 9, 9],
];

function stateFromRows(def: PuzzleDef, rows: string[]): PuzzleState {
  const state = createEmptyPuzzleState(def);
  rows.forEach((row, r) => {
    [...row].forEach((ch, c) => {
      if (ch === 's') state.cells[r][c] = 'star';
      else if (ch === 'x') state.cells[r][c] = 'cross';
    });
  });
  return state;
}

const exampleDef: PuzzleDef = { size: SIZE, starsPerUnit: 2, regions: EXAMPLE_REGIONS };

/**
 * Example-board state reached after 47 cheap/user hints during a real solve.
 * The 2×2 at rows 3–4, columns 3–4 (1-based) is inside region 10 with three
 * crosses, and every region-10 placement uses one of those four cells.
 */
const EXAMPLE_ROWS = [
  'x.x..xsx.x',
  'x.xx.xxx.x',
  'xxx....xxx',
  'sxxxxxxxxs',
  'xxxx...xxx',
  'xxsxxxxxsx',
  'sxxxxsxxxx',
  'xxsxxxxsxx',
  'xxx..xxxxs',
  'xsxxxxxsxx',
];

function blockApp(apps: SchemaApplication[], topLeft: number): SchemaApplication | undefined {
  return apps.find((app) => app.params.topLeft === topLeft);
}

/** The claims of an application, asserted to exist so a missing one fails loudly. */
function claimsOf(app: SchemaApplication): CellClaim[] {
  expect(app.claims, `${app.params.case} carries claims`).toBeDefined();
  return app.claims!;
}

describe('G1_blockSingleStar', () => {
  it('crosses the other cells of a 2×2 that already holds a star', async () => {
    const def = createEmptyPuzzleDef();
    const state = createEmptyPuzzleState(def);
    state.cells[0][0] = 'star';

    const apps = await G1Schema.apply({ state: puzzleStateToBoardState(state) });

    // Only the window at A1..B2 holds a star, so it is the only application.
    expect(apps).toHaveLength(1);
    const app = apps[0];
    expect(app.schemaId).toBe('G1_blockSingleStar');
    expect(app.params.case).toBe('forcedEmpty');
    expect(app.deductions).toEqual([
      { cell: 1, type: 'forceEmpty' },
      { cell: 10, type: 'forceEmpty' },
      { cell: 11, type: 'forceEmpty' },
    ]);

    const board = puzzleStateToBoardState(state);
    // One claim per cross, all naming the same window and the same ruled-out set,
    // so the sentence renders once.
    expect(renderClaims(claimsOf(app), board)).toBe(
      'The 2×2 window R1C1 to R2C2 already holds its star, and a window holds at most one star, ' +
      'so R1C2, R2C1 and R2C2 must all be crosses.',
    );

    // The window rule as a typed reason: the four cells of the window, the star
    // count it read and the cells it rules out.
    const [first] = claimsOf(app);
    expect(first.reason).toEqual({
      kind: 'blockStar',
      window: [0, 1, 10, 11],
      placedStars: 1,
      cells: [1, 10, 11],
    });

    // The narrative highlights the cells the claims name.
    const narrative = buildSchemaNarrative(app, state);
    expect(narrative.baseHighlights?.cells).toEqual([
      { row: 0, col: 1 },
      { row: 1, col: 0 },
      { row: 1, col: 1 },
    ]);
  });

  it('stars the last open cell of a 2×2 that must hold a region star', async () => {
    const state = stateFromRows(exampleDef, EXAMPLE_ROWS);

    const apps = await G1Schema.apply({ state: puzzleStateToBoardState(state) });

    // Window rows 2–3, columns 2–3 (0-based) → top-left cell 22.
    const app = blockApp(apps, 22);
    expect(app).toBeDefined();
    expect(app!.params.case).toBe('forcedStar');
    expect(app!.deductions).toEqual([{ cell: 23, type: 'forceStar' }]);

    const board = puzzleStateToBoardState(state);
    expect(renderClaims(claimsOf(app!), board)).toBe(
      // "its other 3 cells": the count is the one the rule read, in the numeral
      // form the rest of the hint text uses.
      'If R3C4 were a cross, the position dies: the 2×2 window R3C3 to R4C4 has to hold one of region 10\'s stars ' +
      'and its other 3 cells are already crosses. So R3C4 must be a star.',
    );

    // The pigeonhole is a case split: the star claim is the assumption that the
    // cell is a cross, and that assumption is what dies.
    const [claim] = claimsOf(app!);
    expect(claim.reason.kind).toBe('exhaustedCase');
    if (claim.reason.kind === 'exhaustedCase') {
      expect(claim.reason.assumption).toEqual({ cell: 23, value: 'cross' });
      // The window, the region and the number of cells already crossed: the
      // renderer writes the clause from these.
      expect(claim.reason.contradiction).toEqual({
        kind: 'blockHoldsRegionStar',
        block: [22, 23, 32, 33],
        region: 10,
        crosses: 3,
      });
    }
  });

  it('does not fire when the same 2×2 still has more than one open cell', async () => {
    // Un-cross C3 (2,2): the window now has two empty cells, so nothing is forced.
    const patched = EXAMPLE_ROWS.slice();
    patched[2] = 'xx.....xxx';

    const state = stateFromRows(exampleDef, patched);
    expect(state.cells[2][2]).toBe('empty');
    expect(state.cells[2][3]).toBe('empty');

    const apps = await G1Schema.apply({ state: puzzleStateToBoardState(state) });
    expect(blockApp(apps, 22)).toBeUndefined();
    const starsAt23 = apps.flatMap((app) =>
      app.deductions.filter((d) => !('kind' in d) && d.cell === 23),
    );
    expect(starsAt23).toEqual([]);
  });

  it('does not fire on an empty board', async () => {
    const state = createEmptyPuzzleState(exampleDef);
    const apps = await G1Schema.apply({ state: puzzleStateToBoardState(state) });
    expect(apps).toEqual([]);
  });
});
