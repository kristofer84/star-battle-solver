import { describe, expect, it } from 'vitest';
import { G9Schema } from '../src/logic/schemas/schemas/G9_crossPressure';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderExplanation } from '../src/logic/schemas/explanations/templates';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';
import { getAllSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';

const ctxOf = (state: PuzzleState) => ({ state: puzzleStateToBoardState(state), puzzleState: state });

/** Empty ten-by-ten board; regions do not matter to this rule. */
function emptyBoard(): PuzzleState {
  return createEmptyPuzzleState(createEmptyPuzzleDef());
}

function crossRow(state: PuzzleState, row: number, cols: number[]): void {
  for (const col of cols) state.cells[row][col] = 'cross';
}

function crossCol(state: PuzzleState, col: number, rows: number[]): void {
  for (const row of rows) state.cells[row][col] = 'cross';
}

/** The application for one unit, or undefined. */
function appFor(apps: SchemaApplication[], unitKind: string, areaId: number): SchemaApplication | undefined {
  return apps.find((app) => app.params.unitKind === unitKind && app.params.areaId === areaId);
}

function deductionCells(app: SchemaApplication): Array<{ cell: number; type: string }> {
  return app.deductions
    .filter((deduction): deduction is { cell: number; type: 'forceStar' | 'forceEmpty' } => !('kind' in deduction))
    .map((deduction) => ({ cell: deduction.cell, type: deduction.type }));
}

describe('G9_crossPressure', () => {
  describe('one of two: cross placement', () => {
    it('crosses the cells above and below a pair of adjacent empty cells in a row', async () => {
      const state = emptyBoard();
      state.cells[5][0] = 'star';
      crossRow(state, 5, [1, 2, 3, 6, 7, 8, 9]);

      const app = appFor(await G9Schema.apply(ctxOf(state)), 'row', 5);
      expect(app).toBeDefined();
      expect(app!.params.case).toBe('pairNeighbours');
      expect(app!.deductions).toEqual([
        { kind: 'exclusive-set', cells: [54, 55], starsRequired: 1 },
        { cell: 44, type: 'forceEmpty' },
        { cell: 45, type: 'forceEmpty' },
        { cell: 64, type: 'forceEmpty' },
        { cell: 65, type: 'forceEmpty' },
      ]);

      expect(renderExplanation(app!.explanation, ctxOf(state))).toEqual([
        'Row 6 needs 1 more star and its only 2 empty cells are next to each other, R6C5 and R6C6. Whichever of them holds it, every cell above and below the pair touches one of them, so R5C5, R5C6, R7C5 and R7C6 must be crosses.',
      ]);

      const narrative = buildSchemaNarrative(app!, state);
      expect(narrative.baseHighlights?.rows).toEqual([5]);
      expect(narrative.baseHighlights?.cells).toEqual([
        { row: 5, col: 4 },
        { row: 5, col: 5 },
      ]);
    });

    it('crosses the cells left and right of a pair of adjacent empty cells in a column', async () => {
      const state = emptyBoard();
      state.cells[0][5] = 'star';
      crossCol(state, 5, [1, 2, 3, 6, 7, 8, 9]);

      const app = appFor(await G9Schema.apply(ctxOf(state)), 'column', 5);
      expect(app).toBeDefined();
      expect(app!.deductions).toEqual([
        { kind: 'exclusive-set', cells: [45, 55], starsRequired: 1 },
        { cell: 44, type: 'forceEmpty' },
        { cell: 46, type: 'forceEmpty' },
        { cell: 54, type: 'forceEmpty' },
        { cell: 56, type: 'forceEmpty' },
      ]);
      expect(renderExplanation(app!.explanation, ctxOf(state))).toEqual([
        'Column 6 needs 1 more star and its only 2 empty cells are next to each other, R5C6 and R6C6. Whichever of them holds it, every cell to the left and right of the pair touches one of them, so R5C5, R5C7, R6C5 and R6C7 must be crosses.',
      ]);
    });

    it('keeps the crosses inside the board at the top edge', async () => {
      const state = emptyBoard();
      state.cells[0][0] = 'star';
      crossRow(state, 0, [1, 2, 3, 6, 7, 8, 9]);

      const app = appFor(await G9Schema.apply(ctxOf(state)), 'row', 0);
      expect(app).toBeDefined();
      // Nothing above row 1 to cross; the two cells below the pair are all there is.
      expect(deductionCells(app!)).toEqual([
        { cell: 14, type: 'forceEmpty' },
        { cell: 15, type: 'forceEmpty' },
      ]);
    });

    it('only crosses cells that are still empty', async () => {
      const state = emptyBoard();
      state.cells[5][0] = 'star';
      crossRow(state, 5, [1, 2, 3, 6, 7, 8, 9]);
      state.cells[4][4] = 'cross';
      state.cells[6][5] = 'cross';

      const app = appFor(await G9Schema.apply(ctxOf(state)), 'row', 5);
      expect(app).toBeDefined();
      expect(app!.params.forcedEmpty).toEqual([45, 64]);
    });

    it('does not fire when the two empty cells are not adjacent', async () => {
      const state = emptyBoard();
      state.cells[5][0] = 'star';
      crossRow(state, 5, [1, 2, 4, 5, 6, 8, 9]);

      const apps = await G9Schema.apply(ctxOf(state));
      expect(appFor(apps, 'row', 5)).toBeUndefined();
    });

    it('does not fire when the unit already holds its stars', async () => {
      const state = emptyBoard();
      state.cells[5][0] = 'star';
      state.cells[5][5] = 'star';
      crossRow(state, 5, [1, 2, 3, 7, 8, 9]);

      const apps = await G9Schema.apply(ctxOf(state));
      expect(appFor(apps, 'row', 5)).toBeUndefined();
    });
  });

  describe('two of three: star placement', () => {
    it('places stars at the ends of three consecutive empty cells in a row', async () => {
      const state = emptyBoard();
      crossRow(state, 5, [0, 1, 2, 3, 7, 8, 9]);

      const app = appFor(await G9Schema.apply(ctxOf(state)), 'row', 5);
      expect(app).toBeDefined();
      expect(app!.params.case).toBe('ends');
      expect(app!.deductions[0]).toEqual({ kind: 'exclusive-set', cells: [54, 55, 56], starsRequired: 2 });
      expect(deductionCells(app!)).toEqual([
        { cell: 54, type: 'forceStar' },
        { cell: 56, type: 'forceStar' },
        { cell: 43, type: 'forceEmpty' },
        { cell: 44, type: 'forceEmpty' },
        { cell: 45, type: 'forceEmpty' },
        { cell: 46, type: 'forceEmpty' },
        { cell: 47, type: 'forceEmpty' },
        // The middle of the run touches both ends, so it cannot be a star.
        { cell: 55, type: 'forceEmpty' },
        { cell: 63, type: 'forceEmpty' },
        { cell: 64, type: 'forceEmpty' },
        { cell: 65, type: 'forceEmpty' },
        { cell: 66, type: 'forceEmpty' },
        { cell: 67, type: 'forceEmpty' },
      ]);

      expect(renderExplanation(app!.explanation, ctxOf(state))).toEqual([
        'Row 6 needs 2 stars and its 3 empty cells are consecutive, R6C5, R6C6 and R6C7. Two stars cannot touch, so only the two ends are far enough apart: R6C5 and R6C7 must be stars.',
        'That also rules out the cells next to the stars: R5C4, R5C5, R5C6, R5C7, R5C8, R6C6, R7C4, R7C5, R7C6, R7C7 and R7C8 must be crosses.',
      ]);
    });

    it('places stars at the ends of three consecutive empty cells in a column', async () => {
      const state = emptyBoard();
      crossCol(state, 5, [0, 1, 2, 3, 7, 8, 9]);

      const app = appFor(await G9Schema.apply(ctxOf(state)), 'column', 5);
      expect(app).toBeDefined();
      expect(app!.params.case).toBe('ends');
      expect(deductionCells(app!).slice(0, 2)).toEqual([
        { cell: 45, type: 'forceStar' },
        { cell: 65, type: 'forceStar' },
      ]);
    });

    it('places one star on the third cell when two of the three touch', async () => {
      const state = emptyBoard();
      crossRow(state, 5, [0, 1, 2, 3, 6, 7, 8]);

      const app = appFor(await G9Schema.apply(ctxOf(state)), 'row', 5);
      expect(app).toBeDefined();
      expect(app!.params.case).toBe('third');
      expect(app!.deductions[0]).toEqual({ kind: 'exclusive-set', cells: [54, 55, 59], starsRequired: 2 });
      expect(deductionCells(app!)).toEqual([
        { cell: 59, type: 'forceStar' },
        { cell: 48, type: 'forceEmpty' },
        { cell: 49, type: 'forceEmpty' },
        { cell: 68, type: 'forceEmpty' },
        { cell: 69, type: 'forceEmpty' },
      ]);

      expect(renderExplanation(app!.explanation, ctxOf(state))).toEqual([
        'Row 6 needs 2 stars and has 3 empty cells, R6C5, R6C6 and R6C10. R6C5 and R6C6 touch each other, so at most one of them can be a star and R6C10 must be the other.',
        'That also rules out the cells next to the star: R5C9, R5C10, R7C9 and R7C10 must be crosses.',
      ]);
    });

    it('does not fire when none of the three cells touch', async () => {
      const state = emptyBoard();
      crossRow(state, 5, [0, 1, 3, 4, 6, 7, 9]);

      const apps = await G9Schema.apply(ctxOf(state));
      // Cells 2, 5 and 8 are empty and all three are two apart.
      expect(appFor(apps, 'row', 5)).toBeUndefined();
    });

    it('does not fire on an empty board', async () => {
      expect(await G9Schema.apply(ctxOf(emptyBoard()))).toEqual([]);
    });
  });

  it('is registered at tier 2, after G8', () => {
    initSchemas();
    const schema = getSchema('G9_crossPressure');
    expect(schema).toBeDefined();
    expect(schema!.tier).toBe(2);
    expect(schema!.priority).toBe(11);

    const ids = getAllSchemas().map((registered) => registered.id);
    expect(ids.indexOf('G9_crossPressure')).toBeGreaterThan(ids.indexOf('G8_pressuredExclusion'));
  });
});
