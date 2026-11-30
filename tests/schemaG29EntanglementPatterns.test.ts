import { describe, expect, it } from 'vitest';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleState } from '../src/types/puzzle';
import { G29Schema } from '../src/logic/schemas/schemas/G29_entanglementPatterns';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import type { SchemaApplication } from '../src/logic/schemas/types';
import { getSchema, initSchemas } from '../src/logic/schemas/index';
import { getCell } from '../src/logic/helpers';
import { evaluateFeature } from '../src/logic/entanglements/features';
import { applyTripleRule, getAllPlacedStars } from '../src/logic/entanglements/matcher';
import {
  findPatternById,
  loadEntanglementSpecs,
} from '../src/logic/entanglements/loader';
import type { TripleRule } from '../src/types/entanglements';

/**
 * G29_entanglementPatterns: the schema that wraps the mined entanglement rules.
 *
 * Moved here from tests/patternMatchingConstraint.test.ts when
 * `techniques/entanglementPatterns.ts` was deleted (specs/schema-engine.md §3,
 * tier 3). The cases are the same: a mined rule may only point at a candidate
 * the constraint it was mined under allows, and the schema may only emit cells a
 * solution count proves. The matcher-level cases stay at matcher level, because
 * that is where the constraint is applied; the schema is a thin wrapper and does
 * not re-implement it.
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

/** 10x10 with every cell in one region, as the constraint cases have always used. */
function oneRegionState(): PuzzleState {
  const regions = Array.from({ length: 10 }, () => Array<number>(10).fill(1));
  return createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
}

/** Cells a schema application claims are empty. */
function crossCells(app: SchemaApplication, size = 10): Array<{ row: number; col: number }> {
  return app.deductions
    .filter((deduction): deduction is { cell: number; type: 'forceStar' | 'forceEmpty' } => !('kind' in deduction))
    .filter((deduction) => deduction.type === 'forceEmpty')
    .map((deduction) => ({ row: Math.floor(deduction.cell / size), col: deduction.cell % size }));
}

const USER_BOARD = `0x 0x 0x 0x 0s 1x 1 1 1 1x
2 2x 2s 0x 1x 1x 1 1x 1 3x
2 2x 0x 0x 1 3 3 3 3 3x
4x 4x 0s 4x 3 3 3x 3 3x 8
4x 4x 0x 4x 3x 3 3 7 7x 8
5x 4s 4x 4s 6x 6x 7x 7x 8x 8x
5x 6x 4x 6x 6x 6 6 7 7x 8
5s 6x 6x 6 7 7 7x 7x 8x 8
5x 5x 5x 6 6x 7x 9 9 9 9x
5x 5s 6x 6 9 9 9 9x 9 9x`;

/** The user's board from tests/regressions/entanglementPatternUserBoardSoundness.test.ts. */
function userBoard(): PuzzleState {
  const lines = USER_BOARD.trim().split('\n').map((line) => line.trim());
  const regions: number[][] = [];
  const marks: Array<{ row: number; col: number; state: 'star' | 'cross' }> = [];

  for (let row = 0; row < 10; row += 1) {
    const cells = lines[row].split(/\s+/);
    const regionRow: number[] = [];
    for (let col = 0; col < 10; col += 1) {
      const match = cells[col].match(/^(\d+)([xs]?)$/);
      if (!match) throw new Error(`bad cell at (${row},${col}): ${cells[col]}`);
      regionRow.push(parseInt(match[1], 10));
      if (match[2] === 's') marks.push({ row, col, state: 'star' });
      if (match[2] === 'x') marks.push({ row, col, state: 'cross' });
    }
    regions.push(regionRow);
  }

  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
  for (const mark of marks) state.cells[mark.row][mark.col] = mark.state;
  return state;
}

describe('G29_entanglementPatterns', () => {
  it('is registered as a tier-3 schema after the counting rules', () => {
    initSchemas();
    const schema = getSchema('G29_entanglementPatterns');
    expect(schema).toBeDefined();
    expect(schema?.tier).toBe(3);
    expect(schema?.priority).toBe(29);
  });

  it('fires on the user board and emits only proved crosses', async () => {
    const state = userBoard();
    const apps = await G29Schema.apply(ctxOf(state));

    expect(apps).toHaveLength(1);
    const app = apps[0];
    const cells = crossCells(app);

    // Every deduction is a cross, and no cell is listed twice.
    expect(cells.length).toBeGreaterThan(0);
    expect(app.deductions.every((deduction) => !('kind' in deduction) && deduction.type === 'forceEmpty')).toBe(true);
    const keys = cells.map((cell) => `${cell.row},${cell.col}`);
    expect(keys).toEqual([...new Set(keys)]);

    // The pattern is named in both the params and the rendered explanation,
    // inside `[...]` so HintPanel.vue still links it to the viewer.
    expect(typeof app.params.patternId).toBe('string');
    const text = buildSchemaNarrative(app, state).baseExplanation;
    expect(text).toContain(`[${app.params.patternId}]`);
    // The explanation names the ruled-out cells the way the board does: R#C#,
    // one sentence per cell, and it carries the sample it was mined from.
    expect(text).toContain('Mined');
    for (const cell of cells) {
      expect(text).toContain(`R${cell.row + 1}C${cell.col + 1}`);
    }
    expect(text.split('rules out').length - 1).toBe(cells.length);
    expect(app.params.provedCells).toBe(cells.length);
  });

  it('does not fire on an empty board', async () => {
    const state = oneRegionState();
    expect(await G29Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('does not fire on a board size no spec was mined for', async () => {
    // The shipped specs are 10x10 two-star files; filterSpecsByPuzzle drops them.
    const regions = Array.from({ length: 9 }, () => Array<number>(9).fill(1));
    const state = createEmptyPuzzleState({ size: 9, starsPerUnit: 1, regions });
    state.cells[0][0] = 'star';

    expect(await G29Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('returns nothing without a puzzle state in the context', async () => {
    const state = userBoard();
    expect(await G29Schema.apply({ state: puzzleStateToBoardState(state) })).toEqual([]);
  });
});

/**
 * The mined constraint `candidate_on_outer_ring` on pattern [39220f]. Ring 1 of
 * a 10x10 board is row 1, row 8, col 1 or col 8; the actual edge is not ring 1.
 * These cases were the four hint cases of tests/patternMatchingConstraint.test.ts.
 */
describe('mined rule [39220f] under candidate_on_outer_ring', () => {
  const specs = loadEntanglementSpecs();
  const found = findPatternById(specs, '39220f');
  const rule = found?.patternType === 'triple-constrained' || found?.patternType === 'triple-unconstrained'
    ? (found.spec.tripleData?.constrained_rules[found.patternIndex]
      ?? found.spec.tripleData?.unconstrained_rules[found.patternIndex]) as TripleRule
    : undefined;

  function isOnRing1(cell: { row: number; col: number }): boolean {
    return cell.row === 1 || cell.row === 8 || cell.col === 1 || cell.col === 8;
  }

  it('is in the shipped data', () => {
    expect(found).not.toBeNull();
    expect(rule?.constraint_features).toContain('candidate_on_outer_ring');
  });

  it('yields no candidate off ring 1 (stars at (2,2) and (4,5) put it at (6,3))', () => {
    const state = oneRegionState();
    setCells(state, [[2, 2], [4, 5]], []);

    const cells = applyTripleRule(rule!, state, getAllPlacedStars(state));
    for (const cell of cells) expect(isOnRing1(cell)).toBe(true);
  });

  it('yields the ring 1 candidate when the stars put it there (stars at (1,0) and (3,3))', () => {
    const state = oneRegionState();
    setCells(state, [[1, 0], [3, 3]], []);

    const cells = applyTripleRule(rule!, state, getAllPlacedStars(state));
    for (const cell of cells) {
      expect(isOnRing1(cell)).toBe(true);
      expect(getCell(state, cell)).toBe('empty');
    }
  });

  it('never names a cell on the board edge (stars at (0,0) and (2,3))', () => {
    const state = oneRegionState();
    setCells(state, [[0, 0], [2, 3]], []);

    const cells = applyTripleRule(rule!, state, getAllPlacedStars(state));
    for (const cell of cells) {
      expect(cell.row).not.toBe(0);
      expect(cell.row).not.toBe(9);
      expect(cell.col).not.toBe(0);
      expect(cell.col).not.toBe(9);
    }
  });

  it('identifies ring 1 positions for a 10x10 board', () => {
    const state = oneRegionState();
    for (const cell of [{ row: 1, col: 5 }, { row: 8, col: 5 }, { row: 5, col: 1 }, { row: 5, col: 8 }]) {
      expect(evaluateFeature('candidate_on_outer_ring', state, cell)).toBe(true);
    }
    for (const cell of [
      { row: 0, col: 5 },
      { row: 9, col: 5 },
      { row: 5, col: 0 },
      { row: 5, col: 9 },
      { row: 5, col: 5 },
    ]) {
      expect(evaluateFeature('candidate_on_outer_ring', state, cell)).toBe(false);
    }
  });
});
