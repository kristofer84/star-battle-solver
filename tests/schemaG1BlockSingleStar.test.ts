import { describe, expect, it } from 'vitest';
import { G1Schema } from '../src/logic/schemas/schemas/G1_blockSingleStar';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderExplanation } from '../src/logic/schemas/explanations/templates';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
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

    const ctx = { state: puzzleStateToBoardState(state) };
    expect(renderExplanation(app.explanation, ctx)).toEqual([
      'A 2×2 block holds at most one star. R1C1 to R2C2 already has one, so R1C2, R2C1 and R2C2 cannot be stars.',
    ]);

    // The whole window is highlighted, not just the result cell.
    const narrative = buildSchemaNarrative(app, state);
    expect(narrative.baseHighlights?.cells).toHaveLength(4);
  });

  it('stars the last open cell of a 2×2 that must hold a region star', async () => {
    const state = stateFromRows(exampleDef, EXAMPLE_ROWS);

    const apps = await G1Schema.apply({ state: puzzleStateToBoardState(state) });

    // Window rows 2–3, columns 2–3 (0-based) → top-left cell 22.
    const app = blockApp(apps, 22);
    expect(app).toBeDefined();
    expect(app!.params.case).toBe('forcedStar');
    expect(app!.deductions).toEqual([{ cell: 23, type: 'forceStar' }]);

    const ctx = { state: puzzleStateToBoardState(state) };
    const lines = renderExplanation(app!.explanation, ctx);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('R3C3 to R4C4');
    expect(lines[0]).toContain('R3C4 is the only cell still open there, so R3C4 is a star');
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
