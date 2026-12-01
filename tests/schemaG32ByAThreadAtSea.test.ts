import { describe, expect, it, vi } from 'vitest';
import { G32Schema } from '../src/logic/schemas/schemas/G32_byAThreadAtSea';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { deadHypothesisDeductions } from '../src/logic/schemas/branchResolver';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import { findBranchSchemaApplication } from '../src/logic/schemas/runtime';
import { getBranchSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';
import { isBranchSchema } from '../src/logic/schemas/types';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleState } from '../src/types/puzzle';
import { TEST_REGIONS } from './testBoard';

/**
 * Cases moved from the deleted `tests/byAThreadAtSea.test.ts`, on the same
 * boards, with one deliberate difference recorded in the "only isolation"
 * case below: the technique only answered when the star case left exactly one
 * completion, a reading that assumes the board is unique; the schema answers on
 * "the cross case has no completion", which is sound without that assumption.
 */

const ctxOf = (state: PuzzleState) => ({
  state: puzzleStateToBoardState(state),
  puzzleState: state,
});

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

/** The example board's solution with two of its stars blanked: row 10 is tight. */
function seaState(): PuzzleState {
  const def = createEmptyPuzzleDef();
  def.regions = TEST_REGIONS;
  const state = createEmptyPuzzleState(def);
  for (let row = 0; row < def.size; row += 1) {
    for (let col = 0; col < def.size; col += 1) state.cells[row][col] = 'cross';
  }
  for (const [row, col] of EXAMPLE_SOLUTION) state.cells[row][col] = 'star';
  state.cells[9][1] = 'empty';
  state.cells[9][7] = 'empty';
  return state;
}

function rowRegionsState(): PuzzleState {
  const def = createEmptyPuzzleDef();
  for (let row = 0; row < def.size; row += 1) {
    for (let col = 0; col < def.size; col += 1) def.regions[row][col] = row + 1;
  }
  return createEmptyPuzzleState(def);
}

/** Two regions only; every unit still has many empties, so no cell is at sea. */
function openState(): PuzzleState {
  const def = createEmptyPuzzleDef();
  for (let row = 0; row < def.size; row += 1) {
    for (let col = 0; col < def.size; col += 1) def.regions[row][col] = col < 5 ? 0 : 1;
  }
  return createEmptyPuzzleState(def);
}

describe('G32_byAThreadAtSea', () => {
  it('is registered at tier 3 as a branch schema', async () => {
    initSchemas();
    const schema = getSchema('G32_byAThreadAtSea');
    expect(schema).toBeDefined();
    if (!schema) return;
    expect(schema.tier).toBe(3);
    expect(schema.priority).toBe(32);
    expect(isBranchSchema(schema)).toBe(true);
    if (!isBranchSchema(schema)) return;
    // A branch schema reasons in branch(); the plain pass must find nothing.
    expect(await schema.apply(ctxOf(seaState()))).toEqual([]);
  });

  it('stars a sea cell because the cross case breaks its unit quota', async () => {
    const state = seaState();
    const branches = await G32Schema.branch(ctxOf(state));

    expect(branches).toHaveLength(2);
    expect(branches[0].hypothesis).toEqual([{ cell: 9 * 10 + 1, type: 'forceStar' }]);
    expect(branches[1].hypothesis).toEqual([{ cell: 9 * 10 + 1, type: 'forceEmpty' }]);

    // The star case survives, the cross case cannot: row 10 would be one cell
    // short of its two stars. The contradiction names the quota.
    expect(branches[0].contradiction).toBeUndefined();
    expect(branches[1].contradiction).toEqual({
      kind: 'unitShort',
      unit: 'row',
      index: 9,
      // The star the case assumed is no longer available, so one cell is left
      // for the two stars row 10 needs.
      empties: 1,
      needed: 2,
    });
    expect(deadHypothesisDeductions(branches)).toEqual([{ cell: 9 * 10 + 1, type: 'forceStar' }]);
  });

  it('is deterministic: the same board yields the same split', async () => {
    const first = await G32Schema.branch(ctxOf(seaState()));
    const second = await G32Schema.branch(ctxOf(seaState()));
    expect(second).toEqual(first);
  });

  it('splits nothing when no cell is at sea (uniqueness alone)', async () => {
    // The old "only uniqueness applies" board: four stars placed, every unit
    // wide open. No unit is tight, so no cell is a sea cell.
    const state = rowRegionsState();
    state.cells[0][0] = 'star';
    state.cells[0][5] = 'star';
    state.cells[1][2] = 'star';
    state.cells[1][7] = 'star';

    expect(await G32Schema.branch(ctxOf(state))).toEqual([]);
  });

  it('answers on isolation alone, where the technique also waited for uniqueness', async () => {
    // The old "only isolation applies" board: row 2 is tight with two empties.
    // The technique declined because the star case left more than one
    // completion, so its uniqueness reading had nothing to compare. A cross at
    // either cell leaves row 2 unable to reach 2 stars, which is a proof on its
    // own; the schema reports it.
    const state = rowRegionsState();
    state.cells[0][0] = 'star';
    state.cells[0][5] = 'star';
    for (let col = 0; col < 10; col += 1) {
      if (col !== 2 && col !== 7) state.cells[1][col] = 'cross';
    }

    const branches = await G32Schema.branch(ctxOf(state));
    expect(branches).toHaveLength(2);
    expect(deadHypothesisDeductions(branches)).toEqual([{ cell: 1 * 10 + 2, type: 'forceStar' }]);
  });

  it('splits nothing on an empty board', async () => {
    expect(await G32Schema.branch(ctxOf(createEmptyPuzzleState(createEmptyPuzzleDef())))).toEqual([]);
    expect(await G32Schema.branch(ctxOf(openState()))).toEqual([]);
  });

  it('splits nothing when the puzzle is already complete', async () => {
    const state = seaState();
    state.cells[9][1] = 'star';
    state.cells[9][7] = 'star';
    expect(await G32Schema.branch(ctxOf(state))).toEqual([]);
  });

  it('needs the caller board model: without puzzleState it reports nothing', async () => {
    const state = seaState();
    expect(await G32Schema.branch({ state: puzzleStateToBoardState(state) })).toEqual([]);
  });

  it('feeds the dead case into the runtime branch pass as a star', async () => {
    initSchemas();
    const state = seaState();
    // Other branch schemas answer this cell first (G16_byAThread scans the same
    // cells; see the subsumption case below). Silencing them all shows this
    // schema's own output through the pass, which is what the pass would emit
    // from it on a board they skip.
    const silenced = getBranchSchemas()
      .filter((schema) => schema.id !== 'G32_byAThreadAtSea')
      .map((schema) => vi.spyOn(schema, 'branch').mockResolvedValue([]));
    const app = await findBranchSchemaApplication(state, ctxOf(state));
    for (const spy of silenced) spy.mockRestore();

    expect(app).not.toBeNull();
    if (!app) return;

    expect(app.schemaId).toBe('G32_byAThreadAtSea');
    expect(app.deductions).toEqual([{ cell: 9 * 10 + 1, type: 'forceStar' }]);

    const text = renderClaims(app.claims!, ctxOf(state).state);
    expect(text).toContain('If R10C2 were a cross, the position dies');
    expect(text).toContain('row 10 could no longer reach 2 stars');
    expect(text).toContain('So R10C2 must be a star');
  });

  it('does not change what the branch pass emits: G16 already answers this cell', async () => {
    initSchemas();
    // The subsumption, asserted rather than assumed: on a sea cell G16's own
    // candidate scan reaches the same dead case first, so the pass names G16
    // and the mark is identical either way.
    const state = seaState();
    const app = await findBranchSchemaApplication(state, ctxOf(state));
    expect(app?.deductions).toEqual([{ cell: 9 * 10 + 1, type: 'forceStar' }]);
  });
});
