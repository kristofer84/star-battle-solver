import { describe, it, expect } from 'vitest';
import { createEmptyPuzzleState, type PuzzleState } from '../src/types/puzzle';
import { G27Schema } from '../src/logic/schemas/schemas/G27_forcingChains';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { deadHypothesisDeductions } from '../src/logic/schemas/branchResolver';
import { branchClaims } from '../src/logic/schemas/runtime';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import { puzzleStateToBoardState as toBoard } from '../src/logic/schemas/model/state';

/**
 * Region layout where every row is its own region, so row rules fire first
 * and the propagated chain stays easy to read.
 *
 * Ported to `G27_forcingChains`: the technique's cell deductions are the branch
 * resolver's negations of the dead cases, and the chain sentence is written by
 * `explanation/chain.ts` from the typed trace on the case (`SchemaBranch.steps`).
 */
function rowRegionsState(): PuzzleState {
  const regions: number[][] = [];
  for (let r = 0; r < 10; r += 1) {
    regions.push(new Array(10).fill(r));
  }
  return createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
}

const ctxOf = (state: PuzzleState) => ({
  state: puzzleStateToBoardState(state),
  puzzleState: state,
});

/** The dead case's prose, as the runtime would render it for a hint. */
async function deadCaseProse(state: PuzzleState): Promise<{ prose: string; marks: unknown[] }> {
  const branches = await G27Schema.branch(ctxOf(state));
  const marks = deadHypothesisDeductions(branches);
  const prose = renderClaims(branchClaims(branches, marks), toBoard(state));
  return { prose, marks };
}

describe('forcing chains explanation', () => {
  it('spells out the forced marks and the rule that breaks', async () => {
    const state = rowRegionsState();
    // Row 3 (index 2) has three empty cells left for two stars:
    // (2,3), (2,7) and (2,8). (2,7) and (2,8) are adjacent.
    for (const c of [0, 1, 2, 4, 5, 6, 9]) {
      state.cells[2][c] = 'cross';
    }

    const { prose, marks } = await deadCaseProse(state);

    // A cross at (2,3) dies, so the cell is a star.
    expect(marks).toEqual([{ cell: 23, type: 'forceStar' }]);

    // The trace behind the sentence is typed: the tightness rule carries both
    // numbers, and the contradiction names the two stars that touch.
    const dead = (await G27Schema.branch(ctxOf(state))).find((branch) => branch.contradiction);
    expect(dead?.steps?.[0].reason).toEqual({
      kind: 'unitTight',
      unit: 'row',
      index: 2,
      empties: 2,
      need: 2,
    });
    expect(dead?.contradiction).toEqual({
      kind: 'adjacentStars',
      a: { row: 2, col: 7 },
      b: { row: 2, col: 8 },
    });

    // Hypothesis is named with 1-based coordinates.
    expect(prose).toContain('If R3C4 were a cross');
    // The forced marks in the chain are named.
    expect(prose).toContain('R3C8 and R3C9 must be stars');
    // The reason for those forced marks is given.
    expect(prose).toContain('row 3 has 2 empty cells left and needs 2 more stars');
    // The contradiction that kills the hypothesis is given.
    expect(prose).toContain('the stars at R3C8 and R3C9 are adjacent');
    // And the conclusion.
    expect(prose).toContain('R3C4 cannot be a cross');
  });

  it('names the hypothesis alone when it contradicts immediately', async () => {
    const state = rowRegionsState();
    // (2,4) is a star, so a star at the empty (2,3) is adjacent to it. (2,2) is
    // crossed as well, so (2,3) is the first cell whose case dies.
    state.cells[2][4] = 'star';
    for (const c of [0, 1, 2, 5, 6, 7, 8, 9]) {
      state.cells[2][c] = 'cross';
    }

    const { prose, marks } = await deadCaseProse(state);

    expect(marks).toEqual([{ cell: 23, type: 'forceEmpty' }]);
    expect(prose.trim()).toBe(
      'If R3C4 were a star, the position dies: the stars at R3C4 and R3C5 are adjacent, so R3C4 cannot be a star.',
    );
  });

  it('returns nothing on a wide open board', async () => {
    const state = rowRegionsState();
    expect(await G27Schema.branch(ctxOf(state))).toEqual([]);
  });

  it('promotes the chain to the hint explanation for a single cell', async () => {
    const state = rowRegionsState();
    for (const c of [0, 1, 2, 4, 5, 6, 9]) {
      state.cells[2][c] = 'cross';
    }

    const { prose, marks } = await deadCaseProse(state);

    expect(marks).toHaveLength(1);
    expect(prose).toContain('If R3C4 were a cross, then');
    expect(prose).not.toContain('technique determines');
  });
});
