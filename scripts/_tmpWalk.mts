/** Temporary: print the hint sequence of the published example board. */
import { performance } from 'perf_hooks';

if (typeof (globalThis as any).requestAnimationFrame === 'undefined') {
  (globalThis as any).requestAnimationFrame = (cb: (t: number) => void) => setTimeout(() => cb(performance.now()), 0);
}

const { createEmptyPuzzleState } = await import('../src/types/puzzle.js');
const { findNextHint } = await import('../src/logic/techniques.js');

const REGIONS = [
  [10, 10, 10, 1, 1, 1, 2, 2, 3, 3],
  [10, 10, 10, 1, 1, 1, 2, 2, 3, 3],
  [4, 4, 10, 10, 1, 2, 2, 2, 2, 3],
  [4, 10, 10, 10, 1, 2, 2, 3, 2, 3],
  [4, 10, 5, 10, 1, 7, 7, 3, 3, 3],
  [4, 10, 5, 1, 1, 7, 3, 3, 9, 3],
  [4, 5, 5, 5, 1, 7, 3, 8, 9, 3],
  [4, 4, 5, 5, 5, 5, 5, 8, 9, 9],
  [4, 4, 6, 6, 6, 5, 5, 8, 9, 9],
  [6, 6, 6, 5, 5, 5, 5, 8, 9, 9],
];

const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: REGIONS });
const start = performance.now();
let n = 0;
for (let i = 0; i < 120; i += 1) {
  const hint = await findNextHint(state);
  if (!hint) break;
  n += 1;
  const cells = hint.resultCells.map((c) => `${c.row},${c.col}`).join(' ');
  console.log(`${n}\t${hint.technique}\t${hint.kind}\t${cells}`);
  for (const cell of hint.resultCells) {
    state.cells[cell.row][cell.col] = hint.kind === 'place-star' ? 'star' : 'cross';
  }
}
console.log(`# hints=${n} wall=${(performance.now() - start).toFixed(0)}ms`);
