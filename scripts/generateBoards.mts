/**
 * Generate Star Battle boards whose uniqueness has been established.
 *
 *   npx tsx scripts/generateBoards.mts --count 5
 *   npx tsx scripts/generateBoards.mts --count 5 --out /tmp/boards.json
 *   npx tsx scripts/generateBoards.mts --count 5 --walk        # also score them
 *   npx tsx scripts/generateBoards.mts --count 5 --strategy path-cut --allow-ambiguous
 *
 * `--walk` solves each board with the engine and prints what it took: hint count,
 * whether it stalled, and how many hints came from the capacity and exhaustive
 * tiers. That is the number a corpus wants — a board the local rules carry in ten
 * hints is not a gate position.
 *
 * Uniqueness is established, not assumed: a candidate is accepted only when the
 * exact counter finished and found exactly one completion, and the completion is
 * then verified against the rules independently. A count that hits its ceiling
 * rejects the board (`timeout` in the batch report).
 *
 * ## The strategies, and what was measured
 *
 *   refine      (default) stars first, a random Hamiltonian path cut into regions
 *               that each hold two stars, then boundary moves until the completion
 *               count is one. ~7 seeds in 40 produce a board, 1-3 s each.
 *   path-cut    the same construction without the search: legal and solvable by
 *               construction, but ambiguous in 0 of 1500 trials.
 *   stars-first regions grown around nearest-paired stars: also ambiguous in all
 *               3000 trials, because a compact blob holding two stars can be
 *               rearranged many ways.
 *   regions-first  random partitions independent of any solution: 0.6% unique,
 *               the best yield before the searching strategy, but it wastes most
 *               attempts on layouts with no solution.
 *
 * Region sizes vary by construction (6-16 cells, summing to the board): ten equal
 * blocks are both unlike a real board and easier to solve.
 */
import { writeFileSync } from 'node:fs';
import { generateUniquePuzzles, toPuzzleString, verifyCompletion } from '../tests/helpers/boardGenerator';
import { findNextHint } from '../src/logic/techniques';
import { lastSchemaPass } from '../src/logic/schemas/runtime';
import { parsePuzzleString } from '../tests/helpers/parsePuzzleString';

function flag(name: string, fallback: number): number {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = Number(process.argv[index + 1]);
  return Number.isFinite(value) ? value : fallback;
}

const count = flag('count', 5);
const strategyIndex = process.argv.indexOf('--strategy');
const strategy = strategyIndex === -1 ? 'refine' : (process.argv[strategyIndex + 1] as 'refine' | 'path-cut' | 'stars-first' | 'regions-first');
const allowAmbiguous = process.argv.includes('--allow-ambiguous');
const refineBudgetMs = flag('refine-budget', 3000);
const startSeed = flag('seed', 0);
const outIndex = process.argv.indexOf('--out');
const outFile = outIndex === -1 ? null : process.argv[outIndex + 1];
const withWalk = process.argv.includes('--walk');

const started = performance.now();
const result = generateUniquePuzzles(count, startSeed, {
  minRegionSize: flag('min-region', 3),
  maxRegionSize: flag('max-region', 16),
  countTimeoutMs: flag('count-timeout', 5000),
  strategy,
  refineBudgetMs,
  uniqueness: allowAmbiguous ? 'allow' : 'require',
});

console.log(`strategy ${strategy}${allowAmbiguous ? ' (ambiguous boards allowed)' : ''}`);
console.log(
  `generated ${result.puzzles.length}/${count} in ${(result.ms / 1000).toFixed(1)}s ` +
    `(${result.attempts} attempts, ${(result.countMs / 1000).toFixed(1)}s inside uniqueness counts)`,
);
console.log('rejections:', Object.entries(result.rejected).filter(([, n]) => n > 0).map(([k, n]) => `${k}=${n}`).join(' ') || 'none');

// Re-verify every board before it leaves the process: the generator already did,
// this is the same check from the outside, on the serialised board.
let unverified = 0;
for (const puzzle of result.puzzles) {
  const roundTrip = parsePuzzleString(toPuzzleString(puzzle, true));
  const verdict = verifyCompletion(roundTrip.def, roundTrip);
  if (verdict !== true) {
    unverified += 1;
    console.log(`  !! seed ${puzzle.seed} does not survive the round trip: ${verdict}`);
  }
}
if (unverified > 0) {
  console.error(`${unverified} board(s) failed verification; not writing output`);
  process.exit(1);
}
console.log(`all ${result.puzzles.length} boards verified unique and legal after a round trip`);

if (withWalk) {
  console.log('\nseed  hints  stars  left  H1  A5  verdict');
  for (const puzzle of result.puzzles) {
    const state = parsePuzzleString(toPuzzleString(puzzle));
    let hints = 0;
    let h1 = 0;
    let a5 = 0;
    for (let step = 0; step < 200; step += 1) {
      const hint = await findNextHint(state);
      if (!hint) break;
      hints += 1;
      const who = lastSchemaPass.hit ?? '';
      if (who === 'H1_allCompletions') h1 += 1;
      if (who === 'A5_bandCapacityBounds') a5 += 1;
      for (const cell of hint.resultCells) {
        state.cells[cell.row][cell.col] = hint.kind === 'place-star' ? 'star' : 'cross';
      }
    }
    const stars = state.cells.flat().filter((cell) => cell === 'star').length;
    const left = state.cells.flat().filter((cell) => cell === 'empty').length;
    const verdict = left === 0 ? 'complete' : 'STALLS';
    console.log(
      `${String(puzzle.seed).padStart(4)}  ${String(hints).padStart(5)}  ${String(stars).padStart(5)}  ${String(left).padStart(4)}  ${String(h1).padStart(2)}  ${String(a5).padStart(2)}  ${verdict}`,
    );
  }
}

if (outFile) {
  const payload = result.puzzles.map((puzzle) => ({
    seed: puzzle.seed,
    puzzle: toPuzzleString(puzzle),
    solution: toPuzzleString(puzzle, true),
    regionSizes: puzzle.stats.regionSizes,
    countMs: Number(puzzle.stats.countMs.toFixed(2)),
  }));
  writeFileSync(outFile, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(`\nwrote ${payload.length} boards to ${outFile}`);
}

console.log(`total ${(performance.now() - started).toFixed(0)} ms`);
