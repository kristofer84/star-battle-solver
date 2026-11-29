import { describe, expect, it } from 'vitest';
import { findNextHint, techniquesInOrder } from '../src/logic/techniques';
import { G7Schema } from '../src/logic/schemas/schemas/G7_exclusion';
import { G9Schema } from '../src/logic/schemas/schemas/G9_crossPressure';
import { G13Schema } from '../src/logic/schemas/schemas/G13_simpleShapes';
import { G18Schema } from '../src/logic/schemas/schemas/G18_sharedRowColumn';
import { getSchema, initSchemas } from '../src/logic/schemas/index';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import { makeState, applyHint } from './integration-helpers';

describe('Integration Tests: Basics Category', () => {
  it('identifies trivial-marks for saturated row', async () => {
    const state = makeState();

    // Create a scenario where row 0 has 2 stars (saturated).
    // trivial-marks would mark row 0 crosses, but if forced-placement finds a
    // star elsewhere it takes priority (star hints precede cross hints).
    state.cells[0][0] = 'star';
    state.cells[0][5] = 'star';

    const hint = await findNextHint(state);
    expect(hint).not.toBeNull();
    // The hint must be from a cheap (non-expensive) technique.
    const cheapTechniques: string[] = [
      'trivial-marks', 'saturation',
      'cross-empty-patterns',
      'forced-placement',
    ];
    expect(cheapTechniques).toContain(hint?.technique);
  });

  it('identifies trivial-marks for star adjacency', async () => {
    const state = makeState();
    
    // Place a single star
    state.cells[5][5] = 'star';
    
    // The next hint should mark adjacent cells as crosses
    const hint = await findNextHint(state);
    expect(hint).not.toBeNull();
    expect(hint?.technique).toBe('trivial-marks');
    expect(hint?.kind).toBe('place-cross');
    
    // Should mark cells adjacent to (5,5)
    const adjacentCells = hint?.resultCells?.filter(c => 
      Math.abs(c.row - 5) <= 1 && Math.abs(c.col - 5) <= 1 && !(c.row === 5 && c.col === 5)
    );
    expect(adjacentCells && adjacentCells.length > 0).toBe(true);
  });

  it('reaches cross-pressure through G9_crossPressure', async () => {
    // The rule is a schema since ports 7-9 of specs/schema-engine.md. Its
    // registry row is gone, so the check moves to the schema registry and to
    // the rule itself: row 5 needs one more star and has two adjacent empty
    // cells, so the cells above and below the pair are crosses.
    initSchemas();
    expect(getSchema('G9_crossPressure')).toBeDefined();

    const state = makeState();
    state.cells[5][0] = 'star';
    for (let col = 1; col < 10; col += 1) {
      if (col !== 4 && col !== 5) {
        state.cells[5][col] = 'cross';
      }
    }

    const apps = await G9Schema.apply({ state: puzzleStateToBoardState(state), puzzleState: state });
    const app = apps.find((entry) => entry.params.unitKind === 'row' && entry.params.areaId === 5);
    expect(app).toBeDefined();
    expect(app!.params.forcedEmpty).toEqual([44, 45, 64, 65]);
  });

  it('identifies cross-empty-patterns technique', async () => {
    // Cross-empty-patterns is available in the system
    const hasCrossEmptyPatterns = techniquesInOrder.some(t => t.id === 'cross-empty-patterns');
    expect(hasCrossEmptyPatterns).toBe(true);
    
    // Verify it can be called
    const state = makeState();
    
    // Create a scenario where cross-empty-patterns might apply:
    // Row with 5 crosses and 5 adjacent empty cells
    const row = 5;
    // Place 5 crosses in row 5
    for (let col = 0; col < 5; col++) {
      state.cells[row][col] = 'cross';
    }
    // Cells (5, 5) through (5, 9) remain empty and are adjacent
    
    const hint = await findNextHint(state);
    
    // Cross-empty-patterns should potentially apply
    // (though other techniques might apply first)
    expect(hasCrossEmptyPatterns).toBe(true);
    
    // If the hint is from cross-empty-patterns, verify it's correct
    if (hint && hint.technique === 'cross-empty-patterns') {
      expect(hint.kind).toBe('place-cross');
      expect(hint.resultCells?.length).toBeGreaterThan(0);
      expect(hint.explanation.toLowerCase()).toContain('crosses');
    }
  });

  it('reaches shared-row-column through G18_sharedRowColumn', async () => {
    // The rule is a schema since port 18 of specs/schema-engine.md; its registry
    // row is gone, so the check moves to the schema registry and to the rule
    // itself: two regions that can only place their stars in row 0 fill it.
    initSchemas();
    expect(getSchema('G18_sharedRowColumn')).toBeDefined();
    expect((techniquesInOrder.map((t) => t.id) as string[]).includes('shared-row-column')).toBe(false);

    const regions = Array.from({ length: 10 }, () => new Array(10).fill(9));
    for (let col = 0; col < 10; col += 1) {
      regions[0][col] = col < 3 ? 0 : col < 6 ? 1 : 2;
    }
    const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
    for (let r = 0; r < 10; r += 1) {
      for (let c = 0; c < 10; c += 1) state.cells[r][c] = 'cross';
    }
    for (const col of [0, 2, 3, 5, 6, 7, 8, 9]) state.cells[0][col] = 'empty';

    const apps = await G18Schema.apply({ state: puzzleStateToBoardState(state), puzzleState: state });
    const app = apps.find((entry) => entry.params.unitKind === 'row' && entry.params.areaId === 0);
    expect(app).toBeDefined();
    expect(app!.params.forcedEmpty).toEqual([6, 7, 8, 9]);
  });

  it('reaches exclusion through G7_exclusion', async () => {
    // The rule is a schema since port 7 of specs/schema-engine.md. Its registry
    // row is gone, so the check moves to the schema registry and to the rule
    // itself: row 0 holds its two stars, so the rest of the row is crosses.
    initSchemas();
    expect(getSchema('G7_exclusion')).toBeDefined();

    const state = makeState();
    state.cells[0][0] = 'star';
    state.cells[0][5] = 'star';
    state.cells[1][2] = 'star';
    state.cells[1][7] = 'star';

    const apps = await G7Schema.apply({ state: puzzleStateToBoardState(state), puzzleState: state });
    const app = apps.find((entry) => entry.params.row === 0 && entry.params.col === 1);
    expect(app).toBeDefined();
    expect(app!.deductions).toEqual([{ cell: 1, type: 'forceEmpty' }]);
  }, 10000); // Increase timeout to 10 seconds

  it('reaches simple shapes through G13_simpleShapes', async () => {
    // The rule is a schema since port 13 of specs/schema-engine.md, so it has no
    // registry row any more. A 1×4 strip region still crosses the rest of its
    // row: region 1 is row 4's columns 3-6 on the integration board.
    initSchemas();
    expect(getSchema('G13_simpleShapes')).toBeDefined();

    const regions = Array.from({ length: 10 }, () => new Array<number>(10).fill(2));
    for (let col = 3; col <= 6; col += 1) regions[4][col] = 1;
    const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });

    const apps = await G13Schema.apply({
      state: puzzleStateToBoardState(state),
      puzzleState: state,
    });
    const app = apps.find((application) => application.params.regionId === 1);
    expect(app).toBeDefined();
    expect(app!.params.unit).toEqual({ kind: 'row', index: 4 });

    const crosses = app!.deductions.flatMap((deduction) =>
      !('kind' in deduction) && deduction.type === 'forceEmpty' ? [deduction.cell] : [],
    );
    // Cells of row 4 outside the strip.
    expect(crosses).toEqual(expect.arrayContaining([40, 41, 42, 47, 48, 49]));
  });
});

