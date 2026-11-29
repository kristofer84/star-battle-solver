import { describe, expect, it } from 'vitest';
import { G33Schema } from '../src/logic/schemas/schemas/G33_crossEmptyPatterns';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderExplanation } from '../src/logic/schemas/explanations/templates';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';

/** Region id = column index, so no other rule of this schema sees a quota. */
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

const crossesIn = (row: number, cols: number[]): Array<[number, number, 'cross']> =>
  cols.map((col) => [row, col, 'cross'] as [number, number, 'cross']);

// The cases below are the deleted tests/crossEmptyPatterns.test.ts, expressed
// against the schema: one test per pattern, with the exact cells and sentence.
describe('G33_crossEmptyPatterns', () => {
  it('pins the stars to the 2nd and 4th of five adjacent empties in a row', async () => {
    // Row 5: crosses in columns 0-4, five adjacent empties in 5-9.
    const state = board(crossesIn(5, [0, 1, 2, 3, 4]));

    const apps = await G33Schema.apply(ctxOf(state));
    expect(apps).toHaveLength(1);
    const app = apps[0];
    expect(app.schemaId).toBe('G33_crossEmptyPatterns');
    expect(app.params).toMatchObject({
      case: 'fiveAdjacent',
      unitKind: 'row',
      areaId: 5,
      emptyCells: [55, 56, 57, 58, 59],
      focusCells: [56, 58],
    });
    // Vertically adjacent to F7 and F9, in that order.
    expect(cellsOf(app)).toEqual([46, 66, 48, 68]);

    expect(renderExplanation(app.explanation, ctxOf(state))).toEqual([
      'Row 6 has 5 crosses and 5 adjacent empty cells (F6, F7, F8, F9 and F10), so its 2 stars sit at the 2nd and 4th of them (F7 and F9) and the cells vertically adjacent to those two are crosses: E7, G7, E9 and G9 must be crosses.',
    ]);

    const narrative = buildSchemaNarrative(app, state);
    expect(narrative.baseHighlights?.rows).toEqual([5]);
    expect(narrative.baseHighlights?.cells).toContainEqual({ row: 4, col: 6 });
  });

  it('reads the same pattern on a column, projecting horizontally', async () => {
    // Column 5: crosses in rows 0-4, five adjacent empties in 5-9.
    const state = board([0, 1, 2, 3, 4].map((row) => [row, 5, 'cross'] as [number, number, 'cross']));

    const apps = await G33Schema.apply(ctxOf(state));
    expect(apps).toHaveLength(1);
    expect(apps[0].params).toMatchObject({ case: 'fiveAdjacent', unitKind: 'column', areaId: 5 });
    expect(cellsOf(apps[0])).toEqual([64, 66, 84, 86]);
    expect(renderExplanation(apps[0].explanation, ctxOf(state))).toEqual([
      'Column 6 has 5 crosses and 5 adjacent empty cells (F6, G6, H6, I6 and J6), so its 2 stars sit at the 2nd and 4th of them (G6 and I6) and the cells horizontally adjacent to those two are crosses: G5, G7, I5 and I7 must be crosses.',
    ]);
  });

  it('takes the middle of the group of three in a 2+3 split', async () => {
    // Row 5: empties at 0,1 and 4,5,6, crosses at 2,3,7,8,9.
    const state = board(crossesIn(5, [2, 3, 7, 8, 9]));

    const apps = await G33Schema.apply(ctxOf(state));
    expect(apps).toHaveLength(1);
    expect(apps[0].params).toMatchObject({
      case: 'fiveSplit',
      unitKind: 'row',
      emptyCells: [50, 51, 54, 55, 56],
      focusCells: [55],
    });
    expect(cellsOf(apps[0])).toEqual([45, 65]);
    expect(renderExplanation(apps[0].explanation, ctxOf(state))).toEqual([
      'Row 6 has 5 crosses and 5 empty cells split 2+3 (F1, F2, F5, F6 and F7), so its 2 stars include the middle of the group of 3, F6, and the cells vertically adjacent to it are crosses: E6 and G6 must be crosses.',
    ]);
  });

  it('crosses beside both pairs of a 2+2 split of four empties', async () => {
    // Row 3: crosses at 0,1,4,5,8,9; empties at 2,3 and 6,7.
    const state = board(crossesIn(3, [0, 1, 4, 5, 8, 9]));

    const apps = await G33Schema.apply(ctxOf(state));
    expect(apps).toHaveLength(1);
    expect(apps[0].params).toMatchObject({
      case: 'fourPairs',
      unitKind: 'row',
      emptyCells: [32, 33, 36, 37],
    });
    expect(cellsOf(apps[0])).toEqual([22, 42, 23, 43, 26, 46, 27, 47]);
    expect(renderExplanation(apps[0].explanation, ctxOf(state))).toEqual([
      'Row 4 has 6 crosses and 4 empty cells split 2+2 (D3, D4, D7 and D8), so each pair holds one star and the cells vertically adjacent to either pair are crosses: C3, E3, C4, E4, C7, E7, C8 and E8 must be crosses.',
    ]);
  });

  it('stars the lone empty of a 1+2 split, then crosses beside the pair', async () => {
    // Row 7: crosses in 0-6, empties at 7, 8, 9 — the lone cell first.
    const state = board(crossesIn(7, [0, 1, 2, 3, 4, 5, 6]));

    const apps = await G33Schema.apply(ctxOf(state));
    expect(apps).toHaveLength(2);
    expect(apps[0].params).toMatchObject({ case: 'oneThenTwoStar', focusCells: [77] });
    expect(apps[0].deductions).toEqual([{ cell: 77, type: 'forceStar' }]);
    expect(renderExplanation(apps[0].explanation, ctxOf(state))).toEqual([
      'Row 8 has 7 crosses and 3 empty cells split 1+2 (H8, H9 and H10), so its 2 stars include the lone empty cell and H8 must be a star.',
    ]);

    expect(apps[1].params).toMatchObject({ case: 'oneThenTwoCross', focusCells: [78, 79] });
    expect(cellsOf(apps[1])).toEqual([68, 88, 69, 89]);
    expect(renderExplanation(apps[1].explanation, ctxOf(state))).toEqual([
      'Row 8 has 7 crosses and 3 empty cells split 1+2 (H8, H9 and H10), so one star is the lone empty cell and the other is in the pair (H9 and H10), and the cells vertically adjacent to the pair are crosses: G9, I9, G10 and I10 must be crosses.',
    ]);
  });

  it('drops the star of a 1+2 split when the lone cell cannot hold one', async () => {
    // Same row, but the lone cell H8 touches a star, so only the pair's
    // neighbours are left to state (the deleted hint's fallback branch).
    const state = board([
      ...crossesIn(7, [0, 1, 2, 3, 4, 5, 6]),
      [6, 7, 'star'],
    ]);

    const apps = await G33Schema.apply(ctxOf(state));
    expect(apps.map((app) => app.params.case)).toEqual(['oneThenTwoCross']);
  });

  it('crosses beside the middle of three contiguous empties when one star is placed', async () => {
    // Row 2: star at 0, crosses at 1-5 and 9, empties at 6,7,8.
    const state = board([
      [2, 0, 'star'],
      ...crossesIn(2, [1, 2, 3, 4, 5, 9]),
    ]);

    const apps = await G33Schema.apply(ctxOf(state));
    expect(apps).toHaveLength(1);
    expect(apps[0].params).toMatchObject({
      case: 'threeWithStar',
      unitKind: 'row',
      emptyCells: [26, 27, 28],
      focusCells: [27],
    });
    expect(cellsOf(apps[0])).toEqual([17, 37]);
    expect(renderExplanation(apps[0].explanation, ctxOf(state))).toEqual([
      'Row 3 has 1 star, 6 crosses and 3 contiguous empty cells (C7, C8 and C9); its last star must be at C8, so the cells vertically adjacent to it are crosses: B8 and D8 must be crosses.',
    ]);
  });

  it('says nothing on an empty board', async () => {
    expect(await G33Schema.apply(ctxOf(createEmptyPuzzleState(createEmptyPuzzleDef())))).toEqual([]);
  });

  it('says nothing when five empties are neither adjacent nor splittable 2+3', async () => {
    // Crosses at 1,3,5,7,9 leave empties at 0,2,4,6,8: no two of them adjacent.
    const state = board(crossesIn(5, [1, 3, 5, 7, 9]));
    expect(await G33Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('does not fire without a PuzzleState to read', async () => {
    const state = board(crossesIn(5, [0, 1, 2, 3, 4]));
    expect(await G33Schema.apply({ state: puzzleStateToBoardState(state) })).toEqual([]);
  });
});
