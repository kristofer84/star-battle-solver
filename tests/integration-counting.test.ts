import { describe, expect, it } from 'vitest';
import { DEFAULT_SIZE } from '../src/types/puzzle';
import { techniquesInOrder } from '../src/logic/techniques';
import { G10Schema } from '../src/logic/schemas/schemas/G10_squeeze';
import { G11Schema } from '../src/logic/schemas/schemas/G11_setDifferentials';
import { getSchema, initSchemas } from '../src/logic/schemas/index';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { makeState } from './integration-helpers';

/** Columns 0-4 are region 0, columns 5-9 region 1: a row meets both. */
const HALF_ROW_REGIONS: number[][] = Array.from({ length: DEFAULT_SIZE }, () =>
  Array.from({ length: DEFAULT_SIZE }, (_, col) => (col < 5 ? 0 : 1)),
);

describe('Integration Tests: Counting Category', () => {
  it('identifies composite shapes', async () => {
    // Just verify the technique is registered and can be called
    const hasCompositeShapes = techniquesInOrder.some(t => t.id === 'composite-shapes');
    expect(hasCompositeShapes).toBe(true);
    
    const state = makeState();
    const tech = techniquesInOrder.find(t => t.id === 'composite-shapes');
    if (tech) {
      const result = await tech.findResult(state);
      const hint = result.type === 'hint' ? result.hint : null;
      expect(hint === null || (hint.technique === 'composite-shapes' && Array.isArray(hint.resultCells))).toBe(true);
    }
  });

  it('reaches squeeze through G10_squeeze', async () => {
    // The rule is a schema since port 10 of specs/schema-engine.md. Its registry
    // row is gone, so the check moves to the schema registry and to the rule
    // itself: row 3 needs one more star and only one of its cells can hold it.
    initSchemas();
    expect(getSchema('G10_squeeze')).toBeDefined();

    const state = makeState();
    state.cells[3][0] = 'star';
    for (let col = 1; col < DEFAULT_SIZE; col += 1) {
      if (col !== 5) state.cells[3][col] = 'cross';
    }

    const apps = await G10Schema.apply({ state: puzzleStateToBoardState(state), puzzleState: state });
    const app = apps.find((entry) => entry.params.unitKind === 'row' && entry.params.areaId === 3);
    expect(app).toBeDefined();
    expect(app!.params.forced).toEqual([35]);
  });

  it('identifies finned counts', async () => {
    // Just verify the technique is registered and can be called
    const hasFinnedCounts = techniquesInOrder.some(t => t.id === 'finned-counts');
    expect(hasFinnedCounts).toBe(true);
    
    const state = makeState();
    const tech = techniquesInOrder.find(t => t.id === 'finned-counts');
    if (tech) {
      const result = await tech.findResult(state);
      const hint = result.type === 'hint' ? result.hint : null;
      expect(hint === null || (hint.technique === 'finned-counts' && Array.isArray(hint.resultCells))).toBe(true);
    }
  });

  it('reaches set differentials through G11_setDifferentials', async () => {
    // The rule is a schema since port 11 of specs/schema-engine.md, and the
    // first time it is live: the technique body it replaces was disabled. Row 0
    // has no region-0 cells left outside it, so the stars it still needs are
    // accounted for there and region 1's cells in row 0 cannot take any.
    initSchemas();
    expect(getSchema('G11_setDifferentials')).toBeDefined();

    const state = makeState(HALF_ROW_REGIONS);
    state.cells[0][2] = 'star';
    for (let row = 1; row < DEFAULT_SIZE; row += 1) {
      for (let col = 0; col < 5; col += 1) state.cells[row][col] = 'cross';
    }

    const apps = await G11Schema.apply({ state: puzzleStateToBoardState(state), puzzleState: state });
    const app = apps.find(
      (entry) => entry.params.unitKind === 'row' && entry.params.areaId === 0 && entry.params.regionB === 1,
    );
    expect(app).toBeDefined();
    expect(app!.params.case).toBe('crosses');
    expect(app!.params.forced).toEqual([5, 6, 7, 8, 9]);
  });
});
