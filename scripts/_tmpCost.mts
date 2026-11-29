/** Temporary: cost of G27/G28 on each position of the example-board walk. */
import { performance } from 'perf_hooks';

if (typeof (globalThis as any).requestAnimationFrame === 'undefined') {
  (globalThis as any).requestAnimationFrame = (cb: (t: number) => void) => setTimeout(() => cb(performance.now()), 0);
}

const { createEmptyPuzzleState } = await import('../src/types/puzzle.js');
const { findNextHint } = await import('../src/logic/techniques.js');
const { puzzleStateToBoardState } = await import('../src/logic/schemas/model/state.js');
const { G27Schema } = await import('../src/logic/schemas/schemas/G27_forcingChains.js');
const { G28Schema } = await import('../src/logic/schemas/schemas/G28_lineCaseSplit.js');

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
let walkTotal = 0;
let applyTotal = 0;
let branchTotal = 0;

for (let i = 0; i < 70; i += 1) {
  const ctx = { state: puzzleStateToBoardState(state), puzzleState: state };

  let t = performance.now();
  const apps = await G28Schema.apply(ctx);
  const applyMs = performance.now() - t;
  applyTotal += applyMs;

  t = performance.now();
  await G27Schema.branch(ctx);
  const b27 = performance.now() - t;
  t = performance.now();
  await G28Schema.branch(ctx);
  const b28 = performance.now() - t;
  branchTotal += b27 + b28;

  t = performance.now();
  const hint = await findNextHint(state);
  const ms = performance.now() - t;
  walkTotal += ms;

  if (applyMs > 5 || b27 > 5 || b28 > 5 || ms > 300 || !hint) {
    console.log(
      `${i + 1}\t${hint?.technique ?? 'NONE'}\t${ms.toFixed(0)}ms\tG28.apply=${applyMs.toFixed(1)}ms apps=${apps.length}\tG27.branch=${b27.toFixed(1)}ms G28.branch=${b28.toFixed(1)}ms`,
    );
  }
  if (!hint) break;
  for (const cell of hint.resultCells) {
    state.cells[cell.row][cell.col] = hint.kind === 'place-star' ? 'star' : 'cross';
  }
}

console.log(
  `# walk=${walkTotal.toFixed(0)}ms G28.apply=${applyTotal.toFixed(0)}ms G27+G28.branch=${branchTotal.toFixed(0)}ms`,
);
