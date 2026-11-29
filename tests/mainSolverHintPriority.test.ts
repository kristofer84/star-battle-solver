import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findNextHint, techniquesInOrder, cheapTier } from '../src/logic/techniques';
import * as mainSolver from '../src/logic/mainSolver';
import type { Technique } from '../src/logic/techniques';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { Deduction } from '../src/types/deductions';

const originalTechniques = [...techniquesInOrder];

// The fake row keeps an id that is still in `TechniqueId` (`square-counting`
// survives for HintPanel.vue's block formatter) so it cannot be confused with a
// real registry row.
const testTechnique: Technique = {
  id: 'square-counting',
  name: 'Test Technique',
  findResult: () => {
    const deductions: Deduction[] = [
      {
        kind: 'cell',
        cell: { row: 0, col: 1 },
        type: 'forceEmpty',
        technique: 'square-counting',
      },
    ];

    return {
      type: 'hint',
      hint: {
        id: 'test-hint',
        kind: 'place-star',
        technique: 'square-counting',
        resultCells: [{ row: 0, col: 0 }],
        explanation: 'Direct hint should be returned',
      },
      deductions,
    };
  },
};

beforeEach(() => {
  // `findNextHint` walks the tier arrays, not `techniquesInOrder`, and the tiers
  // are snapshots taken when the module loads. A row unshifted into
  // `techniquesInOrder` alone is never asked, so the technique goes into the
  // tier the runner actually iterates.
  techniquesInOrder.unshift(testTechnique);
  cheapTier.unshift(testTechnique);
});

afterEach(() => {
  techniquesInOrder.splice(0, techniquesInOrder.length, ...originalTechniques);
  cheapTier.splice(cheapTier.indexOf(testTechnique) >>> 0, 1);
  vi.restoreAllMocks();
});

describe('findNextHint', () => {
  it('returns the direct technique hint without aggregating with the main solver', async () => {
    const analyzeSpy = vi.spyOn(mainSolver, 'analyzeDeductions');
    const state = createEmptyPuzzleState(createEmptyPuzzleDef());

    const hint = await findNextHint(state);

    expect(hint?.id).toBe('test-hint');
    expect(analyzeSpy).not.toHaveBeenCalled();
  });
});
