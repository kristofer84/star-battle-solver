import { describe, expect, it } from 'vitest';
import { G31Schema } from '../src/logic/schemas/schemas/G31_atSea';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { getSchema, initSchemas } from '../src/logic/schemas/index';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';
import { TEST_REGIONS } from './testBoard';

/**
 * Cases moved from the deleted `tests/atSea.test.ts`. The old fixtures were
 * hand-drawn boards whose stars sit next to each other (for example (0,0) and
 * (1,1)), so they were not reachable puzzle positions. The star and no-star
 * cases below are rebuilt on the published example board's own solution, which
 * keeps the same isolation shapes on a position that can actually occur, and
 * the two original boards are kept as legacy cases further down.
 */

const EXAMPLE_SOLUTION: Array<[number, number]> = [
  [0, 3], [0, 6],
  [1, 1], [1, 8],
  [2, 3], [2, 5],
  [3, 0], [3, 9],
  [4, 4], [4, 6],
  [5, 2], [5, 8],
  [6, 0], [6, 5],
  [7, 2], [7, 7],
  [8, 4], [8, 9],
  [9, 1], [9, 7],
];

const ctxOf = (state: PuzzleState) => ({
  state: puzzleStateToBoardState(state),
  puzzleState: state,
});

/** The example board, solved, with the given cells blanked again. */
function solvedExcept(blank: Array<[number, number]>): PuzzleState {
  const def = createEmptyPuzzleDef();
  def.regions = TEST_REGIONS;
  const state = createEmptyPuzzleState(def);
  for (let row = 0; row < def.size; row += 1) {
    for (let col = 0; col < def.size; col += 1) state.cells[row][col] = 'cross';
  }
  for (const [row, col] of EXAMPLE_SOLUTION) state.cells[row][col] = 'star';
  for (const [row, col] of blank) state.cells[row][col] = 'empty';
  return state;
}

function rowRegionsState(): PuzzleState {
  const def = createEmptyPuzzleDef();
  for (let row = 0; row < def.size; row += 1) {
    for (let col = 0; col < def.size; col += 1) def.regions[row][col] = row + 1;
  }
  return createEmptyPuzzleState(def);
}

function columnRegionsState(): PuzzleState {
  const def = createEmptyPuzzleDef();
  for (let row = 0; row < def.size; row += 1) {
    for (let col = 0; col < def.size; col += 1) def.regions[row][col] = col + 1;
  }
  return createEmptyPuzzleState(def);
}

function starCells(app: SchemaApplication): number[] {
  return app.deductions
    .filter((deduction): deduction is { cell: number; type: 'forceStar' | 'forceEmpty' } => !('kind' in deduction))
    .filter((deduction) => deduction.type === 'forceStar')
    .map((deduction) => deduction.cell)
    .sort((left, right) => left - right);
}

function kindsOf(app: SchemaApplication): string[] {
  return app.deductions.filter((deduction) => 'kind' in deduction).map((deduction) => deduction.kind);
}

describe('G31_atSea', () => {
  it('is registered at tier 3 as a plain schema', () => {
    initSchemas();
    const schema = getSchema('G31_atSea');
    expect(schema).toBeDefined();
    if (!schema) return;
    expect(schema.tier).toBe(3);
    expect(schema.priority).toBe(31);
    expect('branch' in schema).toBe(false);
  });

  it('stars the claimed cells of a unit that still owes stars', async () => {
    // Row 10 still needs both of its stars and has three empty cells left. Two
    // of them sit in units that must fill every empty cell they have: column 2
    // and column 8 each hold one star and one empty cell, and region F reaches
    // into the same cells. Those two cells are therefore the row's stars.
    const state = solvedExcept([[9, 1], [9, 3], [9, 7]]);
    const apps = await G31Schema.apply(ctxOf(state));

    expect(apps.length).toBeGreaterThan(0);
    const app = apps[0];
    expect(app.params.unitKind).toBe('row');
    expect(app.params.areaId).toBe(9);
    expect(app.params.remainingStars).toBe(2);
    expect(starCells(app)).toEqual([9 * 10 + 1, 9 * 10 + 7]);

    // The wider facts: the claiming units' quota bounds, then the set that is
    // exactly the row's remaining stars.
    expect(kindsOf(app)).toContain('exclusive-set');
    expect(kindsOf(app)).toContain('area');
    const quota = app.deductions.find(
      (deduction) =>
        'kind' in deduction &&
        deduction.kind === 'area' &&
        deduction.areaType === 'column' &&
        deduction.areaId === 1,
    );
    expect(quota).toMatchObject({
      kind: 'area',
      areaId: 1,
      starsRequired: 1,
      candidates: [9 * 10 + 1],
    });
    const exclusive = app.deductions.find(
      (deduction) => 'kind' in deduction && deduction.kind === 'exclusive-set',
    );
    expect(exclusive).toEqual({
      kind: 'exclusive-set',
      cells: [9 * 10 + 1, 9 * 10 + 7],
      starsRequired: 2,
    });
  });

  it('names the unit, its cells and the units that claim them', async () => {
    const state = solvedExcept([[9, 1], [9, 3], [9, 7]]);
    const [app] = await G31Schema.apply(ctxOf(state));
    // The sea accounting is one claim shape now: the unit, the stars it owes, the
    // tight units that claim its cells and the cells they claim.
    expect(app.claims?.map((claim) => claim.reason.kind)).toEqual(['seaIsolation', 'seaIsolation']);
    expect(app.claims![0].reason).toMatchObject({
      kind: 'seaIsolation',
      unit: { kind: 'row', index: 9 },
      need: 2,
      claimants: [
        { kind: 'column', index: 1 },
        { kind: 'region', index: 6 },
        { kind: 'column', index: 7 },
        { kind: 'region', index: 8 },
      ],
      cells: [91, 97],
    });
    const text = buildSchemaNarrative(app, state).baseExplanation;
    expect(text).toBe(
      'row 10 needs 2 more stars. column 2 and region G and column 8 and region I have only as many empty cells left as they have stars to place, so every one of those cells is a star. That accounts for exactly the 2 stars row 10 still needs, so R10C2 and R10C8 must both be stars.',
    );
  });

  it('highlights the isolated unit and its forced cells', async () => {
    // Legacy case: the column-region board from the old test. Column 4 needs two
    // stars and has exactly two empty cells, which the schema reports on the
    // column unit rather than on a row.
    const state = columnRegionsState();
    state.cells[0][0] = 'star';
    state.cells[1][0] = 'star';
    state.cells[0][1] = 'star';
    state.cells[1][1] = 'star';
    state.cells[0][2] = 'star';
    state.cells[1][2] = 'star';
    for (let row = 0; row < 10; row += 1) {
      if (row !== 5 && row !== 8) state.cells[row][3] = 'cross';
    }
    for (let col = 0; col < 10; col += 1) {
      if (col !== 3) {
        state.cells[5][col] = 'cross';
        state.cells[8][col] = 'cross';
      }
    }

    const apps = await G31Schema.apply(ctxOf(state));
    expect(apps.length).toBeGreaterThan(0);
    const app = apps[0];
    expect(app.params.unitKind).toBe('column');
    expect(app.params.areaId).toBe(3);
    expect(starCells(app)).toEqual([5 * 10 + 3, 8 * 10 + 3]);

    // The sea unit and its claimants are the columns the sentence names, so they
    // are highlighted alongside the marked cells.
    const { baseHighlights } = buildSchemaNarrative(app, state);
    expect(baseHighlights?.cols ?? []).toEqual([3]);
    // Region 4 is a claimant of the two cells, and the sentence names it.
    expect(baseHighlights?.regions ?? []).toEqual([4]);
    expect(baseHighlights?.cells?.map((cell) => `${cell.row},${cell.col}`).sort())
      .toEqual(['5,3', '8,3']);
  });

  it('stars the cells of the old row-isolation board', async () => {
    // Legacy case: the old "finds forced stars in isolated cells" board. Its
    // stars at (0,0) and (1,1) touch, so it is not a reachable position; the
    // rule is a quota count and answers the same cells it answered before.
    const state = rowRegionsState();
    const stars: Array<[number, number]> = [
      [0, 0], [0, 5], [1, 1], [1, 6], [2, 2], [2, 7], [3, 3], [3, 8], [4, 4], [4, 9],
    ];
    for (const [row, col] of stars) state.cells[row][col] = 'star';
    for (let col = 0; col < 10; col += 1) {
      if (col !== 2 && col !== 7) state.cells[5][col] = 'cross';
    }
    for (let row = 6; row < 10; row += 1) {
      state.cells[row][2] = 'cross';
      state.cells[row][7] = 'cross';
    }

    const [app] = await G31Schema.apply(ctxOf(state));
    expect(app.params.unitKind).toBe('row');
    expect(app.params.areaId).toBe(5);
    expect(starCells(app)).toEqual([5 * 10 + 2, 5 * 10 + 7]);
  });

  it('does not cross the cells the old cross arm crossed', async () => {
    // The deleted body had a `place-cross` arm: when a unit's empties were
    // exactly its remaining stars and only some of them were claimed, it crossed
    // the unclaimed ones — while the same count says every one of them is a
    // star. The arm is not ported. This board reaches that condition and the
    // schema must stay silent about crosses on it.
    const state = rowRegionsState();
    state.cells[0][0] = 'star';
    state.cells[0][5] = 'star';
    state.cells[1][2] = 'star';
    state.cells[1][7] = 'star';
    state.cells[2][0] = 'cross';
    state.cells[2][1] = 'cross';
    state.cells[2][5] = 'cross';
    state.cells[2][6] = 'cross';

    const apps = await G31Schema.apply(ctxOf(state));
    for (const app of apps) {
      expect(app.deductions.some((deduction) => !('kind' in deduction) && deduction.type === 'forceEmpty')).toBe(false);
    }
  });

  it('returns nothing when no unit has all of its remaining cells claimed', async () => {
    // The old "no isolation" board: every unit is wide open.
    const def = createEmptyPuzzleDef();
    for (let row = 0; row < def.size; row += 1) {
      for (let col = 0; col < def.size; col += 1) def.regions[row][col] = Math.floor(row / 2) + 1;
    }
    expect(await G31Schema.apply(ctxOf(createEmptyPuzzleState(def)))).toEqual([]);
  });

  it('returns nothing when the puzzle is already complete', async () => {
    expect(await G31Schema.apply(ctxOf(solvedExcept([])))).toEqual([]);
  });

  it('is deterministic: the same board yields the same applications', async () => {
    const state = solvedExcept([[9, 1], [9, 3], [9, 7]]);
    const first = await G31Schema.apply(ctxOf(state));
    const second = await G31Schema.apply(ctxOf(state));
    expect(second).toEqual(first);
  });
});
