/**
 * Measurement only: what does the capped completion enumeration cost, and what
 * does it prove, on the boards the solver actually walks?
 *
 *   npx tsx probeEnumCost.mts
 */
import { enumerateCompletions } from '../src/logic/search';
import { findNextHint } from '../src/logic/techniques';
import { samplePuzzles } from '../src/specs/samplePuzzles';
import { parsePuzzleString } from '../tests/helpers/parsePuzzleString';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleState } from '../src/types/puzzle';
import { EXAMPLE_REGIONS } from '../tests/fixtures/exampleBoard';
import { buildCorpus } from '../tests/helpers/stateCorpus';

const CAPS = [32, 64, 128, 256, 512];

function undecided(state: PuzzleState): number {
  let n = 0;
  for (const row of state.cells) for (const c of row) if (c === 'empty') n += 1;
  return n;
}

/** Cells every enumerated completion agrees on. */
function agreement(state: PuzzleState, completions: number[][]): number {
  const size = state.def.size;
  let agreed = 0;
  for (let cell = 0; cell < size * size; cell += 1) {
    const row = Math.floor(cell / size);
    const col = cell % size;
    if (state.cells[row][col] !== 'empty') continue;
    let stars = 0;
    for (const completion of completions) if (completion.includes(cell)) stars += 1;
    if (stars === 0 || stars === completions.length) agreed += 1;
  }
  return agreed;
}

function cost(state: PuzzleState, cap: number): string {
  const started = performance.now();
  const result = enumerateCompletions(state, { maxCount: cap, timeoutMs: 400 });
  const ms = performance.now() - started;
  return `cap=${String(cap).padStart(3)} n=${String(result.completions.length).padStart(3)} ` +
    `exhaustive=${result.exhaustive} ${ms.toFixed(1)}ms agree=${agreement(state, result.completions)}/${undecided(state)}`;
}

async function walkHints(
  state: PuzzleState,
  steps: number,
): Promise<{ state: PuzzleState; hints: number }> {
  let hints = 0;
  for (; hints < steps; hints += 1) {
    const hint = await findNextHint(state);
    if (!hint) break;
    state.cells[hint.resultCells[0].row][hint.resultCells[0].col] =
      hint.kind === 'place-star' ? 'star' : 'cross';
  }
  return { state, hints };
}

async function main(): Promise<void> {
  console.log('=== empty board ===');
  const empty = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: EXAMPLE_REGIONS });
  for (const cap of CAPS) console.log('empty ' + cost(empty, cap));

  console.log('\n=== the two stall positions (walked to where they used to stop) ===');
  // 1 hint for Maho Yokota, 26 for Puzzle 5: the positions the tier is for. The
  // tier is live now, so walking "until nothing applies" runs past them.
  for (const [index, steps] of [[2, 1], [4, 26]] as const) {
    const { state, hints } = await walkHints(parsePuzzleString(samplePuzzles[index].data), steps);
    console.log(`${samplePuzzles[index].name}: ${hints} hints, ${undecided(state)} undecided`);
    for (const cap of CAPS) console.log('  ' + cost(state, cap));
  }

  console.log('\n=== soundness corpus (cap 200) ===');
  for (const entry of buildCorpus()) {
    const started = performance.now();
    const result = enumerateCompletions(entry.state, { maxCount: 200, timeoutMs: 400 });
    const ms = performance.now() - started;
    console.log(
      `${entry.label.padEnd(42)} ${ms.toFixed(2)}ms n=${result.completions.length}` +
        `${result.exhaustive ? '' : ' TRUNCATED'} agree=${agreement(entry.state, result.completions)}`,
    );
  }

  console.log('\n=== every position of every bundled walk (cap 200) ===');
  for (const puzzle of samplePuzzles) {
    const state = parsePuzzleString(puzzle.data);
    const times: number[] = [];
    const counts: number[] = [];
    let truncated = 0;
    for (let step = 0; step < 200; step += 1) {
      const started = performance.now();
      const result = enumerateCompletions(state, { maxCount: 200, timeoutMs: 400 });
      times.push(performance.now() - started);
      counts.push(result.completions.length);
      if (!result.exhaustive) truncated += 1;
      const hint = await findNextHint(state);
      if (!hint) break;
      state.cells[hint.resultCells[0].row][hint.resultCells[0].col] =
        hint.kind === 'place-star' ? 'star' : 'cross';
    }
    times.sort((a, b) => a - b);
    const mean = times.reduce((a, b) => a + b, 0) / times.length;
    console.log(
      `${puzzle.name.padEnd(14)} positions=${String(times.length).padStart(3)} ` +
        `median=${times[Math.floor(times.length / 2)].toFixed(2)}ms ` +
        `p90=${times[Math.floor(times.length * 0.9)].toFixed(2)}ms ` +
        `max=${times[times.length - 1].toFixed(1)}ms mean=${mean.toFixed(2)}ms ` +
        `maxCompletions=${Math.max(...counts)} truncated=${truncated}`,
    );
  }
}

await main();
