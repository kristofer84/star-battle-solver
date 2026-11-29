import { describe, expect, it } from 'vitest';
import { G27Schema } from '../src/logic/schemas/schemas/G27_forcingChains';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import {
  commonDeductions,
  deadHypothesisDeductions,
} from '../src/logic/schemas/branchResolver';
import { branchExplanation, findBranchSchemaApplication } from '../src/logic/schemas/runtime';
import { renderExplanation } from '../src/logic/schemas/explanations/templates';
import { getSchema, initSchemas } from '../src/logic/schemas/index';
import { isBranchSchema } from '../src/logic/schemas/types';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleDef, PuzzleState } from '../src/types/puzzle';

const ctxOf = (state: PuzzleState) => ({
  state: puzzleStateToBoardState(state),
  puzzleState: state,
});

/** Every row its own region, so row rules fire first and the chains stay short. */
function rowRegionsState(): PuzzleState {
  const regions: number[][] = [];
  for (let r = 0; r < 10; r += 1) regions.push(new Array(10).fill(r));
  return createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
}

/**
 * Row 3 keeps three empty cells for two stars and (2,7)/(2,8) are adjacent, so
 * assuming a cross at (2,3) kills the row and assuming a star there survives.
 * The same state the deleted `tests/forcingChains.test.ts` used.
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

/** The prose the runtime renders for the split, exactly as a hint would show it. */
async function proseOf(state: PuzzleState): Promise<string> {
  const branches = await G27Schema.branch(ctxOf(state));
  const marks = deadHypothesisDeductions(branches);
  const instance = branchExplanation('G27_forcingChains', branches, marks);
  return renderExplanation(instance, ctxOf(state)).join(' ');
}

describe('G27_forcingChains', () => {
  it('is registered at tier 3 as a branch schema', async () => {
    initSchemas();
    const schema = getSchema('G27_forcingChains');
    expect(schema).toBeDefined();
    if (!schema) return;
    expect(schema.tier).toBe(3);
    expect(isBranchSchema(schema)).toBe(true);
    if (!isBranchSchema(schema)) return;
    // A branch schema reasons in branch(); the plain pass must find nothing.
    expect(await schema.apply(ctxOf(splitState()))).toEqual([]);
  });

  it('returns both cases of the cell whose hypothesis dies', async () => {
    const state = splitState();
    const branches = await G27Schema.branch(ctxOf(state));

    expect(branches).toHaveLength(2);
    expect(branches[0].hypothesis).toEqual([{ cell: 23, type: 'forceStar' }]);
    expect(branches[1].hypothesis).toEqual([{ cell: 23, type: 'forceEmpty' }]);

    // A star at (2,3) survives; a cross there cannot, so its negation is the mark
    // the deleted technique reported.
    expect(branches[0].contradiction).toBeUndefined();
    expect(typeof branches[1].contradiction).toBe('string');
    expect(deadHypothesisDeductions(branches)).toEqual([{ cell: 23, type: 'forceStar' }]);
  });

  it('intersects nothing when a single case survives', async () => {
    const branches = await G27Schema.branch(ctxOf(splitState()));
    expect(commonDeductions(branches)).toEqual([]);
  });

  it('spells out the forced marks and the rule that breaks', async () => {
    const branches = await G27Schema.branch(ctxOf(splitState()));
    const dead = branches.find((branch) => branch.contradiction);
    expect(dead).toBeDefined();
    const text = dead?.explanation ?? '';

    // Hypothesis is named with 1-based coordinates.
    expect(text).toContain('Placing a cross at R3C4');
    // The forced marks in the chain are named.
    expect(text).toContain('R3C8 and R3C9 to be stars');
    // The reason for those forced marks is given.
    expect(text).toContain('row 3 has only 2 empty cells for 2 stars');
    // The contradiction that kills the hypothesis is given.
    expect(text).toContain('the stars at R3C8 and R3C9 are adjacent');
    // And the conclusion.
    expect(text).toContain('R3C4 cannot be a cross');
  });

  it('names the hypothesis alone when it contradicts immediately', async () => {
    const state = rowRegionsState();
    // (2,4) is a star, so a star at the empty (2,3) is adjacent to it. (2,2) is
    // crossed as well, so (2,3) is the first cell whose case dies.
    state.cells[2][4] = 'star';
    for (const c of [0, 1, 2, 5, 6, 7, 8, 9]) state.cells[2][c] = 'cross';

    const branches = await G27Schema.branch(ctxOf(state));
    const dead = branches.find((branch) => branch.contradiction);
    expect(dead?.explanation).toBe(
      'Placing a star at R3C4 is impossible: the stars at R3C4 and R3C5 are adjacent.',
    );
    expect(deadHypothesisDeductions(branches)).toEqual([{ cell: 23, type: 'forceEmpty' }]);
  });

  it('makes the chain the hint explanation instead of the generic one-liner', async () => {
    const text = await proseOf(splitState());
    expect(text).toContain('Placing a cross at R3C4 forces');
    // Not a sentence naming the technique, and not the generic branchCase line.
    expect(text).not.toContain('technique determines');
    expect(text).not.toContain('Assuming');
  });

  it('is what the branch pass hands back: the mark and the chain sentence', async () => {
    initSchemas();
    const state = splitState();
    const app = await findBranchSchemaApplication(state, ctxOf(state));

    expect(app?.schemaId).toBe('G27_forcingChains');
    expect(app?.deductions).toEqual([{ cell: 23, type: 'forceStar' }]);
    const text = renderExplanation(app!.explanation, ctxOf(state)).join(' ');
    expect(text).toContain('Placing a cross at R3C4 forces');
    expect(text).toContain('so R3C4 cannot be a cross');
  });

  it('tests nothing when every unit is wide open', async () => {
    const state = createEmptyPuzzleState(OPEN_DEF);
    expect(await G27Schema.branch(ctxOf(state))).toEqual([]);
  });

  it('is deterministic: the same board yields the same split', async () => {
    const first = await G27Schema.branch(ctxOf(splitState()));
    const second = await G27Schema.branch(ctxOf(splitState()));
    expect(second).toEqual(first);
  });

  it('needs the caller board model: without puzzleState it reports nothing', async () => {
    const state = splitState();
    expect(await G27Schema.branch({ state: puzzleStateToBoardState(state) })).toEqual([]);
  });
});
