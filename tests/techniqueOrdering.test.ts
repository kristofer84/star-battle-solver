import { describe, it, expect } from 'vitest';
import {
  techniquesInOrder,
  liveTechniques,
  cheapTier,
  expensiveTier,
  hintSelectionOrder,
  techniqueNameById,
  findNextHint,
} from '../src/logic/techniques';
import type { TechniqueId } from '../src/types/hints';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import { TEST_REGIONS } from './testBoard';

describe('Technique Ordering', () => {
  it('orders techniques from cheap basics to expensive search', () => {
    const ids = techniquesInOrder.map((t) => t.id);

    // No duplicates, and nothing silently missing from the name table.
    expect(new Set(ids).size).toBe(ids.length);

    // Basics first: the cheapest always-applicable rules lead. `simple-shapes`
    // is G13_simpleShapes since port 13 of specs/schema-engine.md.
    expect(ids[0]).toBe('trivial-marks');
    // The whole exclusion family is schemas now (exclusion G7, pressured
    // exclusion G8, adjacent exclusion G17, shared row/column G18, band block
    // deficit G21), so the basics are followed by the pattern rows.
    expect(ids[1]).toBe('cross-empty-patterns');

    // Cheap rules come before the counting rules.
    const index = (id: TechniqueId) => ids.indexOf(id);
    expect(index('cross-empty-patterns')).toBeLessThan(index('finned-counts'));

    // The search-shaped rules (by-a-thread-at-sea, at-sea, by-a-thread,
    // entanglement-patterns, entanglement) are tier-3 schemas now, so the schema
    // entry is the last row.
    expect(index('schema-based')).toBe(ids.length - 1);

    // Registered-but-disabled rows are named, and liveTechniques excludes them.
    const disabled = techniquesInOrder.filter((t) => t.disabled).map((t) => t.id).sort();
    expect(disabled).toEqual(['finned-counts']);
    expect(liveTechniques.length).toBe(techniquesInOrder.length - disabled.length);
  });

  it('selects by tier first, then registry row — never by hint kind', () => {
    const selection = hintSelectionOrder.map((t) => t.id);

    // The selection order is exactly the cheap tier followed by the expensive
    // tier, and together they cover every live technique once.
    expect(selection).toEqual([...cheapTier.map((t) => t.id), ...expensiveTier.map((t) => t.id)]);
    expect([...selection].sort()).toEqual(liveTechniques.map((t) => t.id).sort());
    expect(new Set(selection).size).toBe(selection.length);

    // Cheap tier first, and nothing expensive sneaks in before it is exhausted.
    const firstExpensive = selection.findIndex((id) => expensiveTier.some((t) => t.id === id));
    expect(firstExpensive).toBe(cheapTier.length);
    for (let i = 0; i < cheapTier.length; i += 1) {
      expect(expensiveTier.some((t) => t.id === selection[i])).toBe(false);
    }

    // Within a tier the registry row decides, so two techniques that both fire
    // in the same tier resolve to the earlier row, deterministically.
    const registryIndex = (id: TechniqueId) => techniquesInOrder.findIndex((t) => t.id === id);
    for (const tier of [cheapTier, expensiveTier]) {
      const rows = tier.map((t) => registryIndex(t.id));
      expect(rows).toEqual([...rows].sort((a, b) => a - b));
    }

    // The first row is the baseline rule and the last is the schema pass, which
    // runs the tier-3 search rules: no hoist, no reordering by expected hint
    // quality.
    expect(selection[0]).toBe('trivial-marks');
    expect(selection[selection.length - 1]).toBe('schema-based');
  });

  it('returns the first hint of any kind, without holding a cross back for a star', async () => {
    // Regression for review P1-5. On this state the first registry row
    // (trivial-marks) yields five crosses while a later row yields a star at
    // R10C10. The old star hoist returned the star, a kind preference the
    // documented ordering does not have.
    const def = createEmptyPuzzleDef();
    def.regions = TEST_REGIONS;
    const state = createEmptyPuzzleState(def);

    const marks: Array<[number, number, 'star' | 'cross']> = [
      [2, 4, 'star'],
      [1, 5, 'cross'], [2, 3, 'cross'], [2, 7, 'cross'], [3, 4, 'cross'], [3, 9, 'cross'],
      [4, 2, 'cross'], [4, 5, 'cross'], [7, 7, 'cross'], [8, 6, 'cross'], [8, 9, 'cross'], [9, 4, 'cross'],
    ];
    for (const [row, col, value] of marks) state.cells[row][col] = value;

    const hint = await findNextHint(state);
    expect(hint).not.toBeNull();
    expect(hint?.technique).toBe('trivial-marks');
    expect(hint?.kind).toBe('place-cross');
    expect(
      hint!.resultCells.map((c) => `${c.row},${c.col}`).sort(),
    ).toEqual(['1,3', '1,4', '2,5', '3,3', '3,5']);
  });

  it('should have all technique IDs mapped to names', () => {
    // `square-counting` is still in the union (HintPanel.vue's formatBlock
    // compares against it) but is no longer a registry row: G12_squareCounting
    // is the rule now.
    const allTechniqueIds: TechniqueId[] = [
      'trivial-marks',
      'square-counting',
      'cross-empty-patterns',
      'forced-placement',
      'finned-counts',
      'schema-based',
    ];

    for (const id of allTechniqueIds) {
      expect(techniqueNameById[id]).toBeDefined();
      expect(typeof techniqueNameById[id]).toBe('string');
      expect(techniqueNameById[id].length).toBeGreaterThan(0);
    }
  });

  it('keeps the registered and live counts explicit', () => {
    // 37 registry rows minus saturation, which duplicated trivial-marks, minus
    // locked-line, adjacent-row-col, undercounting, overcounting and
    // partial-overcounting: G3–G6 are schemas now, minus pressured-exclusion and
    // cross-pressure, which are G8 and G9, minus exclusion, which is G7, minus
    // squeeze and set-differentials, which are G10 and G11, and minus
    // locked-outside-footprint and by-a-thread, which are G15 and G16, and minus
    // square-counting, simple-shapes and composite-shapes, which are G12, G13
    // and G14, minus adjacent-exclusion and shared-row-column, which are G17 and
    // G18, and minus kissing-ls, the-m, pressured-ts, fish and n-rooks, which
    // are G22-G26, minus region-candidates, partial-undercounting and
    // band-block-deficit, which are G19-G21, minus line-case-split and
    // forcing-chains, which are G28 and G27 branch schemas, and minus
    // entanglement-patterns and entanglement, which are G29 and G30.
    expect(techniquesInOrder).toHaveLength(5);
    // finned-counts is the one registered body that still returns null.
    expect(liveTechniques).toHaveLength(4);
  });

  it('should have unique technique IDs', () => {
    const ids = techniquesInOrder.map(t => t.id);
    const uniqueIds = new Set(ids);
    expect(uniqueIds.size).toBe(ids.length);
  });

  it('should have all techniques with valid findResult functions', () => {
    for (const technique of techniquesInOrder) {
      expect(technique.findResult).toBeDefined();
      expect(typeof technique.findResult).toBe('function');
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
    // Selection is monotone: the first row that yields a hint of any kind wins,
    // and that row is in the cheap tier. A star from a later row does not
    // outrank an earlier cross (see the hoist regression below).
    const cheapTechniques: TechniqueId[] = [
      'trivial-marks',
      'cross-empty-patterns',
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
    // TEST_REGIONS has region 8 entirely in column 7, so the G3 locked-line
    // schema fires even on an empty board.
    // A meaningful "no techniques" test would require a fully solved puzzle state.
    const def = createEmptyPuzzleDef();
    def.regions = TEST_REGIONS;
    const state = createEmptyPuzzleState(def);

    const hint = await findNextHint(state);
    expect(hint).toBeNull();
  });
});
