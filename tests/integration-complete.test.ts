import { describe, expect, it } from 'vitest';
import { DEFAULT_SIZE, DEFAULT_STARS_PER_UNIT } from '../src/types/puzzle';
import { findNextHint } from '../src/logic/techniques';
import type { TechniqueId } from '../src/types/hints';
import { makeState, applyHint } from './integration-helpers';

describe('Integration Tests: Complete Puzzle Solving', () => {
  it('can make progress on an empty puzzle using basic techniques', async () => {
    var start = performance.now();
    const state = makeState();
    console.error('a', performance.now() - start)
    
    let hintsApplied = 0;
    const maxHints = 30; // Reduced from 50
    let previousStateHash = '';
    let noProgressCount = 0;
    const maxNoProgress = 3;
    
    for (let i = 0; i < maxHints; i++) {
      console.error('b0', performance.now() - start)
      const hint = await findNextHint(state);
      if (!hint) break;
      console.error('b1', performance.now() - start)
      
      // Check progress
      const stateHash = JSON.stringify(state.cells);
      if (stateHash === previousStateHash) {
        noProgressCount++;
        if (noProgressCount >= maxNoProgress) break;
      } else {
        noProgressCount = 0;
        previousStateHash = stateHash;
      }
      
      // Apply the hint
      if (hint.resultCells && Array.isArray(hint.resultCells)) {
        for (const cell of hint.resultCells) {
          const value = hint.kind === 'place-star' ? 'star' : 'cross';
          state.cells[cell.row][cell.col] = value;
        }
        hintsApplied++;
      }
    }
    
    // Should be able to apply at least some hints
    console.error('c', performance.now() - start)
    
    expect(hintsApplied).toBeGreaterThan(0);
  });

  it('applies techniques in correct order', async () => {
    const state = makeState();

    // Create a state where multiple techniques could apply
    state.cells[0][0] = 'star';
    state.cells[0][5] = 'star';

    const hint = await findNextHint(state);
    expect(hint).not.toBeNull();

    // Every rule is a schema since port 35 (trivial-marks G34, cross-empty
    // patterns G33, forced placement G35), so the schema pass answers.
    expect(hint?.technique).toBe('schema-based');
  });

  it('respects technique priority ordering', async () => {
    const state = makeState();
    
    const techniqueOrder: TechniqueId[] = [];
    let previousStateHash = '';
    let noProgressCount = 0;
    const maxIterations = 50; // Reduced from 100
    const maxNoProgress = 3;
    
    for (let i = 0; i < maxIterations; i++) {
      const hint = await findNextHint(state);
      if (!hint) break;
      
      // Check progress
      const stateHash = JSON.stringify(state.cells);
      if (stateHash === previousStateHash) {
        noProgressCount++;
        if (noProgressCount >= maxNoProgress) break;
      } else {
        noProgressCount = 0;
        previousStateHash = stateHash;
      }
      
      techniqueOrder.push(hint.technique);
      const applied = await applyHint(state);
      if (!applied) break;
    }
    
    // Verify that earlier techniques appear before later ones. The basics and
    // the counting rules are schemas now (trivial-marks G34, square-counting
    // G12, composite-shapes G14), so the only live row is the schema pass.
    const basicTechniques: TechniqueId[] = [
      'schema-based',
    ];

    const countingTechniques: TechniqueId[] = [
      'finned-counts',
    ];
    
    // If we see any counting technique, we should have seen basic techniques first
    const firstCountingIndex = techniqueOrder.findIndex(t => 
      countingTechniques.includes(t)
    );
    
    if (firstCountingIndex !== -1) {
      // Check that we used some basic techniques before counting
      const techniquesBeforeCounting = techniqueOrder.slice(0, firstCountingIndex);
      const hasBasicTechniques = techniquesBeforeCounting.some(t => 
        basicTechniques.includes(t)
      );
      
      expect(hasBasicTechniques).toBe(true);
    }
  });

  it('handles partially solved puzzles correctly', async () => {
    const state = makeState();
    
    // Fill in a valid partial solution. The marks used to be (2,1) and (2,6);
    // (2,1) touches (1,2) diagonally, which makes the position uncompletable, and
    // since port 35 the solver declines to mark such a board (`mainSolver`
    // validates the board after every proposed move, and the schema pass is the
    // only row). (2,4) and (2,9) keep the same shape without the contact.
    state.cells[0][0] = 'star';
    state.cells[0][5] = 'star';
    state.cells[1][2] = 'star';
    state.cells[1][7] = 'star';
    state.cells[2][4] = 'star';
    state.cells[2][9] = 'star';
    
    // Mark some cells as crosses
    state.cells[0][1] = 'cross';
    state.cells[0][2] = 'cross';
    state.cells[1][0] = 'cross';
    state.cells[1][1] = 'cross';
    
    // Should still be able to find hints
    const hint = await findNextHint(state);
    expect(hint).not.toBeNull();
  });

  it('returns null when no techniques apply', async () => {
    const state = makeState();
    
    // Create a complete valid solution
    // This is complex, so we'll just test that null is returned appropriately
    // by filling the entire grid with crosses (invalid but tests the null case)
    for (let r = 0; r < DEFAULT_SIZE; r++) {
      for (let c = 0; c < DEFAULT_SIZE; c++) {
        state.cells[r][c] = 'cross';
      }
    }
    
    const hint = await findNextHint(state);
    // With all crosses, no technique should apply
    expect(hint).toBeNull();
  });

  it('can solve multiple steps in sequence', async () => {
    const state = makeState();
    
    const appliedTechniques: TechniqueId[] = [];
    let previousStateHash = '';
    let noProgressCount = 0;
    const maxSteps = 100; // Reduced from 300
    const maxNoProgress = 3;
    
    for (let i = 0; i < maxSteps; i++) {
      const hint = await findNextHint(state);
      if (!hint) break;
      
      // Check progress
      const stateHash = JSON.stringify(state.cells);
      if (stateHash === previousStateHash) {
        noProgressCount++;
        if (noProgressCount >= maxNoProgress) break;
      } else {
        noProgressCount = 0;
        previousStateHash = stateHash;
      }
      
      appliedTechniques.push(hint.technique);
      
      // Apply the hint
      if (hint.resultCells && Array.isArray(hint.resultCells)) {
        for (const cell of hint.resultCells) {
          const value = hint.kind === 'place-star' ? 'star' : 'cross';
          state.cells[cell.row][cell.col] = value;
        }
      }
    }
    
    // Should have applied several hints in a row without stalling.
    expect(appliedTechniques.length).toBeGreaterThan(1);

    // Every one of them comes from the schema pass: since port 35 the registry
    // has a single live row (`schema-based`), so "multiple different techniques"
    // is no longer a property the walk can have. The diversity this test used to
    // see lives inside the pass, as the schema that answered (`G1`-`G35`).
    expect(new Set(appliedTechniques)).toEqual(new Set<TechniqueId>(['schema-based']));
  });
});

describe('Integration Tests: Guide Example Sequences', () => {
  it('solves a basics-focused puzzle sequence', async () => {
    const state = makeState();
    
    const techniquesUsed: TechniqueId[] = [];
    let previousStateHash = '';
    let noProgressCount = 0;
    const maxSteps = 50; // Reduced from 100
    const maxNoProgress = 3;
    
    for (let i = 0; i < maxSteps; i++) {
      const hint = await findNextHint(state);
      if (!hint) break;
      
      // Check progress
      const stateHash = JSON.stringify(state.cells);
      if (stateHash === previousStateHash) {
        noProgressCount++;
        if (noProgressCount >= maxNoProgress) break;
      } else {
        noProgressCount = 0;
        previousStateHash = stateHash;
      }
      
      techniquesUsed.push(hint.technique);
      const applied = await applyHint(state);
      if (!applied) break;
    }
    
    // Should use basic techniques (the schema pass carries them since port 35)
    const basicTechniques: TechniqueId[] = [
      'schema-based',
    ];
    
    const usedBasicTechniques = techniquesUsed.filter(t => basicTechniques.includes(t));
    expect(usedBasicTechniques.length).toBeGreaterThan(0);
  });

  it('demonstrates technique progression through categories', async () => {
    const state = makeState();
    
    const techniquesUsed: TechniqueId[] = [];
    let previousStateHash = '';
    let noProgressCount = 0;
    const maxSteps = 100; // Reduced from 300
    const maxNoProgress = 3;
    
    for (let i = 0; i < maxSteps; i++) {
      const hint = await findNextHint(state);
      if (!hint) break;
      
      // Check progress
      const stateHash = JSON.stringify(state.cells);
      if (stateHash === previousStateHash) {
        noProgressCount++;
        if (noProgressCount >= maxNoProgress) break;
      } else {
        noProgressCount = 0;
        previousStateHash = stateHash;
      }
      
      techniquesUsed.push(hint.technique);
      const applied = await applyHint(state);
      if (!applied) break;
    }
    
    // The walk keeps producing hints. It cannot show several technique *ids*:
    // the schema pass is the only live row since port 35, and the categories
    // this test used to distinguish (basics, counting, shapes) are now tiers
    // inside that pass.
    expect(techniquesUsed.length).toBeGreaterThan(1);
    expect(new Set(techniquesUsed)).toEqual(new Set<TechniqueId>(['schema-based']));
  });

  it('verifies hints are sound throughout solving', async () => {
    const state = makeState();
    
    let previousStateHash = '';
    let noProgressCount = 0;
    const maxSteps = 100; // Reduced from 200
    const maxNoProgress = 3;
    
    for (let i = 0; i < maxSteps; i++) {
      const hint = await findNextHint(state);
      if (!hint) break;
      
      // Check progress
      const stateHash = JSON.stringify(state.cells);
      if (stateHash === previousStateHash) {
        noProgressCount++;
        if (noProgressCount >= maxNoProgress) break;
      } else {
        noProgressCount = 0;
        previousStateHash = stateHash;
      }
      
      // Verify hint has required properties
      expect(hint.technique).toBeTruthy();
      expect(hint.kind).toMatch(/^(place-star|place-cross)$/);
      expect(hint.resultCells?.length).toBeGreaterThan(0);
      expect(hint.explanation).toBeTruthy();
      
      // Apply hint
      const applied = await applyHint(state);
      if (!applied) break;
      
      // Verify state remains valid (no unit has more than 2 stars)
      for (let row = 0; row < DEFAULT_SIZE; row++) {
        let rowStars = 0;
        for (let col = 0; col < DEFAULT_SIZE; col++) {
          if (state.cells[row][col] === 'star') rowStars++;
        }
        expect(rowStars).toBeLessThanOrEqual(DEFAULT_STARS_PER_UNIT);
      }
      
      for (let col = 0; col < DEFAULT_SIZE; col++) {
        let colStars = 0;
        for (let row = 0; row < DEFAULT_SIZE; row++) {
          if (state.cells[row][col] === 'star') colStars++;
        }
        expect(colStars).toBeLessThanOrEqual(DEFAULT_STARS_PER_UNIT);
      }
    }
  });

  it('handles mixed technique requirements', async () => {
    const state = makeState();
    
    // Apply many hints and track how far the walk gets
    let steps = 0;
    const techniquesUsed = new Set<TechniqueId>();
    let previousStateHash = '';
    let noProgressCount = 0;
    const maxSteps = 100; // Reduced from 300
    const maxNoProgress = 3;
    
    for (let i = 0; i < maxSteps; i++) {
      const hint = await findNextHint(state);
      if (!hint) break;
      
      // Check progress
      const stateHash = JSON.stringify(state.cells);
      if (stateHash === previousStateHash) {
        noProgressCount++;
        if (noProgressCount >= maxNoProgress) break;
      } else {
        noProgressCount = 0;
        previousStateHash = stateHash;
      }
      
      techniquesUsed.add(hint.technique);
      const applied = await applyHint(state);
      if (!applied) break;
      steps += 1;
    }
    
    // The walk must produce hints for a while, all of them from the schema pass
    // (the only live registry row since port 35; see the note above).
    expect(steps).toBeGreaterThan(2);
    expect(techniquesUsed).toEqual(new Set<TechniqueId>(['schema-based']));
  });
});
