import { describe, expect, it } from 'vitest';
import { G25Schema } from '../src/logic/schemas/schemas/G25_fish';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';
import { getAllSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';
import { TEST_REGIONS } from './testBoard';

const ctxOf = (state: PuzzleState) => ({
  state: puzzleStateToBoardState(state),
  puzzleState: state,
});

function newState(): PuzzleState {
  const def = createEmptyPuzzleDef();
  def.regions = TEST_REGIONS.map((row) => [...row]);
  return createEmptyPuzzleState(def);
}

function setCells(state: PuzzleState, stars: [number, number][], crosses: [number, number][]): void {
  for (const [row, col] of stars) state.cells[row][col] = 'star';
  for (const [row, col] of crosses) state.cells[row][col] = 'cross';
}

/**
 * Rows 2 and 5 each hold one star and keep their last cell only in columns 3
 * and 7, while columns 3 and 7 each hold one star: an X-Wing with rows as base
 * units. The eliminations are the still-empty cells of those two columns outside
 * the two base rows.
 */
function rowFishState(): PuzzleState {
  const state = newState();
  setCells(
    state,
    [[0, 3], [0, 7], [2, 0], [5, 1]],
    [
      [2, 1], [2, 2], [2, 4], [2, 5], [2, 6], [2, 8], [2, 9],
      [5, 0], [5, 2], [5, 4], [5, 5], [5, 6], [5, 8], [5, 9],
    ],
  );
  return state;
}

/**
 * The same pattern with columns 1 and 6 as base units and rows 4 and 8 as cover
 * units. The stars at (3,3) and (7,3) shadow cells of the two cover rows without
 * touching the columns the fish uses, so those cells are empty but cannot hold a
 * star, and they are what the eliminations land on.
 */
function columnFishState(): PuzzleState {
  const state = newState();
  setCells(
    state,
    [[0, 1], [0, 6], [3, 3], [4, 9], [7, 3], [8, 9]],
    [
      [1, 1], [2, 1], [3, 1], [5, 1], [6, 1], [7, 1], [9, 1],
      [1, 6], [2, 6], [3, 6], [5, 6], [6, 6], [7, 6], [9, 6],
      [4, 0], [4, 2], [4, 5], [4, 7], [4, 8],
      [8, 0], [8, 2], [8, 5], [8, 7], [8, 8],
    ],
  );
  return state;
}

function crossesOf(app: SchemaApplication): number[] {
  return app.deductions
    .filter((deduction): deduction is { cell: number; type: 'forceStar' | 'forceEmpty' } => !('kind' in deduction))
    .filter((deduction) => deduction.type === 'forceEmpty')
    .map((deduction) => deduction.cell)
    .sort((left, right) => left - right);
}

describe('G25_fish', () => {
  it('crosses the rest of the cover columns when rows carry the fish', async () => {
    const state = rowFishState();
    const apps = await G25Schema.apply(ctxOf(state));

    expect(apps).toHaveLength(1);
    const app = apps[0];
    expect(app.params.fishName).toBe('X-Wing');
    expect(app.params.baseType).toBe('row');
    expect(app.params.baseUnits).toEqual([2, 5]);
    expect(app.params.coverUnits).toEqual([3, 7]);
    expect(app.params.remaining).toBe(2);
    expect(app.params.possibleCells).toEqual([23, 27, 53, 57]);

    // Every empty cell of columns 3 and 7 that is not in row 2 or row 5.
    expect(crossesOf(app)).toEqual([13, 17, 33, 37, 43, 47, 63, 67, 73, 77, 83, 87, 93, 97]);

    // The pattern is stated as an exact set: the base units' two remaining stars
    // live in those four cells and nowhere else.
    expect(app.deductions[0]).toEqual({
      kind: 'exclusive-set',
      cells: [23, 27, 53, 57],
      starsRequired: 2,
    });

    // The fish as a typed reason: its size, the base units it read, the cover
    // units that hold the stars and how many stars are still to place.
    expect(app.claims?.every((claim) => claim.reason.kind === 'fish')).toBe(true);
    expect(app.claims?.[0].reason).toEqual({
      kind: 'fish',
      size: 2,
      baseUnits: [{ kind: 'row', index: 2 }, { kind: 'row', index: 5 }],
      coverUnits: [{ kind: 'column', index: 3 }, { kind: 'column', index: 7 }],
      remaining: 2,
      cells: [13],
    });
    const expected = [
      [2, 4], [2, 8], [4, 4], [4, 8], [5, 4], [5, 8], [7, 4], [7, 8],
      [8, 4], [8, 8], [9, 4], [9, 8], [10, 4], [10, 8],
    ]
      .map(([row, col]) =>
        'X-Wing on rows 3 and 6: its 2 remaining stars fit only in columns 4 and 8. '
        + 'No other cell of columns 4 and 8 can then hold a star, '
        + `so R${row}C${col} must be a cross.`)
      .join(' ');
    expect(buildSchemaNarrative(app!, state).baseExplanation).toBe(expected);
  });

  it('reads the same pattern with columns as base units', async () => {
    const state = columnFishState();
    const apps = await G25Schema.apply(ctxOf(state));

    expect(apps).toHaveLength(1);
    const app = apps[0];
    expect(app.params.baseType).toBe('column');
    expect(app.params.baseUnits).toEqual([1, 6]);
    expect(app.params.coverUnits).toEqual([4, 8]);
    expect(crossesOf(app)).toEqual([43, 44, 83, 84]);

    const expected = [[5, 4], [5, 5], [9, 4], [9, 5]]
      .map(([row, col]) =>
        'X-Wing on columns 2 and 7: its 2 remaining stars fit only in rows 5 and 9. '
        + 'No other cell of rows 5 and 9 can then hold a star, '
        + `so R${row}C${col} must be a cross.`)
      .join(' ');
    expect(buildSchemaNarrative(app!, state).baseExplanation).toBe(expected);
  });

  it('says nothing when no unit confines its stars', async () => {
    const state = newState();
    setCells(state, [[0, 0], [0, 5], [1, 2], [1, 7], [2, 4], [2, 9]], []);
    expect(await G25Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('says nothing on a board that is already marked everywhere', async () => {
    const state = newState();
    for (let row = 0; row < 10; row += 1) {
      for (let col = 0; col < 10; col += 1) {
        state.cells[row][col] = col === row || col === (row + 5) % 10 ? 'star' : 'cross';
      }
    }
    expect(await G25Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('says nothing when two rows spread over four columns', async () => {
    // Not a fish: two base rows using four cover columns.
    const state = newState();
    setCells(
      state,
      [[2, 0], [5, 0]],
      [
        [2, 2], [2, 4], [2, 6], [2, 8], [2, 9],
        [5, 2], [5, 4], [5, 6], [5, 8], [5, 9],
      ],
    );
    expect(await G25Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('scans a bounded space, not a search: the open board finishes', async () => {
    // 2 base types x fish sizes 2..4 x C(10, k) subsets, and nothing else. The
    // empty board is the worst case for that enumeration, and it must return
    // without a budget of its own (the measured cost is in the port report).
    const apps = await G25Schema.apply(ctxOf(newState()));
    expect(apps).toEqual([]);
  });

  it('is registered at tier 3, right after G24', () => {
    initSchemas();
    const schema = getSchema('G25_fish');
    expect(schema).toBeDefined();
    expect(schema!.tier).toBe(3);
    expect(schema!.priority).toBe(25);

    const ids = getAllSchemas().map((registered) => registered.id);
    expect(ids.indexOf('G25_fish')).toBeGreaterThan(ids.indexOf('G24_pressuredTs'));
  });
});
