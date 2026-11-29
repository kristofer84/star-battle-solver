import { describe, it, expect, beforeEach } from 'vitest';
import { puzzles } from './puzzles';
import type { CellState, PuzzleState } from '../src/types/puzzle';
import { isPuzzleComplete } from '../src/logic/validation';
import {
  clearSolvabilityCache,
  probeSolvability,
  solvabilityFromProbe,
  solvabilityMessage,
  SOLVABILITY_MESSAGES,
  puzzleSignature,
} from '../src/logic/solvability';

/**
 * Boards for these tests come from a real solved puzzle (`tests/puzzles.ts`),
 * so each state is a board a user could actually reach:
 *   - the finished board,
 *   - the same board with the last five rows unmarked,
 *   - the finished board with one solution star turned into a cross.
 * `countSolutions` (maxCount 3, 5s) returns 1 for this puzzle's region layout,
 * which is what makes a single wrong cross detectable.
 */
function parseBoard(raw: string): PuzzleState {
  const rows = raw.trim().split('\n').map((line) => line.trim().split(/\s+/));
  const regions: number[][] = [];
  const cells: CellState[][] = [];
  for (const row of rows) {
    const regionRow: number[] = [];
    const cellRow: CellState[] = [];
    for (const token of row) {
      const match = token.match(/^(\d+)([sx])$/);
      if (!match) throw new Error(`Unexpected token in fixture: ${token}`);
      regionRow.push(parseInt(match[1], 10));
      cellRow.push(match[2] === 's' ? 'star' : 'cross');
    }
    regions.push(regionRow);
    cells.push(cellRow);
  }
  return { def: { size: 10, starsPerUnit: 2, regions }, cells };
}

function cloneBoard(state: PuzzleState): PuzzleState {
  return { def: state.def, cells: state.cells.map((row) => [...row]) };
}

const solved = parseBoard(puzzles[0]);

/** The solved board with rows 5-9 cleared: a real mid-solve position. */
function midSolveBoard(): PuzzleState {
  const state = cloneBoard(solved);
  for (let r = 5; r < 10; r += 1) {
    for (let c = 0; c < 10; c += 1) {
      state.cells[r][c] = 'empty';
    }
  }
  return state;
}

/** The solved board with one star replaced by a cross: impossible to finish. */
function wrongCrossBoard(): PuzzleState {
  const state = cloneBoard(solved);
  state.cells[0][3] = 'cross'; // (0,3) is a star in the solution
  return state;
}

const OPTIONS = { maxCount: 1, timeoutMs: 5000 };

describe('probeSolvability', () => {
  beforeEach(() => {
    clearSolvabilityCache();
  });

  it('reports complete for a finished board', async () => {
    expect(isPuzzleComplete(solved)).toBe(true);
    const probe = await probeSolvability(solved, OPTIONS);
    expect(probe.verdict).toBe('complete');
    expect(probe.solutionsFound).toBeGreaterThan(0);
    expect(probe.timedOut).toBe(false);
    expect(solvabilityFromProbe(probe, true)).toBe('complete');
  });

  it('reports solvable for a board in the middle of a real solution', async () => {
    const board = midSolveBoard();
    expect(isPuzzleComplete(board)).toBe(false);
    const probe = await probeSolvability(board, OPTIONS);
    expect(probe.verdict).toBe('solvable');
    expect(probe.solutionsFound).toBe(1);
    // Solvability alone does not claim the solver is stuck; only a null hint does.
    expect(solvabilityFromProbe(probe, false)).toBe('unknown');
    expect(solvabilityFromProbe(probe, true)).toBe('stuck');
  });

  it('reports inconsistent when one wrong cross kills every completion', async () => {
    const board = wrongCrossBoard();
    expect(isPuzzleComplete(board)).toBe(false);
    const probe = await probeSolvability(board, OPTIONS);
    expect(probe.solutionsFound).toBe(0);
    expect(probe.timedOut).toBe(false);
    expect(probe.verdict).toBe('inconsistent');
    expect(solvabilityFromProbe(probe, false)).toBe('inconsistent');
    expect(solvabilityFromProbe(probe, true)).toBe('inconsistent');
  });

  it('never reports inconsistent on a timed-out search', async () => {
    const board = wrongCrossBoard();
    // A budget that has already run out: the search stops before exploring.
    const probe = await probeSolvability(board, { maxCount: 1, timeoutMs: -1 });
    expect(probe.timedOut).toBe(true);
    expect(probe.verdict).toBe('unknown');
  });

  it('caches an unchanged board and recomputes after the cache is cleared', async () => {
    const board = midSolveBoard();
    const first = await probeSolvability(board, OPTIONS);
    expect(first.cached).toBe(false);

    const second = await probeSolvability(board, OPTIONS);
    expect(second.cached).toBe(true);
    expect(second.verdict).toBe(first.verdict);

    // One wrong mark changes the signature, so the cached answer cannot survive.
    const wrong = cloneBoard(board);
    wrong.cells[0][3] = 'cross';
    expect(puzzleSignature(wrong)).not.toBe(puzzleSignature(board));
    const third = await probeSolvability(wrong, OPTIONS);
    expect(third.cached).toBe(false);
    expect(third.verdict).toBe('inconsistent');

    clearSolvabilityCache();
    const fourth = await probeSolvability(board, OPTIONS);
    expect(fourth.cached).toBe(false);
  });

  it('does not cache an inconclusive answer', async () => {
    const board = wrongCrossBoard();
    const timedOut = await probeSolvability(board, { maxCount: 1, timeoutMs: -1 });
    expect(timedOut.verdict).toBe('unknown');
    const fresh = await probeSolvability(board, OPTIONS);
    expect(fresh.cached).toBe(false);
    expect(fresh.verdict).toBe('inconsistent');
  });
});

describe('solvability messages', () => {
  it('has one distinct sentence per state', () => {
    expect(SOLVABILITY_MESSAGES.inconsistent).toBe(
      'These marks cannot all be right: no solution keeps them.',
    );
    expect(SOLVABILITY_MESSAGES.stuck).toBe(
      'No technique in the list applies to this position. A guess is needed, or a technique is missing.',
    );
    expect(SOLVABILITY_MESSAGES.complete).toBe('Puzzle complete.');
    expect(solvabilityMessage('inconsistent')).toBe(SOLVABILITY_MESSAGES.inconsistent);
    expect(solvabilityMessage('stuck')).toBe(SOLVABILITY_MESSAGES.stuck);
    expect(solvabilityMessage('complete')).toBe(SOLVABILITY_MESSAGES.complete);
    expect(solvabilityMessage('unknown')).toBeNull();
  });
});
