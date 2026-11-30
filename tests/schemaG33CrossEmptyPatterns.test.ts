import { describe, expect, it } from 'vitest';
import { G33Schema } from '../src/logic/schemas/schemas/G33_crossEmptyPatterns';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderClaims } from '../src/logic/schemas/explanation/render';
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

    // The pattern's counts, the cells it reads and the ones it crosses are all
    // in the reason, so the rendered sentence still states each of them.
    expect(app.claims).toHaveLength(4);
    for (const claim of app.claims!) {
      expect(claim.value).toBe('cross');
      expect(claim.reason).toMatchObject({
        kind: 'linePattern',
        pattern: 'fiveAdjacent',
        unit: { kind: 'row', index: 5 },
        emptyCells: [55, 56, 57, 58, 59],
        focus: [56, 58],
        crosses: 5,
        stars: 2,
      });
    }
    expect(renderClaims(app.claims!, ctxOf(state).state)).toEqual(
      'row 6 has 5 crosses and 5 adjacent empty cells (R6C6, R6C7, R6C8, R6C9 and R6C10), so its 2 stars sit at the 2nd and 4th of them (R6C7 and R6C9) and the cells vertically adjacent to those two are crosses: R5C7, R7C7, R5C9 and R7C9 must all be crosses.',
    );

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
    expect(apps[0].claims).toHaveLength(4);
    expect(renderClaims(apps[0].claims!, ctxOf(state).state)).toEqual(
      'column 6 has 5 crosses and 5 adjacent empty cells (R6C6, R7C6, R8C6, R9C6 and R10C6), so its 2 stars sit at the 2nd and 4th of them (R7C6 and R9C6) and the cells horizontally adjacent to those two are crosses: R7C5, R7C7, R9C5 and R9C7 must all be crosses.',
    );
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
    expect(renderClaims(apps[0].claims!, ctxOf(state).state)).toEqual(
      'row 6 has 5 crosses and 5 empty cells split 2+3 (R6C1, R6C2, R6C5, R6C6 and R6C7), so its 2 stars include the middle of the group of 3, R6C6, and the cells vertically adjacent to it are crosses: R5C6 and R7C6 must both be crosses.',
    );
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
    expect(renderClaims(apps[0].claims!, ctxOf(state).state)).toEqual(
      'row 4 has 6 crosses and 4 empty cells split 2+2 (R4C3, R4C4, R4C7 and R4C8), so each pair holds one star and the cells vertically adjacent to either pair are crosses: R3C3, R5C3, R3C4, R5C4, R3C7, R5C7, R3C8 and R5C8 must all be crosses.',
    );
  });

  it('stars the lone empty of a 1+2 split, then crosses beside the pair', async () => {
    // Row 7: crosses in 0-6, empties at 7, 8, 9 — the lone cell first.
    const state = board(crossesIn(7, [0, 1, 2, 3, 4, 5, 6]));

    const apps = await G33Schema.apply(ctxOf(state));
    expect(apps).toHaveLength(2);
    expect(apps[0].params).toMatchObject({ case: 'oneThenTwoStar', focusCells: [77] });
    expect(apps[0].deductions).toEqual([{ cell: 77, type: 'forceStar' }]);
    expect(renderClaims(apps[0].claims!, ctxOf(state).state)).toEqual(
      'row 8 has 7 crosses and 3 empty cells split 1+2 (R8C8, R8C9 and R8C10), so its 2 stars include the lone empty cell and R8C8 must be a star.',
    );

    expect(apps[1].params).toMatchObject({ case: 'oneThenTwoCross', focusCells: [78, 79] });
    expect(cellsOf(apps[1])).toEqual([68, 88, 69, 89]);
    expect(renderClaims(apps[1].claims!, ctxOf(state).state)).toEqual(
      'row 8 has 7 crosses and 3 empty cells split 1+2 (R8C8, R8C9 and R8C10), so one star is the lone empty cell and the other is in the pair (R8C9 and R8C10), and the cells vertically adjacent to the pair are crosses: R7C9, R9C9, R7C10 and R9C10 must all be crosses.',
    );
  });

  it('drops the star of a 1+2 split when the lone cell cannot hold one', async () => {
    // Same row, but the lone cell R8C8 touches a star, so only the pair's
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
    expect(renderClaims(apps[0].claims!, ctxOf(state).state)).toEqual(
      'row 3 has 1 star, 6 crosses and 3 contiguous empty cells (R3C7, R3C8 and R3C9); its last star must be at R3C8, so the cells vertically adjacent to it are crosses: R2C8 and R4C8 must both be crosses.',
    );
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
