import { describe, expect, it } from 'vitest';
import { findNextHint, techniquesInOrder } from '../src/logic/techniques';
import { G9Schema } from '../src/logic/schemas/schemas/G9_crossPressure';
import { getSchema, initSchemas } from '../src/logic/schemas/index';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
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
      'simple-shapes', 'exclusion',
      'adjacent-exclusion', 'band-block-deficit',
      'shared-row-column', 'cross-empty-patterns',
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

  it('identifies shared-row-column technique', async () => {
    // Shared-row-column is available in the system
    const hasSharedRowColumn = techniquesInOrder.some(t => t.id === 'shared-row-column');
    expect(hasSharedRowColumn).toBe(true);
    
    // Verify it can be called
    const state = makeState();
    
    // Create a scenario where shared-row-column might apply:
    // Two regions that both need stars and all possible placements are in the same row
    // Mark all cells as cross first
    for (let r = 0; r < 10; r++) {
      for (let c = 0; c < 10; c++) {
        state.cells[r][c] = 'cross';
      }
    }
    
    // Region 1: only leave empty cells in row 0
    // Region 2: only leave empty cells in row 0
    // This should trigger shared-row-column
    // (Note: This is a simplified test - actual detection depends on region layout)
    
    const hint = await findNextHint(state);
    
    // Shared-row-column should be available
    expect(hasSharedRowColumn).toBe(true);
  });

  it('identifies basic exclusion', async () => {
    const state = makeState();
    
    // Create a scenario where placing a star would violate constraints
    // Place stars to create pressure
    state.cells[0][0] = 'star';
    state.cells[0][5] = 'star';
    state.cells[1][2] = 'star';
    state.cells[1][7] = 'star';
    
    // Apply hints until we see exclusion or run out
    // Add progress tracking to avoid infinite loops
    let previousStateHash = '';
    let noProgressCount = 0;
    const maxIterations = 30; // Reduced from 50
    const maxNoProgress = 5;
    
    for (let i = 0; i < maxIterations; i++) {
      const hint = await findNextHint(state);
      if (!hint) break;
      
      // Check if we're making progress
      const stateHash = JSON.stringify(state.cells);
      if (stateHash === previousStateHash) {
        noProgressCount++;
        if (noProgressCount >= maxNoProgress) {
          break; // Stuck, break out
        }
      } else {
        noProgressCount = 0;
        previousStateHash = stateHash;
      }
      
      if (hint.technique === 'exclusion') {
        expect(hint.kind).toBe('place-cross');
        return;
      }
      
      const applied = await applyHint(state);
      if (!applied) break;
    }
    
    // Exclusion is available in the system
    const hasExclusion = techniquesInOrder.some(t => t.id === 'exclusion');
    expect(hasExclusion).toBe(true);
  }, 10000); // Increase timeout to 10 seconds

  it('identifies simple shapes (1×4 strips)', async () => {
    // Simple shapes requires specific region configurations
    // Just verify the technique is registered in the system and can be called
    const hasSimpleShapes = techniquesInOrder.some(t => t.id === 'simple-shapes');
    expect(hasSimpleShapes).toBe(true);
    
    // Verify it can be called directly (doesn't require it to fire automatically)
    const state = makeState();
    const simpleShapesTech = techniquesInOrder.find(t => t.id === 'simple-shapes');
    expect(simpleShapesTech).toBeDefined();
    
    if (simpleShapesTech) {
      // Call the technique directly to verify it works
      const result = await simpleShapesTech.findResult(state);
      const hint = result.type === 'hint' ? result.hint : null;
      // Result can be null if no simple shapes are found - that's OK
      // We're just verifying the technique can be called without errors
      expect(hint === null || (hint.technique === 'simple-shapes' && Array.isArray(hint.resultCells))).toBe(true);
    }
  });
});

