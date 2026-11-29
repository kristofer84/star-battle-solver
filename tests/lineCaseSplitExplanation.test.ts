import { describe, it, expect } from 'vitest';
import { createEmptyPuzzleState, type PuzzleState } from '../src/types/puzzle';
import { G28Schema } from '../src/logic/schemas/schemas/G28_lineCaseSplit';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { deadHypothesisDeductions } from '../src/logic/schemas/branchResolver';
import { branchExplanation } from '../src/logic/schemas/runtime';
import { renderExplanation } from '../src/logic/schemas/explanations/templates';

/**
 * A mid-solve state (68 of 100 cells decided) in which line-case-split kills a
 * column-10 branch: with that placement, column 1 is left without enough cells
 * for its stars.
 *
 * Ported to `G28_lineCaseSplit`: the dead-branch cross is now the branch
 * resolver's negation of the dead placement, and the chain prose is carried by
 * the case itself (`SchemaBranch.explanation`) instead of a technique deduction.
 */
const REGIONS: number[][] = [
  [0, 0, 0, 0, 1, 1, 1, 1, 1, 1],
  [0, 0, 0, 7, 7, 1, 1, 1, 1, 1],
  [5, 0, 7, 7, 7, 7, 1, 1, 1, 3],
  [5, 5, 4, 7, 7, 6, 6, 6, 6, 3],
  [5, 5, 4, 4, 6, 6, 6, 6, 6, 3],
  [5, 4, 4, 4, 8, 8, 6, 6, 3, 3],
  [5, 4, 4, 4, 8, 8, 6, 3, 3, 3],
  [9, 9, 9, 9, 9, 8, 2, 2, 3, 3],
  [9, 9, 9, 9, 9, 2, 2, 2, 2, 3],
  [9, 9, 9, 9, 2, 2, 2, 2, 2, 2],
];

const BOARD = `xxs..xxxsx
..x.sx.xxx
xsxxxx....
.x..sxsxx.
..s...xxx.
x..xxs.sxx
sxxsx.xxxx
xx.xxsxxsx
.s.sx.xx..
xx..xxxsxs`;

function state(): PuzzleState {
  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: REGIONS });
  BOARD.split('\n').forEach((line, r) => {
    [...line.trim()].forEach((ch, c) => {
      if (ch === 's') state.cells[r][c] = 'star';
      else if (ch === 'x') state.cells[r][c] = 'cross';
    });
  });
  return state;
}

const ctxOf = (puzzleState: PuzzleState) => ({
  state: puzzleStateToBoardState(puzzleState),
  puzzleState,
});

describe('line-case-split dead-branch explanation', () => {
  it('spells out the forced marks and the rule that broke', async () => {
    const puzzleState = state();
    const branches = await G28Schema.branch(ctxOf(puzzleState));
    const dead = branches.find((branch) => branch.contradiction);

    // The dead column-10 placement crosses (4,9): no surviving placement uses it.
    expect(dead).toBeDefined();
    expect(deadHypothesisDeductions(branches)).toContainEqual({
      cell: 49,
      type: 'forceEmpty',
    });

    const text = dead?.explanation ?? '';
    // Hypothesis, named with 1-based coordinates.
    expect(text).toContain('Placing the column 10 stars at R5C10');
    // An early consequence of the hypothesis.
    expect(text).toContain('R1C4, R2C2 and R2C4 to be crosses');
    // The long chain is summarised rather than dumped in full.
    expect(text).toMatch(/… \d+ further forced marks …/);
    // The rule that breaks.
    expect(text).toContain('but column 1 could no longer reach 2 stars');
    // And the conclusion the hint acts on.
    expect(text).toContain('so no column 10 placement may use R5C10.');
  });
});

describe('line-case-split hint headline', () => {
  it('makes the chain the hint explanation instead of the generic one-liner', async () => {
    const puzzleState = state();
    const branches = await G28Schema.branch(ctxOf(puzzleState));
    const text = renderExplanation(
      branchExplanation('G28_lineCaseSplit', branches, deadHypothesisDeductions(branches)),
      ctxOf(puzzleState),
    ).join(' ');

    expect(text).toContain('Placing the column 10 stars at R5C10');
    expect(text).not.toContain('technique determines');
  });
});
