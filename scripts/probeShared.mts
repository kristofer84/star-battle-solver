/**
 * Shared probe position for rule research. Not production code.
 *
 *   import { exampleStall, forcedAt, checkEntailment } from './probeShared.mts';
 *   const state = await exampleStall();      // the example board at hint 39
 *   const forced = forcedAt(state);          // what the exact counter proves
 *
 * `exampleStall` walks the bundled example board with `findNextHint` until it
 * stalls, which is the position five tests currently stop at. `forcedAt` asks the
 * counter, for every undecided cell, whether one value is entailed; that is the
 * ground truth a candidate rule has to reach. Both are memoised per call site, so
 * repeated use in one process is free after the first.
 */
import type { PuzzleState } from '../src/types/puzzle';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import { findNextHint } from '../src/logic/techniques';
import { EXAMPLE_REGIONS } from '../tests/fixtures/exampleBoard';
import { checkEntailment } from '../tests/helpers/soundnessOracle';

export { checkEntailment };

/** The example board, walked `hints` steps (39 is where it currently stalls). */
export async function exampleStall(hints = 39): Promise<PuzzleState> {
  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: EXAMPLE_REGIONS });
  for (let i = 0; i < hints; i += 1) {
    const hint = await findNextHint(state);
    if (!hint) break;
    for (const cell of hint.resultCells) {
      state.cells[cell.row][cell.col] = hint.kind === 'place-star' ? 'star' : 'cross';
    }
  }
  return state;
}

const forcedCache = new WeakMap<PuzzleState, Map<number, 'star' | 'cross'>>();

/**
 * Every undecided cell whose value the counter proves, as `cellId -> value`.
 *
 * Cell ids are `row * size + col`, the addressing schemas use. Cost: one count per
 * cell and value, a couple of seconds for a 61-cell position.
 */
export function forcedAt(state: PuzzleState): Map<number, 'star' | 'cross'> {
  const cached = forcedCache.get(state);
  if (cached) return cached;
  const size = state.def.size;
  const forced = new Map<number, 'star' | 'cross'>();
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (state.cells[row][col] !== 'empty') continue;
      const cell = row * size + col;
      for (const value of ['star', 'cross'] as const) {
        const verdict = checkEntailment(state, cell, value);
        if (verdict.kind === 'entailed') {
          forced.set(cell, value);
          break;
        }
      }
    }
  }
  forcedCache.set(state, forced);
  return forced;
}

/** Readable name for a cell id. */
export function rc(cell: number, size = 10): string {
  return `R${Math.floor(cell / size) + 1}C${(cell % size) + 1}`;
}

/** The position as ten lines of `.` (undecided), `S` (star), `x` (cross). */
export function draw(state: PuzzleState): string {
  return state.cells
    .map((row) =>
      row.map((cell) => (cell === 'star' ? 'S' : cell === 'cross' ? 'x' : '.')).join(''),
    )
    .join('\n');
}
