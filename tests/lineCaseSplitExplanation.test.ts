import { describe, it, expect } from 'vitest';
import { createEmptyPuzzleState, type PuzzleState } from '../src/types/puzzle';
import { findLineCaseSplitResult } from '../src/logic/techniques/lineCaseSplit';
import type { CellDeduction } from '../src/types/deductions';

/**
 * A mid-solve state (68 of 100 cells decided) in which line-case-split kills a
 * column-10 branch: with that placement, column 1 is left without enough cells
 * for its stars.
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

function cellDeductions(deds: unknown[]): CellDeduction[] {
  return deds.filter((d): d is CellDeduction => (d as CellDeduction).kind === 'cell');
}

describe('line-case-split dead-branch explanation', () => {
  it('spells out the forced marks and the rule that broke', () => {
    const result = findLineCaseSplitResult(state());

    // The saturation hint wins here, and the cross it derives is surfaced
    // together with the branch contradictions that were found on the way.
    expect(result.type).toBe('hint');
    if (result.type !== 'hint') return;

    const ded = cellDeductions(result.deductions ?? []).find(
      (d) => d.cell.row === 4 && d.cell.col === 9,
    );

    expect(ded).toBeDefined();
    expect(ded!.type).toBe('forceEmpty');

    const text = ded!.explanation!;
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
    const { analyzeDeductionsWithContext } = await import('../src/logic/mainSolver');
    const state0 = state();
    const result = findLineCaseSplitResult(state0);
    expect(result.type).toBe('hint');
    if (result.type !== 'hint') return;

    const analysis = analyzeDeductionsWithContext(cellDeductions(result.deductions ?? []), state0);

    expect(analysis.hint).not.toBeNull();
    expect(analysis.hint!.technique).toBe('line-case-split');
    expect(analysis.hint!.resultCells).toHaveLength(1);
    expect(analysis.hint!.explanation).toContain('Placing the column 10 stars at R5C10');
    expect(analysis.hint!.explanation).not.toContain('technique determines');
  });
});
