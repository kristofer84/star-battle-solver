import { describe, expect, it } from 'vitest';
import { techniquesInOrder, liveTechniques, techniqueNameById } from '../src/logic/techniques';
import type { TechniqueId } from '../src/types/hints';

describe('Integration Tests: Technique Verification', () => {
  it('verifies all techniques are registered', () => {
    // Port 35 leaves two rows: the disabled finned-counts body and the schema
    // pass, which now carries every rule (trivial-marks is G34, cross-empty
    // patterns G33, forced placement G35).
    const expectedTechniques: TechniqueId[] = [
      'finned-counts',
      'schema-based',
    ];

    expect(techniquesInOrder.length).toBe(2);
    expect(liveTechniques.length).toBe(1);

    const registeredIds = techniquesInOrder.map(t => t.id);

    for (const expectedId of expectedTechniques) {
      expect(registeredIds).toContain(expectedId);
    }
  });

  it('verifies techniques are in correct order', () => {
    const ids = techniquesInOrder.map((t) => t.id);
    const index = (id: TechniqueId) => ids.indexOf(id);

    // The exclusion family, the basics and the projection rules are gone from the
    // registry: exclusion, pressured exclusion, adjacent exclusion, band block
    // deficit and shared row/column are G7, G8, G17, G21 and G18, the basics are
    // G34/G33/G35 (see specs/schema-engine.md §3), so the counting row is the
    // first live row and the schema pass is the last.
    expect(ids[0]).toBe('finned-counts');
    expect(index('finned-counts')).toBeLessThan(index('schema-based'));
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

