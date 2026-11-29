import { describe, expect, it } from 'vitest';
import { techniquesInOrder, liveTechniques, techniqueNameById } from '../src/logic/techniques';
import type { TechniqueId } from '../src/types/hints';

describe('Integration Tests: Technique Verification', () => {
  it('verifies all techniques are registered', () => {
    const expectedTechniques: TechniqueId[] = [
      'trivial-marks',
      'adjacent-exclusion',
      'band-block-deficit',
      'shared-row-column',
      'cross-empty-patterns',
      'forced-placement',
      'line-case-split',
      'finned-counts',
      'at-sea',
      'kissing-ls',
      'the-m',
      'pressured-ts',
      'fish',
      'n-rooks',
      'schema-based',
      'entanglement-patterns',
      'entanglement',
      'by-a-thread-at-sea',
    ];

    expect(techniquesInOrder.length).toBe(21);
    expect(liveTechniques.length).toBe(20);

    const registeredIds = techniquesInOrder.map(t => t.id);

    for (const expectedId of expectedTechniques) {
      expect(registeredIds).toContain(expectedId);
    }
  });

  it('verifies techniques are in correct order', () => {
    const ids = techniquesInOrder.map((t) => t.id);
    const index = (id: TechniqueId) => ids.indexOf(id);

    expect(ids[0]).toBe('trivial-marks');
    // The exclusion family still runs before the counting rules; `exclusion`
    // itself is G7_exclusion since port 7 of specs/schema-engine.md.
    expect(index('adjacent-exclusion')).toBeLessThan(index('partial-undercounting'));
    expect(index('schema-based')).toBeLessThan(index('by-a-thread-at-sea'));
    // Every id is unique and named.
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(techniqueNameById[id]).toBeTruthy();
  });

  it('verifies each technique has required properties', () => {
    for (const technique of techniquesInOrder) {
      expect(technique).toHaveProperty('id');
      expect(technique).toHaveProperty('name');
      expect(technique).toHaveProperty('findResult');
      expect(typeof technique.findResult).toBe('function');
    }
  });
});

