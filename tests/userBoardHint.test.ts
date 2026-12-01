import { describe, it, expect } from 'vitest';
import { createEmptyPuzzleState, type PuzzleState } from '../src/types/puzzle';
import { findNextHint } from '../src/logic/techniques';
import { G28Schema } from '../src/logic/schemas/schemas/G28_lineCaseSplit';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { deadHypothesisDeductions } from '../src/logic/schemas/branchResolver';
import { branchClaims } from '../src/logic/schemas/runtime';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import { solvePuzzle } from '../src/logic/search';
import { validateState } from '../src/logic/validation';

const BOARD = `0x 0x 0x 0x 0s 1x 1 1x 1 1x
2 2x 2s 0x 1x 1x 1x 1x 1 3x
2 2x 0x 0x 1 3 3 3 3x 3x
4x 4x 0s 4x 3x 3x 3x 3x 3x 8s
4x 4x 0x 4x 3x 3s 3x 7s 7x 8x
5x 4s 4x 4s 6x 6x 7x 7x 8x 8x
5x 6x 4x 6x 6x 6 6 7 7x 8
5s 6x 6x 6 7 7x 7x 7 8x 8
5x 5x 5x 6 6x 7x 9 9x 9 9x
5x 5s 6x 6 9x 9 9 9x 9 9x`;

function parse(board: string): PuzzleState {
  const lines = board.trim().split('\n').map((l) => l.trim());
  const regions: number[][] = [];
  const marks: Array<[number, number, 'star' | 'cross']> = [];
  for (let r = 0; r < 10; r += 1) {
    const cells = lines[r].split(/\s+/);
    const row: number[] = [];
    for (let c = 0; c < 10; c += 1) {
      const m = cells[c].match(/^(\d+)([xs]?)$/);
      if (!m) throw new Error(`bad cell ${r},${c}: ${cells[c]}`);
      row.push(parseInt(m[1], 10));
      if (m[2] === 's') marks.push([r, c, 'star']);
      if (m[2] === 'x') marks.push([r, c, 'cross']);
    }
    regions.push(row);
  }
  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
  for (const [r, c, v] of marks) state.cells[r][c] = v;
  return state;
}

/**
 * The board from the phone, kept as the fixture the hint wording is judged on.
 *
 * History: on this position the app said "row 1 must contain 2 stars. So both of
 * region B's empty cells here must be stars: R1C7 and R1C9" while marking only
 * R1C9, and A7/A9 style labels appeared instead of R1C7/R1C9. Three bugs: placed
 * stars in the band were not subtracted, a partially settled application kept a
 * two-cell explanation while marking one cell, and the schema model's row-letter
 * labels reached the text.
 */
describe('the user’s board', () => {
  it('explains exactly the cells it marks, in board coordinates', async () => {
    const state = parse(BOARD);
    const hint = await findNextHint(state);
    expect(hint).not.toBeNull();
    if (!hint) return;

    const text = hint.explanation.split('\n\nProof:')[0];
    // No schema-model labels (row letter + column number) in user text.
    expect(text).not.toMatch(/\b[A-J](?:10|[1-9])\b/);
    // Whatever it says must be addressable on the board.
    if (/R\d/.test(text)) expect(text).toMatch(/R\d+C\d+/);

    // If it claims cells are stars, they are the cells it marks.
    const claimedStars = [...text.matchAll(/R(\d+)C(\d+)/g)]
      .map((m) => `${Number(m[1]) - 1},${Number(m[2]) - 1}`);
    const markedStars = hint.kind === 'place-star'
      ? hint.resultCells.map((cell) => `${cell.row},${cell.col}`)
      : [];
    for (const claimed of claimedStars) {
      if (hint.kind !== 'place-star') continue;
      expect(markedStars).toContain(claimed);
    }
  });

  it('does not claim a band needs stars it has already placed', async () => {
    const state = parse(BOARD);
    const hint = await findNextHint(state);
    const text = hint?.explanation ?? '';
    // Row 1 holds one star at R1C5, so "row 1 must contain 2 stars" is true as a
    // rule but wrong as a step; the argument has to be in remaining stars.
    expect(text).not.toMatch(/^row 1 must contain 2 stars\.$/m);
  });
});

/**
 * The chain this board is known for, pinned on the rule that produces it.
 *
 * Whether it is the *first* hint depends on the plain pass finishing before its
 * budget (G8 answers first when it does), so the sentence is judged on G28's own
 * split rather than on whichever hint wins the race.
 */
describe('the user board chain', () => {
  it('states the row 2 split as a tested case, with the column it breaks on', async () => {
    const state = parse(BOARD);
    const view = puzzleStateToBoardState(state);
    const branches = await G28Schema.branch({ state: view, puzzleState: state });
    const text = renderClaims(branchClaims(branches, deadHypothesisDeductions(branches)), view);

    expect(text).toBe(
      "If row 2's star sat at R2C9, then R1C9 and R3C8 must be crosses (adjacent to the star at R2C9), " +
        'then … 13 further forced marks …, then R9C7 and R9C9 must be stars (row 9 has 2 empty cells left ' +
        'and needs 2 more stars), then R10C4 must be a star (column 4 has 1 empty cell left and needs 1 ' +
        'more star), but column 7 would hold 3 stars instead of 2, so no row 2 placement may use R2C9.',
    );
  });
});

describe('walk on the user board', () => {
  it('every hint on the way to the solution agrees with it and keeps the board valid', async () => {
    const state = parse(BOARD);
    const solution = solvePuzzle(state.def);
    expect(solution, 'the board must have a solution to judge hints against').not.toBeNull();
    if (!solution) return;

    const walk = { ...state, cells: state.cells.map((row) => [...row]) };
    const failures: string[] = [];
    let hints = 0;

    for (let step = 0; step < 80; step += 1) {
      const hint = await findNextHint(walk);
      if (!hint) break;
      hints += 1;

      const applied = { ...walk, cells: walk.cells.map((row) => [...row]) };
      for (const cell of hint.resultCells) {
        const target = hint.schemaCellTypes?.get(`${cell.row},${cell.col}`)
          ?? (hint.kind === 'place-star' ? 'star' : 'cross');
        applied.cells[cell.row][cell.col] = target;
        const solutionIsStar = solution.cells[cell.row][cell.col] === 'star';
        const markedStar = target === 'star';
        if (solutionIsStar !== markedStar) {
          failures.push(
            `step ${step}: ${hint.technique} marked R${cell.row + 1}C${cell.col + 1} as ${target} but the solution has ${solutionIsStar ? 'a star' : 'no star'}`,
          );
        }
      }

      const issues = validateState(applied);
      if (issues.length > 0) {
        failures.push(`step ${step}: ${hint.technique} left the board invalid: ${issues.join('; ')}`);
      }

      walk.cells = applied.cells;
    }

    expect(failures).toEqual([]);
    expect(hints).toBeGreaterThan(0);
  }, 120_000);
});

  it('the second hint, after applying the first, still holds', async () => {
    const state = parse(BOARD);
    const solution = solvePuzzle(state.def);
    expect(solution).not.toBeNull();
    if (!solution) return;

    const first = await findNextHint(state);
    expect(first).not.toBeNull();
    if (!first) return;
    for (const cell of first.resultCells) {
      state.cells[cell.row][cell.col] = first.kind === 'place-star' ? 'star' : 'cross';
    }

    const second = await findNextHint(state);
    expect(second).not.toBeNull();
    if (!second) return;

    for (const cell of second.resultCells) {
      const target = second.schemaCellTypes?.get(`${cell.row},${cell.col}`)
        ?? (second.kind === 'place-star' ? 'star' : 'cross');
      const solutionIsStar = solution.cells[cell.row][cell.col] === 'star';
      expect(target === 'star').toBe(solutionIsStar);
    }

    // Whatever the schema narrated, the hint names the cell it marks.
    const text = second.explanation.split('\n\nProof:')[0];
    for (const cell of second.resultCells) {
      expect(text).toContain(`R${cell.row + 1}C${cell.col + 1}`);
    }
  }, 60_000);
