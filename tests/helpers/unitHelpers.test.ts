import { describe, expect, it } from 'vitest';
import type { Coords } from '../../src/types/puzzle';
import { createEmptyPuzzleState } from '../../src/types/puzzle';
import type { PuzzleDef } from '../../src/types/puzzle';
import {
  cloneState,
  countStars,
  emptyCells,
  isAdjacent,
  nextHintId,
  remainingStars,
} from '../../src/logic/helpers';
import type { BoardState, CellId } from '../../src/logic/schemas/model/types';
import { CellState } from '../../src/logic/schemas/model/types';
import {
  countStarsInUnit,
  emptyCellsInUnit,
  remainingStarsInUnit,
} from '../../src/logic/schemas/helpers/units';
import { joinWithAnd } from '../../src/logic/schemas/explanations/phrasing';

/**
 * The shared unit helpers, both board models. These exist so the solver has one
 * star counter, one adjacency predicate, one board clone and one hint-id source;
 * the edge cases below are the ones the hand-written copies got wrong
 * (`CellState.Empty` read as "undecided", same cell counted as adjacent, a unit
 * over quota clamped to 0 before the caller could see the contradiction).
 */

const REGIONS_4 = [
  [0, 0, 1, 1],
  [0, 0, 1, 1],
  [2, 2, 3, 3],
  [2, 2, 3, 3],
];

const def4: PuzzleDef = { size: 4, starsPerUnit: 1, regions: REGIONS_4 };

/** A 4x4 board with the given cell values, addressed as "row,col". */
function board4(stars: string[] = [], crosses: string[] = []): {
  state: ReturnType<typeof createEmptyPuzzleState>;
  cells: Coords[];
} {
  const state = createEmptyPuzzleState(def4);
  for (const key of stars) {
    const [row, col] = key.split(',').map(Number);
    state.cells[row][col] = 'star';
  }
  for (const key of crosses) {
    const [row, col] = key.split(',').map(Number);
    state.cells[row][col] = 'cross';
  }
  const cells: Coords[] = [];
  for (let row = 0; row < def4.size; row += 1) {
    for (let col = 0; col < def4.size; col += 1) cells.push({ row, col });
  }
  return { state, cells };
}

/** CellId model board of the same shape, built by hand (no caches involved). */
function boardState4(values: Record<CellId, CellState>): BoardState {
  const cellStates: CellState[] = new Array(16).fill(CellState.Unknown);
  for (const [cellId, value] of Object.entries(values)) cellStates[Number(cellId)] = value;
  const id = (row: number, col: number) => row * 4 + col;
  const row = (r: number): CellId[] => [0, 1, 2, 3].map((c) => id(r, c));
  const col = (c: number): CellId[] => [0, 1, 2, 3].map((r) => id(r, c));
  return {
    size: 4,
    starsPerLine: 1,
    starsPerRegion: 1,
    cellStates,
    regions: [
      { id: 0, cells: [id(0, 0), id(0, 1), id(1, 0), id(1, 1)], starsRequired: 1 },
      { id: 1, cells: [id(0, 2), id(0, 3), id(1, 2), id(1, 3)], starsRequired: 1 },
      { id: 2, cells: [id(2, 0), id(2, 1), id(3, 0), id(3, 1)], starsRequired: 1 },
      { id: 3, cells: [id(2, 2), id(2, 3), id(3, 2), id(3, 3)], starsRequired: 1 },
    ],
    rows: [0, 1, 2, 3].map((r) => ({ type: 'row' as const, rowIndex: r, cells: row(r), starsRequired: 1 })),
    cols: [0, 1, 2, 3].map((c) => ({ type: 'column' as const, colIndex: c, cells: col(c), starsRequired: 1 })),
    blocks2x2: [],
  };
}

describe('remainingStars', () => {
  it('returns the quota when nothing is placed', () => {
    expect(remainingStars(2, 0)).toBe(2);
  });

  it('returns 0 when the unit is at quota', () => {
    expect(remainingStars(2, 2)).toBe(0);
  });

  it('returns a negative number when the unit is over quota, so the caller can see the contradiction', () => {
    expect(remainingStars(2, 3)).toBe(-1);
  });

  it('handles a unit with no stars required', () => {
    expect(remainingStars(0, 0)).toBe(0);
  });
});

describe('isAdjacent', () => {
  const at = (row: number, col: number): Coords => ({ row, col });

  it('is false for a cell with itself', () => {
    expect(isAdjacent(at(2, 2), at(2, 2))).toBe(false);
  });

  it('is true for the four orthogonal neighbours', () => {
    expect(isAdjacent(at(2, 2), at(1, 2))).toBe(true);
    expect(isAdjacent(at(2, 2), at(3, 2))).toBe(true);
    expect(isAdjacent(at(2, 2), at(2, 1))).toBe(true);
    expect(isAdjacent(at(2, 2), at(2, 3))).toBe(true);
  });

  it('is true on the diagonals', () => {
    expect(isAdjacent(at(2, 2), at(1, 1))).toBe(true);
    expect(isAdjacent(at(2, 2), at(3, 4 - 1))).toBe(true);
  });

  it('is symmetric', () => {
    expect(isAdjacent(at(0, 0), at(1, 1))).toBe(isAdjacent(at(1, 1), at(0, 0)));
  });

  it('is false two cells apart in any single direction', () => {
    expect(isAdjacent(at(2, 2), at(2, 4))).toBe(false);
    expect(isAdjacent(at(2, 2), at(4, 2))).toBe(false);
    expect(isAdjacent(at(2, 2), at(4, 4))).toBe(false);
  });

  it('works on all four borders', () => {
    // top-left corner
    expect(isAdjacent(at(0, 0), at(0, 1))).toBe(true);
    expect(isAdjacent(at(0, 0), at(1, 0))).toBe(true);
    expect(isAdjacent(at(0, 0), at(1, 1))).toBe(true);
    // top-right corner
    expect(isAdjacent(at(0, 9), at(0, 8))).toBe(true);
    expect(isAdjacent(at(0, 9), at(1, 9))).toBe(true);
    // bottom-left corner
    expect(isAdjacent(at(9, 0), at(8, 0))).toBe(true);
    expect(isAdjacent(at(9, 0), at(9, 1))).toBe(true);
    // bottom-right corner
    expect(isAdjacent(at(9, 9), at(9, 8))).toBe(true);
    expect(isAdjacent(at(9, 9), at(8, 9))).toBe(true);
    // edge, not corner
    expect(isAdjacent(at(0, 5), at(1, 5))).toBe(true);
    expect(isAdjacent(at(5, 0), at(5, 1))).toBe(true);
    // across a border: no wraparound from column 0 to column 9
    expect(isAdjacent(at(0, 0), at(0, 9))).toBe(false);
    expect(isAdjacent(at(5, 9), at(4, 0))).toBe(false);
  });
});

describe('cloneState', () => {
  it('copies every cell and keeps the def by reference', () => {
    const { state } = board4(['1,1'], ['3,3']);
    const copy = cloneState(state);

    expect(copy.cells).toEqual(state.cells);
    expect(copy.cells).not.toBe(state.cells);
    expect(copy.def).toBe(state.def);
    expect(copy.def.regions).toBe(state.def.regions);
  });

  it('gives each row its own array, so writes do not leak back', () => {
    const { state } = board4();
    const copy = cloneState(state);

    copy.cells[2][3] = 'star';
    copy.cells[0] = ['cross', 'cross', 'cross', 'cross'];

    expect(state.cells[2][3]).toBe('empty');
    expect(state.cells[0]).toEqual(['empty', 'empty', 'empty', 'empty']);
  });

  it('clones an empty board without inventing cells', () => {
    const { state } = board4();
    const copy = cloneState(state);
    expect(copy.cells.flat().every((cell) => cell === 'empty')).toBe(true);
    expect(copy.cells).toHaveLength(4);
    expect(copy.cells[0]).toHaveLength(4);
  });
});

describe('nextHintId', () => {
  it('keeps the prefix and increments one shared counter', () => {
    const first = nextHintId('test-a');
    const second = nextHintId('test-b');
    const third = nextHintId('test-a');

    expect(first).toMatch(/^test-a-\d+$/);
    expect(second).toMatch(/^test-b-\d+$/);
    expect(Number(second.split('-').pop())).toBe(Number(first.split('-').pop()) + 1);
    expect(Number(third.split('-').pop())).toBe(Number(second.split('-').pop()) + 1);
  });

  it('never repeats an id across prefixes', () => {
    const ids = new Set<string>();
    for (let i = 0; i < 50; i += 1) ids.add(nextHintId(i % 2 === 0 ? 'even' : 'odd'));
    expect(ids.size).toBe(50);
  });
});

describe('unit helpers, Coords model', () => {
  it('counts nothing in a unit with no cells', () => {
    const { state } = board4(['0,0']);
    expect(countStars(state, [])).toBe(0);
    expect(emptyCells(state, [])).toEqual([]);
  });

  it('counts a unit that is at quota', () => {
    const { state, cells } = board4(['0,0'], []);
    const row0 = cells.filter((cell) => cell.row === 0);
    expect(countStars(state, row0)).toBe(1);
    expect(remainingStars(def4.starsPerUnit, countStars(state, row0))).toBe(0);
    expect(emptyCells(state, row0)).toHaveLength(3);
  });

  it('counts a full unit: one star, three crosses, nothing undecided', () => {
    const { state, cells } = board4(['1,1'], ['1,0', '1,2', '1,3']);
    const row1 = cells.filter((cell) => cell.row === 1);
    expect(countStars(state, row1)).toBe(1);
    expect(emptyCells(state, row1)).toEqual([]);
    expect(remainingStars(def4.starsPerUnit, countStars(state, row1))).toBe(0);
  });
});

describe('unit helpers, CellId model', () => {
  it('counts nothing in an empty unit', () => {
    const board = boardState4({});
    expect(countStarsInUnit(board, [])).toBe(0);
    expect(emptyCellsInUnit(board, [])).toEqual([]);
    expect(remainingStarsInUnit(board, { cells: [], starsRequired: 1 })).toBe(1);
  });

  it('treats a full unit as at quota and reports no undecided cells', () => {
    // row 0: one placed star and three forced crosses
    const board = boardState4({ 0: CellState.Star, 1: CellState.Empty, 2: CellState.Empty, 3: CellState.Empty });
    const row0 = board.rows[0].cells;

    expect(countStarsInUnit(board, row0)).toBe(1);
    expect(emptyCellsInUnit(board, row0)).toEqual([]);
    expect(remainingStarsInUnit(board, board.rows[0])).toBe(0);
  });

  it('does not read a forced cross as an undecided cell', () => {
    const board = boardState4({ 5: CellState.Empty, 6: CellState.Star });
    const row1 = board.rows[1].cells;

    expect(emptyCellsInUnit(board, row1)).toEqual([4, 7]);
    expect(countStarsInUnit(board, row1)).toBe(1);
    expect(remainingStarsInUnit(board, board.rows[1])).toBe(0);
  });

  it('goes negative when a unit holds more stars than its quota', () => {
    const board = boardState4({ 0: CellState.Star, 1: CellState.Star });
    expect(remainingStarsInUnit(board, board.rows[0])).toBe(-1);
  });

  it('counts a unit without a quota as placed stars only', () => {
    const board = boardState4({ 0: CellState.Star });
    expect(remainingStarsInUnit(board, { cells: board.rows[0].cells })).toBe(-1);
  });
});

describe('joinWithAnd', () => {
  it('joins nothing, one item, two items and many', () => {
    expect(joinWithAnd([])).toBe('');
    expect(joinWithAnd([], 'no unit')).toBe('no unit');
    expect(joinWithAnd(['a'])).toBe('a');
    expect(joinWithAnd(['a', 'b'])).toBe('a and b');
    expect(joinWithAnd(['a', 'b', 'c'])).toBe('a, b and c');
  });
});
