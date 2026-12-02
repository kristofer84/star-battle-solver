import { describe, expect, it, vi } from 'vitest';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleState } from '../src/types/puzzle';
import { evaluateAllFeatures, evaluateFeature } from '../src/logic/entanglements/features';
import { applyTripleRule, getAllPlacedStars } from '../src/logic/entanglements/matcher';
import type { TripleRule } from '../src/types/entanglements';
import tripleSpec from '../src/specs/entanglements/10x10-2star-entanglements-triple-entanglements.json';

/**
 * Constraint features for the mined entanglement rules.
 *
 * The parametrised `ring_index=<n>` name is what this file pins down: eight rules
 * in the shipped triple spec conjoin it with the other features, and until it was
 * evaluated the `default:` branch answered false for it, so those rules could
 * never fire. The bug was silent apart from a warning, so the cases below compare
 * it against the predicate it duplicates and against a rule that names it.
 */

/** every cell in one region: a position with no region quota to trip over. */
function oneRegionState(): PuzzleState {
  const regions = Array.from({ length: 10 }, () => Array<number>(10).fill(1));
  return createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
}

const cells = (): Array<{ row: number; col: number }> => {
  const out: Array<{ row: number; col: number }> = [];
  for (let row = 0; row < 10; row += 1) {
    for (let col = 0; col < 10; col += 1) out.push({ row, col });
  }
  return out;
};

describe('ring_index=<n>', () => {
  it('agrees with candidate_in_ring_1 on every cell of a 10x10 board', () => {
    const state = oneRegionState();
    for (const cell of cells()) {
      expect(evaluateFeature('ring_index=1', state, cell)).toBe(
        evaluateFeature('candidate_in_ring_1', state, cell),
      );
      // `candidate_on_outer_ring` is the same band under the older name.
      expect(evaluateFeature('candidate_on_outer_ring', state, cell)).toBe(
        evaluateFeature('candidate_in_ring_1', state, cell),
      );
    }
  });

  it('counts rings from the edge: ring 0 is the border, ring 4 the centre', () => {
    const state = oneRegionState();
    const onRing = (n: number) =>
      cells().filter((cell) => evaluateFeature(`ring_index=${n}`, state, cell)).length;

    // ring 0: 36 border cells, ring 1: 28, ring 2: 20, ring 3: 12, ring 4: 4.
    expect([onRing(0), onRing(1), onRing(2), onRing(3), onRing(4)]).toEqual([36, 28, 20, 12, 4]);
    expect(evaluateFeature('ring_index=0', state, { row: 0, col: 7 })).toBe(true);
    expect(evaluateFeature('ring_index=4', state, { row: 5, col: 5 })).toBe(true);
    expect(evaluateFeature('ring_index=2', state, { row: 2, col: 7 })).toBe(true);
    expect(evaluateFeature('ring_index=1', state, { row: 2, col: 7 })).toBe(false);
  });

  it('is false for a ring the board does not have, and for a negative ring', () => {
    const state = oneRegionState();
    for (const name of ['ring_index=5', 'ring_index=99', 'ring_index=-1']) {
      for (const cell of cells()) {
        expect(evaluateFeature(name, state, cell)).toBe(false);
      }
    }
  });

  it('is false without a candidate, since a mapping-level rule has no cell to ask about', () => {
    const state = oneRegionState();
    expect(evaluateFeature('ring_index=1', state, null)).toBe(false);
  });

  it('keeps the unknown-feature warning for names it cannot parse', () => {
    const state = oneRegionState();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (const name of ['ring_index=x', 'ring_index=', 'ring_radius=1', 'ring_index=1.5']) {
        expect(evaluateFeature(name, state, { row: 1, col: 1 })).toBe(false);
        expect(warn).toHaveBeenCalledWith(`Unknown constraint feature: ${name}`);
      }
      expect(warn).toHaveBeenCalledTimes(4);
    } finally {
      warn.mockRestore();
    }
  });

  it('is conjoined like every other feature', () => {
    const state = oneRegionState();
    const onRing1 = { row: 1, col: 5 };
    const offRing1 = { row: 3, col: 5 };
    expect(evaluateAllFeatures(['candidate_in_ring_1', 'ring_index=1'], state, onRing1)).toBe(true);
    expect(evaluateAllFeatures(['candidate_in_ring_1', 'ring_index=1'], state, offRing1)).toBe(false);
    expect(evaluateAllFeatures(['ring_index=1', 'ring_index=0'], state, onRing1)).toBe(false);
  });
});

describe('rules gated on ring_index=1', () => {
  const rule = tripleSpec.constrained_rules[46] as TripleRule;

  /** The same rule with the parametrised feature dropped: what it always meant. */
  const withoutToken: TripleRule = {
    ...rule,
    constraint_features: rule.constraint_features.filter((name) => !name.includes('ring_index')),
  };

  function withStars(stars: Array<[number, number]>): PuzzleState {
    const state = oneRegionState();
    for (const [row, col] of stars) state.cells[row][col] = 'star';
    return state;
  }

  it('is in the shipped data with a redundant ring_index=1 feature', () => {
    expect(rule).toBeDefined();
    expect(rule.constraint_features).toEqual([
      'candidate_on_outer_ring',
      'candidate_in_ring_1',
      'ring_index=1',
    ]);
    const gated = (tripleSpec.constrained_rules as TripleRule[]).filter((r) =>
      r.constraint_features.some((name) => name.includes('ring_index')),
    );
    expect(gated).toHaveLength(8);
  });

  it('maps when the candidate lands on ring 1 (stars at (4,0) and (8,4) put it at (1,2))', () => {
    const state = withStars([[4, 0], [8, 4]]);
    expect(applyTripleRule(rule, state, getAllPlacedStars(state))).toEqual([{ row: 1, col: 2 }]);
  });

  it('marks what the same rule without the token marks', () => {
    const state = withStars([[4, 0], [8, 4]]);
    expect(applyTripleRule(rule, state, getAllPlacedStars(state))).toEqual(
      applyTripleRule(withoutToken, state, getAllPlacedStars(state)),
    );
  });

  it('still yields nothing when the other features put the candidate on the border', () => {
    // Same stars, moved up one row: the candidate is (0,2), on ring 0.
    const state = withStars([[3, 0], [7, 4]]);
    expect(applyTripleRule(rule, state, getAllPlacedStars(state))).toEqual([]);
  });
});
