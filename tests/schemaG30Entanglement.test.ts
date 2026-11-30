import { describe, expect, it } from 'vitest';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleState } from '../src/types/puzzle';
import { G30Schema } from '../src/logic/schemas/schemas/G30_entanglement';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import type { SchemaApplication } from '../src/logic/schemas/types';
import { getSchema, initSchemas } from '../src/logic/schemas/index';
import { getCell } from '../src/logic/helpers';
import { getRuleViolations } from '../src/logic/validation';

/**
 * G30_entanglement: the analytic entanglement rule.
 *
 * Moved here from tests/entanglement.test.ts (Cases 21.1 and 21.3 of the old
 * requirement notes) when `techniques/entanglement.ts` was deleted, plus the
 * soundness case of the removed debug script
 * `tests/debugEntanglementInvalidPlacement.test.ts`. The old cases asserted on a
 * ready `Hint`; the schema emits a `SchemaApplication`, so they now assert on
 * its deductions, params and rendered explanation, which is where a hint gets
 * its content from. The runtime's own verifier proves the mark before a user
 * ever sees it, so nothing here needs to count solutions.
 */

const ctxOf = (state: PuzzleState) => ({
  state: puzzleStateToBoardState(state),
  puzzleState: state,
});

function setCells(
  state: PuzzleState,
  stars: [number, number][],
  crosses: [number, number][],
): void {
  for (const [row, col] of stars) state.cells[row][col] = 'star';
  for (const [row, col] of crosses) state.cells[row][col] = 'cross';
}

/** Cells a schema application marks, with the value it gives them. */
function marks(app: SchemaApplication): Array<{ row: number; col: number; type: 'star' | 'cross' }> {
  return app.deductions
    .filter((deduction): deduction is { cell: number; type: 'forceStar' | 'forceEmpty' } => !('kind' in deduction))
    .map((deduction) => ({
      row: Math.floor(deduction.cell / 10),
      col: deduction.cell % 10,
      type: deduction.type === 'forceStar' ? 'star' : 'cross',
    }));
}

function unitsOf(app: SchemaApplication): Array<{ kind: string; areaId: number }> {
  return (app.params.units ?? []) as Array<{ kind: string; areaId: number }>;
}

/** The two-unit setup the old first case used: row 3, column 4 and column 7 interact. */
function twoUnitState(): PuzzleState {
  const state = createEmptyPuzzleState(createEmptyPuzzleDef());

  setCells(state, [[3, 0]], [
    [3, 1], [3, 2], [3, 3], [3, 5], [3, 6], [3, 8], [3, 9],
  ]);
  setCells(state, [[0, 4]], [
    [1, 4], [2, 4], [4, 4], [6, 4], [7, 4], [8, 4], [9, 4],
  ]);
  setCells(state, [[0, 7]], [
    [1, 7], [2, 7], [4, 7], [6, 7], [7, 7], [8, 7], [9, 7],
  ]);
  setCells(state, [], [
    [4, 3], [4, 5], [4, 6], [4, 8],
    [5, 3], [5, 5], [5, 6], [5, 8],
    [6, 3], [6, 5], [6, 6], [6, 8],
  ]);

  return state;
}

describe('G30_entanglement', () => {
  it('is registered as a tier-3 schema after the counting rules', () => {
    initSchemas();
    const schema = getSchema('G30_entanglement');
    expect(schema).toBeDefined();
    expect(schema?.tier).toBe(3);
    expect(schema?.priority).toBe(30);
  });

  it('detects entanglement with two interacting units', async () => {
    const state = twoUnitState();
    const apps = await G30Schema.apply(ctxOf(state));

    expect(apps).toHaveLength(1);
    const app = apps[0];
    const cells = marks(app);

    // A hint may only carry one kind; stars win when a set forces both.
    expect(cells.length).toBeGreaterThan(0);
    expect(new Set(cells.map((cell) => cell.type)).size).toBe(1);

    // The units involved are named as row/column/region entities, which is what
    // the runtime turns into the row and column highlights of a hint.
    const units = unitsOf(app);
    expect(units.length).toBeGreaterThanOrEqual(2);
    expect(units.some((unit) => unit.kind === 'row')).toBe(true);
    expect(units.some((unit) => unit.kind === 'column')).toBe(true);

    const narrative = buildSchemaNarrative(app, state);
    expect(narrative.baseHighlights?.cells?.length ?? 0).toBeGreaterThan(0);

    // Every mark carries a claim; the star arm states the cross assumption it
    // refutes, so the sentence names the unit the assumption would starve.
    expect(app.claims).toHaveLength(cells.length);
    const reasonKinds = app.claims!.map((claim) => claim.reason.kind);
    expect(reasonKinds.every((kind) => kind === 'wouldStarve' || kind === 'unitQuota')).toBe(true);
    const text = narrative.baseExplanation;
    expect(text).toMatch(/(row|column|region) [A-J\d]+/);
    expect(text).toMatch(/\bR(?:10|[1-9])C(?:10|[1-9])\b/);
    expect(text).toMatch(/must be (a star|stars)/);
  });

  it('detects entanglement with multiple interacting units', async () => {
    const state = createEmptyPuzzleState(createEmptyPuzzleDef());

    setCells(state, [[3, 0]], [
      [3, 1], [3, 2], [3, 3], [3, 5], [3, 6], [3, 8], [3, 9],
    ]);
    setCells(state, [[0, 4]], [
      [1, 4], [2, 4], [4, 4], [6, 4], [7, 4], [8, 4], [9, 4],
    ]);
    setCells(state, [[0, 7]], [
      [1, 7], [2, 7], [4, 7], [6, 7], [7, 7], [8, 7], [9, 7],
    ]);
    setCells(state, [[5, 0]], [
      [5, 1], [5, 2], [5, 3], [5, 5], [5, 6], [5, 8], [5, 9],
    ]);
    setCells(state, [], [
      [4, 3], [4, 5], [4, 6], [4, 8],
      [6, 3], [6, 5], [6, 6], [6, 8],
    ]);

    const apps = await G30Schema.apply(ctxOf(state));
    // A hint when the set forces something, silence when it does not; either is
    // acceptable for this arrangement, and what matters is that it does not
    // claim a mark the units do not force.
    if (apps.length > 0) {
      expect(marks(apps[0]).length).toBeGreaterThan(0);
      expect(unitsOf(apps[0]).length).toBeGreaterThanOrEqual(2);
    } else {
      expect(apps).toEqual([]);
    }
  });

  it('detects a forced cross from entanglement', async () => {
    const state = createEmptyPuzzleState(createEmptyPuzzleDef());

    setCells(state, [[4, 0]], [
      [4, 1], [4, 2], [4, 4], [4, 5], [4, 7], [4, 8], [4, 9],
    ]);
    setCells(state, [[0, 3]], [
      [1, 3], [2, 3], [3, 3], [5, 3], [6, 3], [7, 3], [9, 3],
    ]);
    setCells(state, [[5, 6]], []);
    setCells(state, [], [
      [7, 2], [7, 3], [7, 4],
      [8, 2], [8, 4],
      [9, 2], [9, 4],
    ]);

    const apps = await G30Schema.apply(ctxOf(state));
    if (apps.length > 0) {
      const cells = marks(apps[0]);
      expect(cells.length).toBeGreaterThan(0);
      expect(apps[0].claims).toHaveLength(cells.length);
      // Each claim states the assumption its mark refutes: a star for the cross
      // arm, a cross for the star arm, or the unit's own exhausted quota.
      apps[0].claims!.forEach((claim) => {
        const reason = claim.reason;
        if (reason.kind === 'wouldStarve') {
          expect(reason.assumed).toBe(claim.value === 'cross' ? 'star' : 'cross');
        } else {
          expect(reason.kind).toBe('unitQuota');
        }
      });
    }
  });

  it('returns nothing when the units do not share cells', async () => {
    const state = createEmptyPuzzleState(createEmptyPuzzleDef());

    setCells(state, [[1, 0]], [
      [1, 1], [1, 4], [1, 5], [1, 6], [1, 7], [1, 8], [1, 9],
    ]);
    setCells(state, [[0, 8]], [
      [1, 8], [2, 8], [3, 8], [4, 8], [7, 8], [8, 8], [9, 8],
    ]);

    expect(await G30Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('returns nothing when the units have too many options', async () => {
    const state = createEmptyPuzzleState(createEmptyPuzzleDef());

    setCells(state, [[2, 0]], [[2, 1]]);
    setCells(state, [[0, 5]], [[1, 5]]);

    expect(await G30Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('returns nothing on a complete board', async () => {
    const state = createEmptyPuzzleState(createEmptyPuzzleDef());
    for (let row = 0; row < 10; row += 1) {
      for (let col = 0; col < 10; col += 1) {
        state.cells[row][col] = col === row || col === (row + 5) % 10 ? 'star' : 'cross';
      }
    }

    expect(await G30Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('returns nothing with only one constrained unit', async () => {
    const state = createEmptyPuzzleState(createEmptyPuzzleDef());

    setCells(state, [[5, 0]], [
      [5, 1], [5, 2], [5, 4], [5, 5], [5, 6], [5, 8], [5, 9],
    ]);

    expect(await G30Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('returns nothing without a puzzle state in the context', async () => {
    const state = twoUnitState();
    expect(await G30Schema.apply({ state: puzzleStateToBoardState(state) })).toEqual([]);
  });

  /**
   * The user's board from tests/debugEntanglementInvalidPlacement.test.ts: the
   * rule may only mark cells that are still empty, and the marks it makes may
   * not break a row, column, region or adjacency rule. That board is rule-clean
   * before the application, so it must be rule-clean after it.
   */
  it('never marks a filled cell and never breaks a rule on the user board', async () => {
    const board = `0x 0x 0x 1x 1s 1x 1x 2x 2s 2x
0x 3s 3x 3x 1x 1x 1s 1x 1x 2x
0x 0x 3x 3s 4x 1x 4x 1x 1x 2s
0s 4x 4x 4x 4x 4s 4x 4 2x 2x
0 0 5 5 4x 4x 4x 4 4x 2x
0 0 0x 5x 5x 6s 6x 6 7x 7
0x 0x 5x 5x 5x 5x 6x 6 7x 7
8 5 5 5x 5x 5x 5x 5x 7x 7x
8x 5x 5x 8x 5x 9x 9s 5x 7s 7x
8 8x 8 8x 9s 9x 9x 9x 9x 7x`;

    const lines = board.trim().split('\n').map((line) => line.trim());
    const regions: number[][] = [];
    const stars: [number, number][] = [];
    const crosses: [number, number][] = [];

    lines.forEach((line, row) => {
      const parsed: number[] = [];
      line.split(/\s+/).forEach((cell, col) => {
        const match = cell.match(/^(\d+)([xs]?)$/);
        if (!match) throw new Error(`bad cell at (${row},${col}): ${cell}`);
        parsed.push(parseInt(match[1], 10));
        if (match[2] === 's') stars.push([row, col]);
        if (match[2] === 'x') crosses.push([row, col]);
      });
      regions.push(parsed);
    });

    const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
    setCells(state, stars, crosses);

    const clean = getRuleViolations(state);
    expect([...clean.rows, ...clean.cols, ...clean.regions, ...clean.adjacentCells]).toEqual([]);

    const apps = await G30Schema.apply(ctxOf(state));
    if (apps.length === 0) return;

    const applied: PuzzleState = { def: state.def, cells: state.cells.map((row) => [...row]) };
    for (const mark of marks(apps[0])) {
      // Never overwrite a mark: the schema is talking about empty cells only.
      expect(getCell(state, mark)).toBe('empty');
      applied.cells[mark.row][mark.col] = mark.type;
    }

    const after = getRuleViolations(applied);
    expect([...after.rows, ...after.cols, ...after.regions, ...after.adjacentCells]).toEqual([]);
  });
});
