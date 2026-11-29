import { describe, expect, it } from 'vitest';
import { createEmptyPuzzleState } from '../../src/types/puzzle';
import type { PuzzleDef, PuzzleState } from '../../src/types/puzzle';
import { TEST_REGIONS } from '../testBoard';
import { applyHint, expectQuotaRespected, hintValueFor, quotaViolations } from './techniqueAssertions';

/**
 * Self-test for the shared quota assertion, so a passing `expectQuotaRespected`
 * in another file means something. Each case below is one of the three rules the
 * helper exists to enforce, plus the two defects it also reports (a cell listed
 * twice, and a cell that is already marked).
 */

const DEF: PuzzleDef = {
  size: 10,
  starsPerUnit: 2,
  regions: TEST_REGIONS.map((row) => [...row]),
};

function emptyState(): PuzzleState {
  return createEmptyPuzzleState(DEF);
}

describe('expectQuotaRespected', () => {
  it('accepts a hint that places two non-touching stars in different units', () => {
    const state = emptyState();
    const hint = { kind: 'place-star' as const, technique: 'probe' as const, resultCells: [{ row: 0, col: 0 }, { row: 0, col: 3 }] };
    expect(quotaViolations(state, hint)).toEqual([]);
    expectQuotaRespected(state, hint);
  });

  it('rejects a star that touches an existing star', () => {
    const state = emptyState();
    state.cells[0][0] = 'star';
    const violations = quotaViolations(state, {
      kind: 'place-star',
      technique: 'probe',
      resultCells: [{ row: 0, col: 1 }],
    });
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain('touching the star at (0,0)');
  });

  it('rejects a row that would go over its star quota', () => {
    const state = emptyState();
    state.cells[0][0] = 'star';
    state.cells[0][3] = 'star';
    const violations = quotaViolations(state, {
      kind: 'place-star',
      technique: 'probe',
      resultCells: [{ row: 0, col: 6 }],
    });
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain('would put 3 stars in Row 1 (index 0)');
  });

  it('blames only the hint, not a unit the board was already over', () => {
    const state = emptyState();
    state.cells[0][0] = 'star';
    state.cells[0][3] = 'star';
    state.cells[0][6] = 'star';
    // A cross elsewhere must not be reported even though row 0 is already over.
    expect(quotaViolations(state, { kind: 'place-cross', technique: 'probe', resultCells: [{ row: 5, col: 5 }] })).toEqual([]);
  });

  it('rejects a cell that is already marked', () => {
    const state = emptyState();
    state.cells[0][0] = 'star';
    const violations = quotaViolations(state, {
      kind: 'place-cross',
      technique: 'probe',
      resultCells: [{ row: 0, col: 0 }],
    });
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain('that cell already holds a star');
  });

  it('rejects a cell listed twice', () => {
    const violations = quotaViolations(emptyState(), {
      kind: 'place-cross',
      technique: 'probe',
      resultCells: [{ row: 0, col: 0 }, { row: 0, col: 0 }],
    });
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain('more than once');
  });

  it('honours schemaCellTypes instead of kind for mixed bundles', () => {
    const state = emptyState();
    state.cells[0][0] = 'star';
    const hint = {
      kind: 'place-star' as const,
      technique: 'probe' as const,
      resultCells: [{ row: 0, col: 1 }, { row: 5, col: 5 }],
      schemaCellTypes: new Map<string, 'star' | 'cross'>([
        ['0,1', 'star'],
        ['5,5', 'cross'],
      ]),
    };
    // (0,1) is the star, so the touching pair is (0,0)/(0,1); (5,5) is a cross.
    expect(hintValueFor(hint, { row: 5, col: 5 })).toBe('cross');
    expect(quotaViolations(state, hint)).toHaveLength(1);
    expect(applyHint(state, hint).cells[5][5]).toBe('cross');
  });
});
