import { describe, it, expect } from 'vitest';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleState } from '../src/types/puzzle';
import type { Hint } from '../src/types/hints';
import { findNextHint, liveTechniques } from '../src/logic/techniques';
import { TEST_REGIONS } from './testBoard';

/**
 * Guard: every hint explanation must let the reader act.
 *
 * A hint whose explanation names no cell, row, column or region ("force
 * specific placements", "this cell cannot contain a star") states a conclusion
 * without a location, so the reader cannot check it against the board.
 *
 * Rule per explanation:
 *   - names at least one cell (`R3C5`, or the schema style `C3`) or a
 *     row/column/region ("row 4", "Column 5", "region G"), and
 *   - contains none of the banned phrases that were surveyed in
 *     specs/product-review-2026-11.md (P1-2), and
 *   - never says "this cell" / "these cells" in a clause that names no cell.
 *
 * The schema renderer labels cells `C3` (row letter + column number); that is
 * accepted as a cell label here rather than forcing a second coordinate style.
 *
 * Corpus: the example board from tests/testBoard.ts, walked from empty until
 * the solver stops, plus the two positions pinned by tests/regressions/*
 * (the user's entanglement board and the mid-solve schema board). Hints are
 * applied as they come, so the walk passes through the same technique ladder a
 * user sees. Runtime is ~15 s; keep it there by adding a board only when it
 * exercises a technique the three do not.
 */

const BANNED_PHRASES = [
  'specific placements',
  'specific cells are forced',
  'forced positions',
  'cannot contain stars',
  'empty spots',
  'here would',
  'placement options that interact',
];

/** Referents that are only acceptable in a clause that names the cell itself. */
const VAGUE_REFERENTS = ['this cell', 'these cells', 'the given positions', 'these positions'];

const CELL_LABEL = /\bR\d{1,2}C\d{1,2}\b/;
const SCHEMA_CELL_LABEL = /\b[A-J](?:10|[1-9])\b/;
const UNIT_REFERENCE =
  /\b(?:row|rows|column|columns|region|regions|block)\s+(?:[A-J]\b|\d)/i;

function namesACell(text: string): boolean {
  return CELL_LABEL.test(text) || SCHEMA_CELL_LABEL.test(text);
}

function namesALocation(text: string): boolean {
  return namesACell(text) || UNIT_REFERENCE.test(text);
}

/** Split on sentence and line boundaries so a vague referent is judged in place. */
function clauses(text: string): string[] {
  return text.split(/(?<=[.:!?])\s+|\n+/).filter((part) => part.trim().length > 0);
}

function assertExplanationReadable(hint: Hint, board: string): void {
  const where = `${board}: ${hint.technique} ${hint.kind} at ${hint.resultCells
    .map((c) => `(${c.row},${c.col})`)
    .join(' ')}`;
  const lower = hint.explanation.toLowerCase();

  for (const phrase of BANNED_PHRASES) {
    expect(lower.includes(phrase), `${where}: banned "${phrase}"\n${hint.explanation}`).toBe(false);
  }

  for (const clause of clauses(hint.explanation)) {
    const clauseLower = clause.toLowerCase();
    for (const referent of VAGUE_REFERENTS) {
      if (!clauseLower.includes(referent)) continue;
      expect(
        namesACell(clause),
        `${where}: says "${referent}" without naming the cell\n${hint.explanation}`,
      ).toBe(true);
    }
  }

  expect(
    namesALocation(hint.explanation),
    `${where}: explanation names no cell, row, column or region\n${hint.explanation}`,
  ).toBe(true);
}

function hintValue(hint: Hint, cell: { row: number; col: number }): 'star' | 'cross' {
  const explicit = hint.schemaCellTypes?.get(`${cell.row},${cell.col}`);
  if (explicit) return explicit;
  return hint.kind === 'place-star' ? 'star' : 'cross';
}

/** Apply a hint; returns false when the hint would overwrite a mark. */
function applyHint(state: PuzzleState, hint: Hint): boolean {
  for (const cell of hint.resultCells) {
    const value = hintValue(hint, cell);
    if (state.cells[cell.row][cell.col] !== 'empty') return false;
    state.cells[cell.row][cell.col] = value;
  }
  return true;
}

function puzzleState(regions: number[][], marks: Array<[number, number, 'star' | 'cross']> = []) {
  const state = createEmptyPuzzleState({ size: regions.length, starsPerUnit: 2, regions });
  for (const [row, col, value] of marks) state.cells[row][col] = value;
  return state;
}

/** Region map from a `label + s/x` board diagram. */
function parseBoard(board: string): { regions: number[][]; marks: Array<[number, number, 'star' | 'cross']> } {
  const lines = board.trim().split('\n').map((line) => line.trim());
  const regions: number[][] = [];
  const marks: Array<[number, number, 'star' | 'cross']> = [];

  lines.forEach((line, r) => {
    const cells = line.split(/\s+/);
    const regionRow: number[] = [];
    cells.forEach((token, c) => {
      const match = token.match(/^(\d+)([xs]?)$/);
      if (!match) throw new Error(`bad cell at (${r},${c}): ${token}`);
      regionRow.push(parseInt(match[1], 10));
      if (match[2] === 's') marks.push([r, c, 'star']);
      if (match[2] === 'x') marks.push([r, c, 'cross']);
    });
    regions.push(regionRow);
  });

  return { regions, marks };
}

// tests/regressions/entanglementPatternUserBoardSoundness.test.ts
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

// tests/regressions/midBoardSchemaHintSoundness.test.ts
const MID_SOLVE_BOARD = `0 0 0 1 1 1x 2s 2x 3 3x
0 0 0 1 1 1x 2x 2x 3 3x
4 4 0 0 1 2 2 2x 2x 3
4 0 0 0 1x 2x 2x 3x 2x 3
4 0 5 0 1 7 7 3x 3 3x
4 0 5 1 1x 7x 3x 3x 9 3x
4 5 5 5 1x 7s 3x 8 9x 3x
4 4 5 5 5x 5x 5x 8 9x 9
4 4x 6 6 6 5x 5x 8 9x 9
6 6 6 5x 5 5x 5x 8 9x 9`;

const CORPUS: Array<{ name: string; state: PuzzleState }> = [
  { name: 'example board, empty', state: puzzleState(TEST_REGIONS) },
  { name: 'user board', state: (() => {
    const { regions, marks } = parseBoard(USER_BOARD);
    return puzzleState(regions, marks);
  })() },
  { name: 'mid-solve board', state: (() => {
    const { regions, marks } = parseBoard(MID_SOLVE_BOARD);
    return puzzleState(regions, marks);
  })() },
];

const MAX_STEPS = 40;

/**
 * The two walks that matter for the guard: the ladder a user sees, and the
 * techniques that only fire on a specific position. The per-technique sweep
 * below exists because most idiosyncratic techniques never fire inside a
 * 40-step walk, so their explanations would otherwise go unchecked.
 */
describe('hint explanations name the cells they are about', () => {
  for (const { name, state } of CORPUS) {
    it(`holds while solving: ${name}`, async () => {
      let hints = 0;
      for (let step = 0; step < MAX_STEPS; step += 1) {
        const hint = await findNextHint(state);
        if (!hint) break;
        hints += 1;
        assertExplanationReadable(hint, name);
        if (!applyHint(state, hint)) break;
      }
      // A corpus entry that never produces a hint would make this test vacuous.
      expect(hints, `${name} produced no hints`).toBeGreaterThan(0);
    }, 120000);
  }

  it('holds for every live technique asked once, off the walk', async () => {
    // Since port 35 the schema pass is the only live row, and it is flagged
    // `expensive` because it runs a solution counter per mark. Skipping it
    // would leave this sweep empty, so it runs — on the mid-solve board only,
    // where the corpus's distinctive hints come from. The three walks above
    // already ask it at every position of the other two boards.
    const state = CORPUS.find((entry) => entry.name === 'mid-solve board')!.state;
    let checked = 0;
    for (const technique of liveTechniques) {
      const result = await technique.findResult(state);
      const hint = result.type === 'hint' ? result.hint : null;
      if (!hint) continue;
      checked += 1;
      assertExplanationReadable(hint, `mid-solve board / ${technique.id}`);
    }
    expect(checked, 'no technique produced a hint on the corpus').toBeGreaterThan(0);
  }, 120000);
});
