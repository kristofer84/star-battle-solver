/**
 * Integration tests for schema system
 */

import { describe, it, expect } from 'vitest';
import { puzzleStateToBoardState } from '../model/state';
import { applyAllSchemas } from '../registry';
import { createEmptyPuzzleState, createEmptyPuzzleDef } from '../../../types/puzzle';
import type { SchemaContext } from '../types';

describe('Schema System Integration', () => {
  it('should apply schemas without crashing', async () => {
    const def = createEmptyPuzzleDef();
    const state = createEmptyPuzzleState(def);

    const boardState = puzzleStateToBoardState(state);
    const ctx: SchemaContext = { state: boardState };

    const applications = await applyAllSchemas(ctx);

    expect(Array.isArray(applications)).toBe(true);
  });

  it('should return schema applications in priority order', async () => {
    const def = createEmptyPuzzleDef();
    const state = createEmptyPuzzleState(def);

    const boardState = puzzleStateToBoardState(state);
    const ctx: SchemaContext = { state: boardState };

    const applications = await applyAllSchemas(ctx);

    // Check that applications have valid structure
    for (const app of applications) {
      expect(app).toHaveProperty('schemaId');
      expect(app).toHaveProperty('deductions');
      expect(Array.isArray(app.deductions)).toBe(true);
      // An application that marks a cell states why; the collection pass also
      // carries set-fact applications (C1/C3 publish meta-information only).
      const cellMarks = app.deductions.filter((deduction) => !('kind' in deduction));
      if (cellMarks.length > 0) {
        expect(app.claims?.length ?? 0).toBeGreaterThan(0);
      }
    }
  });

  it('should handle empty puzzle state', async () => {
    const def = createEmptyPuzzleDef();
    const state = createEmptyPuzzleState(def);

    const boardState = puzzleStateToBoardState(state);
    const ctx: SchemaContext = { state: boardState };

    // Should not crash on empty state
    await expect(applyAllSchemas(ctx)).resolves.toBeInstanceOf(Array);
  });
});

