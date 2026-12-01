import { describe, expect, it } from 'vitest';
import { G16Schema } from '../src/logic/schemas/schemas/G16_byAThread';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { deadHypothesisDeductions } from '../src/logic/schemas/branchResolver';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import { branchClaims } from '../src/logic/schemas/runtime';
import { getSchema, initSchemas } from '../src/logic/schemas/index';
import { isBranchSchema } from '../src/logic/schemas/types';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleDef, PuzzleState } from '../src/types/puzzle';

const ctxOf = (state: PuzzleState) => ({
  state: puzzleStateToBoardState(state),
  puzzleState: state,
});

/** Every row its own region: row rules fire first, so the splits stay short. */
function rowRegionsState(): PuzzleState {
  const regions: number[][] = [];
  for (let r = 0; r < 10; r += 1) regions.push(new Array(10).fill(r));
  return createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
}

/**
 * Row 3 keeps three empty cells for two stars and (2,7)/(2,8) are adjacent, so
 * assuming a cross at (2,3) kills the row and assuming a star there survives.
 * The same state `tests/forcingChains.test.ts` and `tests/schemaBranchWiring.ts`
 * use, which is the point: a star/cross split is the shape both rules have.
 */
function splitState(): PuzzleState {
  const state = rowRegionsState();
  for (const col of [0, 1, 2, 4, 5, 6, 9]) state.cells[2][col] = 'cross';
  return state;
}

/** Two regions only; every unit still has many empties, so no cell is tested. */
const OPEN_DEF: PuzzleDef = {
  size: 10,
  starsPerUnit: 2,
  regions: Array.from({ length: 10 }, () => Array.from({ length: 10 }, (_, col) => (col < 5 ? 0 : 1))),
};

describe('G16_byAThread', () => {
  it('is registered at tier 3 as a branch schema', async () => {
    initSchemas();
    const schema = getSchema('G16_byAThread');
    expect(schema).toBeDefined();
    if (!schema) return;
    expect(schema.tier).toBe(3);
    expect(isBranchSchema(schema)).toBe(true);
    if (!isBranchSchema(schema)) return;
    // A branch schema reasons in branch(); the plain pass must find nothing here.
    expect(await schema.apply(ctxOf(splitState()))).toEqual([]);
  });

  it('returns both cases of the cell whose hypothesis dies', async () => {
    const state = splitState();
    const branches = await G16Schema.branch(ctxOf(state));

    expect(branches).toHaveLength(2);
    expect(branches[0].hypothesis).toEqual([{ cell: 23, type: 'forceStar' }]);
    expect(branches[1].hypothesis).toEqual([{ cell: 23, type: 'forceEmpty' }]);

    // Star at (2,3) survives; cross at (2,3) cannot, so its negation is the mark.
    // The contradiction is the typed rule that broke, not a sentence.
    expect(branches[0].contradiction).toBeUndefined();
    expect(branches[1].contradiction).toEqual({
      kind: 'adjacentStars',
      a: { row: 2, col: 7 },
      b: { row: 2, col: 8 },
    });
    // G16 keeps no trace: its case is stated with the short sentence, so the
    // renderer has no chain to spell out.
    expect(branches[1].steps).toBeUndefined();
    expect(deadHypothesisDeductions(branches)).toEqual([{ cell: 23, type: 'forceStar' }]);
  });

  it('is deterministic: the same board yields the same split', async () => {
    const first = await G16Schema.branch(ctxOf(splitState()));
    const second = await G16Schema.branch(ctxOf(splitState()));
    expect(second).toEqual(first);
  });

  it('tests nothing when every unit is wide open', async () => {
    const state = createEmptyPuzzleState(OPEN_DEF);
    const branches = await G16Schema.branch(ctxOf(state));
    expect(branches).toEqual([]);
  });

  it('needs the caller board model: without puzzleState it reports nothing', async () => {
    const state = splitState();
    const branches = await G16Schema.branch({ state: puzzleStateToBoardState(state) });
    expect(branches).toEqual([]);
  });

  it('feeds the dead case into the runtime branch pass as a star', async () => {
    const state = splitState();
    // Resolved from this schema's own split, not from the global branch pass:
    // `G27_forcingChains` (the port of the rule that used to run before
    // by-a-thread) answers the same split and is asked first, so the pass is
    // not a stable way to address G16. The wiring under test here — dead case
    // in, negation out, explained by the `branchCase` template — is G16's.
    const branches = await G16Schema.branch(ctxOf(state));
    const marks = deadHypothesisDeductions(branches);
    expect(marks).toEqual([{ cell: 23, type: 'forceStar' }]);

    const text = renderClaims(branchClaims(branches, marks), ctxOf(state).state);
    expect(text).toContain('If R3C4 were a cross, the position dies');
    expect(text).toContain('must be a star');
  });
});
