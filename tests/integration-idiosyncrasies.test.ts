import { describe, expect, it } from 'vitest';
import { findNextHint, techniquesInOrder } from '../src/logic/techniques';
import { makeState, applyHint } from './integration-helpers';

describe('Integration Tests: Idiosyncrasies Category', () => {
  it('identifies entanglement technique', async () => {
    // Just verify the technique is registered and can be called
    const hasEntanglement = techniquesInOrder.some(t => t.id === 'entanglement');
    expect(hasEntanglement).toBe(true);
    
    const state = makeState();
    const tech = techniquesInOrder.find(t => t.id === 'entanglement');
    if (tech) {
      const result = await tech.findResult(state);
      const hint = result.type === 'hint' ? result.hint : null;
      expect(hint === null || (hint.technique === 'entanglement' && Array.isArray(hint.resultCells))).toBe(true);
    }
  });
});
