import { describe, expect, it } from 'vitest';
import { techniquesInOrder, liveTechniques, techniqueNameById } from '../src/logic/techniques';
import type { TechniqueId } from '../src/types/hints';

describe('Integration Tests: Technique Verification', () => {
  it('verifies all techniques are registered', () => {
    const expectedTechniques: TechniqueId[] = [
      'trivial-marks',
      'simple-shapes',
      'adjacent-exclusion',
      'band-block-deficit',
      'shared-row-column',
      'cross-empty-patterns',
      'forced-placement',
      'line-case-split',
      'locked-outside-footprint',
      'square-counting',
      'finned-counts',
      'composite-shapes',
      'at-sea',
      'kissing-ls',
      'the-m',
      'pressured-ts',
      'fish',
      'n-rooks',
      'schema-based',
      'entanglement-patterns',
      'entanglement',
      'by-a-thread',
      'by-a-thread-at-sea',
    ];

    expect(techniquesInOrder.length).toBe(26);
    expect(liveTechniques.length).toBe(25);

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
    expect(index('adjacent-exclusion')).toBeLessThan(index('locked-outside-footprint'));
    expect(index('by-a-thread')).toBeGreaterThan(index('schema-based'));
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

