import { describe, it, expect } from 'vitest';
import { techniquesInOrder, liveTechniques, techniqueNameById, findNextHint } from '../src/logic/techniques';
import type { TechniqueId } from '../src/types/hints';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import { TEST_REGIONS } from './testBoard';

describe('Technique Ordering', () => {
  it('orders techniques from cheap basics to expensive search', () => {
    const ids = techniquesInOrder.map((t) => t.id);

    // No duplicates, and nothing silently missing from the name table.
    expect(new Set(ids).size).toBe(ids.length);

    // Basics first: the cheapest always-applicable rules lead.
    expect(ids[0]).toBe('trivial-marks');
    expect(ids.slice(0, 3)).toEqual(['trivial-marks', 'locked-line', 'adjacent-row-col']);

    // O(n^2) exclusion-family rules come before the counting rules.
    const index = (id: TechniqueId) => ids.indexOf(id);
    expect(index('exclusion')).toBeLessThan(index('undercounting'));
    expect(index('pressured-exclusion')).toBeLessThan(index('overcounting'));

    // Search-shaped techniques come last, after the cheap pattern rules.
    for (const id of ['by-a-thread', 'by-a-thread-at-sea', 'entanglement'] as TechniqueId[]) {
      expect(index(id)).toBeGreaterThan(index('schema-based'));
    }

    // Registered-but-disabled rows are named, and liveTechniques excludes them.
    const disabled = techniquesInOrder.filter((t) => t.disabled).map((t) => t.id).sort();
    expect(disabled).toEqual(['finned-counts', 'set-differentials']);
    expect(liveTechniques.length).toBe(techniquesInOrder.length - disabled.length);
  });

  it('should have all technique IDs mapped to names', () => {
    const allTechniqueIds: TechniqueId[] = [
      'trivial-marks',
      'locked-line',
      'adjacent-row-col',
      'two-by-two',
      'exact-fill',
      'simple-shapes',
      'exclusion',
      'pressured-exclusion',
      'adjacent-exclusion',
      'band-block-deficit',
      'shared-row-column',
      'cross-empty-patterns',
      'cross-pressure',
      'forced-placement',
      'line-case-split',
      'undercounting',
      'overcounting',
      'square-counting',
      'finned-counts',
      'composite-shapes',
      'squeeze',
      'set-differentials',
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

    for (const id of allTechniqueIds) {
      expect(techniqueNameById[id]).toBeDefined();
      expect(typeof techniqueNameById[id]).toBe('string');
      expect(techniqueNameById[id].length).toBeGreaterThan(0);
    }
  });

  it('keeps the registered and live counts explicit', () => {
    // 39 registry rows minus saturation, which duplicated trivial-marks.
    expect(techniquesInOrder).toHaveLength(38);
    // finned-counts and set-differentials are registered bodies that return null.
    expect(liveTechniques).toHaveLength(36);
  });

  it('should have unique technique IDs', () => {
    const ids = techniquesInOrder.map(t => t.id);
    const uniqueIds = new Set(ids);
    expect(uniqueIds.size).toBe(ids.length);
  });

  it('should have all techniques with valid findHint functions', () => {
    for (const technique of techniquesInOrder) {
      expect(technique.findHint).toBeDefined();
      expect(typeof technique.findHint).toBe('function');
    }
  });

  it('should return hint from earliest applicable technique when multiple techniques apply', async () => {
    const def = createEmptyPuzzleDef();
    def.regions = TEST_REGIONS;
    const state = createEmptyPuzzleState(def);

    state.cells[0][0] = 'star';
    state.cells[0][5] = 'star';
    state.cells[2][2] = 'star';
    state.cells[2][3] = 'cross';
    state.cells[3][2] = 'cross';

    const hint = await findNextHint(state);
    expect(hint).not.toBeNull();
    // Star placements take priority over crosses. The hint should come from a
    // cheap (non-expensive) technique — either a star-placing one or the
    // earliest cross-placing one if no star is forced.
    const cheapTechniques: TechniqueId[] = [
      'trivial-marks', 'locked-line', 'adjacent-row-col',
      'two-by-two', 'exact-fill', 'simple-shapes', 'exclusion',
      'pressured-exclusion', 'adjacent-exclusion', 'band-block-deficit',
      'shared-row-column', 'cross-empty-patterns', 'cross-pressure',
      'forced-placement',
    ];
    expect(cheapTechniques).toContain(hint?.technique);
  });

  it('should verify technique ordering with specific example', async () => {
    const def = createEmptyPuzzleDef();
    def.regions = TEST_REGIONS;
    const state = createEmptyPuzzleState(def);

    // One star placed — row not yet saturated, so trivial-marks only marks
    // adjacency crosses. forced-placement won't fire (no unit is that tight).
    state.cells[5][5] = 'star';

    const hint = await findNextHint(state);
    expect(hint).not.toBeNull();
    expect(hint?.technique).toBe('trivial-marks');
    expect(hint?.kind).toBe('place-cross');
  });

  it.skip('should return null when no techniques apply', async () => {
    // TEST_REGIONS has region 8 entirely in column 7, so locked-line fires even on an empty board.
    // A meaningful "no techniques" test would require a fully solved puzzle state.
    const def = createEmptyPuzzleDef();
    def.regions = TEST_REGIONS;
    const state = createEmptyPuzzleState(def);

    const hint = await findNextHint(state);
    expect(hint).toBeNull();
  });
});
