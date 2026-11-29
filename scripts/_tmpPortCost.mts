/**
 * Temporary: walk the example board with G27/G28 active and neutralised, to
 * measure this port's cost and its effect on the hint sequence.
 */
import { performance } from 'perf_hooks';

if (typeof (globalThis as any).requestAnimationFrame === 'undefined') {
  (globalThis as any).requestAnimationFrame = (cb: (t: number) => void) => setTimeout(() => cb(performance.now()), 0);
}

const { createEmptyPuzzleState } = await import('../src/types/puzzle.js');
const { findNextHint } = await import('../src/logic/techniques.js');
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

async function walk(limit: number): Promise<{ lines: string[]; ms: number; hints: number }> {
  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: REGIONS });
  const lines: string[] = [];
  const start = performance.now();
  for (let i = 0; i < limit; i += 1) {
    const hint = await findNextHint(state);
    if (!hint) break;
    lines.push(`${hint.technique} ${hint.kind} ${hint.resultCells.map((c) => `${c.row},${c.col}`).join(' ')}`);
    for (const cell of hint.resultCells) {
      state.cells[cell.row][cell.col] = hint.kind === 'place-star' ? 'star' : 'cross';
    }
  }
  return { lines, ms: performance.now() - start, hints: lines.length };
}

const g27Branch = G27Schema.branch;
const g28Branch = G28Schema.branch;
const g28Apply = G28Schema.apply;

// Warm the module-level caches first, so the first measured walk is not paying
// for the shape catalog and the region cache.
await walk(3);

// Neutralise the two schemas: the registry holds these objects, so replacing the
// methods is enough to measure the pipeline without them.
G27Schema.branch = async () => [];
G28Schema.branch = async () => [];
G28Schema.apply = async () => [];
const off12 = await walk(12);
console.log(`# off    12-step walk: ${off12.hints} hints, ${off12.ms.toFixed(0)}ms`);
G27Schema.branch = g27Branch;
G28Schema.branch = g28Branch;
G28Schema.apply = g28Apply;
const on12 = await walk(12);
console.log(`# active 12-step walk: ${on12.hints} hints, ${on12.ms.toFixed(0)}ms`);
console.log(`# sequence identical for the first 12: ${JSON.stringify(on12.lines) === JSON.stringify(off12.lines)}`);

G27Schema.branch = async () => [];
G28Schema.branch = async () => [];
G28Schema.apply = async () => [];
const offAll = await walk(200);
console.log(`# off    full walk: ${offAll.hints} hints, ${offAll.ms.toFixed(0)}ms`);
G27Schema.branch = g27Branch;
G28Schema.branch = g28Branch;
G28Schema.apply = g28Apply;
const onAll = await walk(200);
console.log(`# active full walk: ${onAll.hints} hints, ${onAll.ms.toFixed(0)}ms`);

G27Schema.branch = g27Branch;
G28Schema.branch = g28Branch;
G28Schema.apply = g28Apply;

const differences = onAll.lines
  .map((line, index) => (line === offAll.lines[index] ? null : `${index + 1}: ${line} | off: ${offAll.lines[index] ?? '-'}`))
  .filter((entry): entry is string => entry !== null);
console.log(`# hints where the port changes the mark: ${differences.length}`);
for (const difference of differences.slice(0, 25)) console.log(`  ${difference}`);
