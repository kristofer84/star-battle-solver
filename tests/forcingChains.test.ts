import { describe, it, expect } from 'vitest';
import { createEmptyPuzzleState, type PuzzleState } from '../src/types/puzzle';
import { findForcingChainsResult } from '../src/logic/techniques/forcingChains';
import { analyzeDeductionsWithContext } from '../src/logic/mainSolver';
import type { CellDeduction } from '../src/types/deductions';

/**
 * Region layout where every row is its own region, so row rules fire first
 * and the propagated chain stays easy to read.
 */
function rowRegionsState(): PuzzleState {
  const regions: number[][] = [];
  for (let r = 0; r < 10; r += 1) {
    regions.push(new Array(10).fill(r));
  }
  return createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
}

function cellDeductions(state: PuzzleState): CellDeduction[] {
  const result = findForcingChainsResult(state);
  if (result.type === 'none') return [];
  const list = result.type === 'deductions' ? result.deductions : result.deductions ?? [];
  return list.filter((d): d is CellDeduction => d.kind === 'cell');
}

describe('forcing chains explanation', () => {
  it('spells out the forced marks and the rule that breaks', () => {
    const state = rowRegionsState();
    // Row 3 (index 2) has three empty cells left for two stars:
    // (2,3), (2,7) and (2,8). (2,7) and (2,8) are adjacent.
    for (const c of [0, 1, 2, 4, 5, 6, 9]) {
      state.cells[2][c] = 'cross';
    }

    const ded = cellDeductions(state).find(
      (d) => d.cell.row === 2 && d.cell.col === 3,
    );

    expect(ded).toBeDefined();
    expect(ded!.type).toBe('forceStar');
    expect(ded!.explanation).toBeDefined();

    const text = ded!.explanation!;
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

  it('names the hypothesis alone when it contradicts immediately', () => {
    const state = rowRegionsState();
    // (2,4) is a star, so a star at the empty (2,3) is adjacent to it.
    state.cells[2][4] = 'star';
    for (const c of [0, 1, 5, 6, 7, 8, 9]) {
      state.cells[2][c] = 'cross';
    }

    const ded = cellDeductions(state).find(
      (d) => d.cell.row === 2 && d.cell.col === 3,
    );

    expect(ded).toBeDefined();
    expect(ded!.type).toBe('forceEmpty');
    expect(ded!.explanation).toBe(
      'Placing a star at R3C4 is impossible: the stars at R3C4 and R3C5 are adjacent.',
    );
  });

  it('returns nothing on a wide open board', () => {
    const state = rowRegionsState();
    expect(cellDeductions(state)).toHaveLength(0);
  });

  it('promotes the chain to the hint explanation for a single cell', () => {
    const state = rowRegionsState();
    for (const c of [0, 1, 2, 4, 5, 6, 9]) {
      state.cells[2][c] = 'cross';
    }

    const analysis = analyzeDeductionsWithContext(cellDeductions(state), state);

    expect(analysis.hint).not.toBeNull();
    expect(analysis.hint!.technique).toBe('forcing-chains');
    expect(analysis.hint!.explanation).toContain('Placing a cross at R3C4 forces');
    expect(analysis.hint!.explanation).not.toContain('technique determines');
  });
});
