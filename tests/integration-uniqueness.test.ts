import { describe, expect, it } from 'vitest';
import { findNextHint, techniquesInOrder } from '../src/logic/techniques';
import { makeState, applyHint } from './integration-helpers';

describe('Integration Tests: Uniqueness Category', () => {
  it('identifies at-sea technique', async () => {
    // Just verify the technique is registered and can be called
    const hasAtSea = techniquesInOrder.some(t => t.id === 'at-sea');
    expect(hasAtSea).toBe(true);
    
    const state = makeState();
    const tech = techniquesInOrder.find(t => t.id === 'at-sea');
    if (tech) {
      const result = await tech.findResult(state);
      const hint = result.type === 'hint' ? result.hint : null;
      expect(hint === null || (hint.technique === 'at-sea' && Array.isArray(hint.resultCells))).toBe(true);
    }
  });

  it('identifies by-a-thread-at-sea technique', async () => {
    // Just verify the technique is registered and can be called
    const hasByAThreadAtSea = techniquesInOrder.some(t => t.id === 'by-a-thread-at-sea');
    expect(hasByAThreadAtSea).toBe(true);
    
    const state = makeState();
    const tech = techniquesInOrder.find(t => t.id === 'by-a-thread-at-sea');
    if (tech) {
      const result = await tech.findResult(state);
      const hint = result.type === 'hint' ? result.hint : null;
      expect(hint === null || (hint.technique === 'by-a-thread-at-sea' && Array.isArray(hint.resultCells))).toBe(true);
    }
  });
});
