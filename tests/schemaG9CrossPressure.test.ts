import { describe, expect, it } from 'vitest';
import { G9Schema } from '../src/logic/schemas/schemas/G9_crossPressure';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import type { CellClaim } from '../src/logic/schemas/explanation/claims';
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

/** The rendered claims of an application, asserted to exist. */
function claimsText(app: SchemaApplication, state: PuzzleState): string {
  expect(app.claims, 'the application carries claims').toBeDefined();
  return renderClaims(app.claims!, puzzleStateToBoardState(state));
}

/** The claims of an application, asserted to exist. */
function claimsOf(app: SchemaApplication): CellClaim[] {
  expect(app.claims, 'the application carries claims').toBeDefined();
  return app.claims!;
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

      expect(claimsText(app!, state)).toBe(
        'The pair R6C5 and R6C6, one of which must hold a star, rules out R5C5, R5C6, R7C5 and R7C6, ' +
        'so R5C5 must be a cross. ' +
        'The pair R6C5 and R6C6, one of which must hold a star, rules out R5C5, R5C6, R7C5 and R7C6, ' +
        'so R5C6 must be a cross. ' +
        'The pair R6C5 and R6C6, one of which must hold a star, rules out R5C5, R5C6, R7C5 and R7C6, ' +
        'so R7C5 must be a cross. ' +
        'The pair R6C5 and R6C6, one of which must hold a star, rules out R5C5, R5C6, R7C5 and R7C6, ' +
        'so R7C6 must be a cross.',
      );
      // Every claim is the same catalogue fact, and its `proved` cells are the
      // four crosses; the pair itself is named in the source string.
      for (const claim of claimsOf(app!)) {
        expect(claim.value).toBe('cross');
        expect(claim.reason.kind).toBe('pattern');
        if (claim.reason.kind === 'pattern') {
          expect(claim.reason.proved).toEqual([44, 45, 64, 65]);
          expect(claim.reason.source.kind === 'catalogue' && claim.reason.source.label).toContain('R6C5 and R6C6');
        }
      }

      const narrative = buildSchemaNarrative(app!, state);
      // The claim cells, not the unit, are what the narrative highlights now.
      expect(narrative.baseHighlights?.cells).toEqual([
        { row: 4, col: 4 },
        { row: 4, col: 5 },
        { row: 6, col: 4 },
        { row: 6, col: 5 },
      ]);
      expect(narrative.baseHighlights?.rows).toEqual([]);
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
      expect(claimsText(app!, state)).toBe(
        'The pair R5C6 and R6C6, one of which must hold a star, rules out R5C5, R5C7, R6C5 and R6C7, ' +
        'so R5C5 must be a cross. ' +
        'The pair R5C6 and R6C6, one of which must hold a star, rules out R5C5, R5C7, R6C5 and R6C7, ' +
        'so R5C7 must be a cross. ' +
        'The pair R5C6 and R6C6, one of which must hold a star, rules out R5C5, R5C7, R6C5 and R6C7, ' +
        'so R6C5 must be a cross. ' +
        'The pair R5C6 and R6C6, one of which must hold a star, rules out R5C5, R5C7, R6C5 and R6C7, ' +
        'so R6C7 must be a cross.',
      );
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

      expect(claimsText(app!, state)).toBe(
        'row 6 still needs 2 stars among 3 cells, so R6C5 must be a star. ' +
        'row 6 still needs 2 stars among 3 cells, so R6C7 must be a star. ' +
        'The pair of stars at R6C5 and R6C7 rules out R5C4, R5C5, R5C6, R5C7, R5C8, R6C6, R7C4, R7C5 and 3 more, '
        + 'so R5C4 must be a cross. ' +
        'The pair of stars at R6C5 and R6C7 rules out R5C4, R5C5, R5C6, R5C7, R5C8, R6C6, R7C4, R7C5 and 3 more, '
        + 'so R5C5 must be a cross. ' +
        'The pair of stars at R6C5 and R6C7 rules out R5C4, R5C5, R5C6, R5C7, R5C8, R6C6, R7C4, R7C5 and 3 more, '
        + 'so R5C6 must be a cross. ' +
        'The pair of stars at R6C5 and R6C7 rules out R5C4, R5C5, R5C6, R5C7, R5C8, R6C6, R7C4, R7C5 and 3 more, '
        + 'so R5C7 must be a cross. ' +
        'The pair of stars at R6C5 and R6C7 rules out R5C4, R5C5, R5C6, R5C7, R5C8, R6C6, R7C4, R7C5 and 3 more, '
        + 'so R5C8 must be a cross. ' +
        'The pair of stars at R6C5 and R6C7 rules out R5C4, R5C5, R5C6, R5C7, R5C8, R6C6, R7C4, R7C5 and 3 more, '
        + 'so R6C6 must be a cross. ' +
        'The pair of stars at R6C5 and R6C7 rules out R5C4, R5C5, R5C6, R5C7, R5C8, R6C6, R7C4, R7C5 and 3 more, '
        + 'so R7C4 must be a cross. ' +
        'The pair of stars at R6C5 and R6C7 rules out R5C4, R5C5, R5C6, R5C7, R5C8, R6C6, R7C4, R7C5 and 3 more, '
        + 'so R7C5 must be a cross. ' +
        'The pair of stars at R6C5 and R6C7 rules out R5C4, R5C5, R5C6, R5C7, R5C8, R6C6, R7C4, R7C5 and 3 more, '
        + 'so R7C6 must be a cross. ' +
        'The pair of stars at R6C5 and R6C7 rules out R5C4, R5C5, R5C6, R5C7, R5C8, R6C6, R7C4, R7C5 and 3 more, '
        + 'so R7C7 must be a cross. ' +
        'The pair of stars at R6C5 and R6C7 rules out R5C4, R5C5, R5C6, R5C7, R5C8, R6C6, R7C4, R7C5 and 3 more, '
        + 'so R7C8 must be a cross.',
      );
      // The star claims keep the unit quota numbers; the crosses are the stars'
      // ruled-out neighbourhood.
      const starReasons = claimsOf(app!).filter((claim) => claim.value === 'star').map((claim) => claim.reason);
      expect(starReasons).toEqual([
        { kind: 'unitQuota', unit: { kind: 'row', index: 5 }, need: 2, cells: [54, 55, 56], placed: 0 },
        { kind: 'unitQuota', unit: { kind: 'row', index: 5 }, need: 2, cells: [54, 55, 56], placed: 0 },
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

      expect(claimsText(app!, state)).toBe(
        'row 6 still needs 2 stars among 3 cells, so R6C10 must be a star. ' +
        'The star at R6C10 rules out R5C9, R5C10, R7C9 and R7C10, so R5C9 must be a cross. ' +
        'The star at R6C10 rules out R5C9, R5C10, R7C9 and R7C10, so R5C10 must be a cross. ' +
        'The star at R6C10 rules out R5C9, R5C10, R7C9 and R7C10, so R7C9 must be a cross. ' +
        'The star at R6C10 rules out R5C9, R5C10, R7C9 and R7C10, so R7C10 must be a cross.',
      );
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
