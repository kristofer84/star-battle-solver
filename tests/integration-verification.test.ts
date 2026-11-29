import { describe, expect, it } from 'vitest';
import { techniquesInOrder, liveTechniques, techniqueNameById } from '../src/logic/techniques';
import type { TechniqueId } from '../src/types/hints';

describe('Integration Tests: Technique Verification', () => {
  it('verifies all techniques are registered', () => {
    const expectedTechniques: TechniqueId[] = [
      'trivial-marks',
      'cross-empty-patterns',
      'forced-placement',
      'finned-counts',
      'schema-based',
    ];

    expect(techniquesInOrder.length).toBe(5);
    expect(liveTechniques.length).toBe(4);

    const registeredIds = techniquesInOrder.map(t => t.id);

    for (const expectedId of expectedTechniques) {
      expect(registeredIds).toContain(expectedId);
    }
  });

  it('verifies techniques are in correct order', () => {
    const ids = techniquesInOrder.map((t) => t.id);
    const index = (id: TechniqueId) => ids.indexOf(id);

    expect(ids[0]).toBe('trivial-marks');
    // The exclusion family is gone from the registry: exclusion, pressured
    // exclusion, adjacent exclusion, band block deficit and shared row/column are
    // G7, G8, G17, G21 and G18 (see specs/schema-engine.md §3), so the first
    // rows are the basics and the counting row they used to precede.
    expect(index('cross-empty-patterns')).toBeLessThan(index('finned-counts'));
    // The uniqueness and entanglement searches are tier-3 schemas now (G29-G32),
    // so the registry ends with the schema entry.
    const idsWithoutSchema = ids.filter((id) => id !== 'schema-based');
    expect(index('schema-based')).toBe(ids.length - 1);
    for (const id of idsWithoutSchema) expect(index(id)).toBeLessThan(index('schema-based'));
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

