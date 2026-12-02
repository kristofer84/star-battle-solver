/**
 * Turn a directory of generated batches into the committed test fixture.
 *
 *   npx tsx scripts/buildGeneratedFixture.mts /tmp/gen
 *
 * Every board is re-verified here rather than trusted: it must parse, its recorded
 * completion must satisfy the rules, and the exact counter must finish at exactly
 * one completion. The fixture also records what the solver does with the board
 * (which tier answers its hints), because that is what makes the set useful as a
 * capability regression: a set that quietly becomes all-easy stops testing anything.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { parsePuzzleString } from '../tests/helpers/parsePuzzleString';
import { verifyCompletion } from '../tests/helpers/boardGenerator';
import { countSolutions } from '../src/logic/search';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import { findNextHint } from '../src/logic/techniques';
import { lastSchemaPass } from '../src/logic/schemas/runtime';

const directory = process.argv[2] ?? '/tmp/gen';
const out = 'tests/fixtures/generatedBoards.json';

interface BatchBoard {
  seed: number;
  puzzle: string;
  solution: string;
  regionSizes: number[];
  countMs: number;
}

interface Entry {
  seed: number;
  puzzle: string;
  solution: string;
  regionSizes: number[];
  unique: true;
  hints: number;
  stars: number;
  capacityHints: number;
  searchHints: number;
  walkMs: number;
}

const seen = new Set<string>();
const entries: Entry[] = [];

for (const file of readdirSync(directory).filter((name) => name.endsWith('.json')).sort()) {
  const boards: BatchBoard[] = JSON.parse(readFileSync(`${directory}/${file}`, 'utf8'));
  for (const board of boards) {
    if (seen.has(board.puzzle)) continue;
    seen.add(board.puzzle);

    const state = parsePuzzleString(board.puzzle);
    const solutionState = parsePuzzleString(board.solution);
    const verdict = verifyCompletion(state.def, solutionState);
    if (verdict !== true) {
      console.warn(`seed ${board.seed}: completion is not legal (${verdict}); skipping`);
      continue;
    }
    const count = countSolutions(createEmptyPuzzleState(state.def), { maxCount: 2, timeoutMs: 10_000 });
    if (count.timedOut || count.count !== 1) {
      console.warn(`seed ${board.seed}: count finished at ${count.count} (timedOut=${count.timedOut}); skipping`);
      continue;
    }

    let hints = 0;
    let capacityHints = 0;
    let searchHints = 0;
    const started = performance.now();
    for (let step = 0; step < 200; step += 1) {
      const hint = await findNextHint(state);
      if (!hint) break;
      hints += 1;
      const who = lastSchemaPass.hit ?? '';
      if (who === 'A5_bandCapacityBounds') capacityHints += 1;
      if (who === 'H1_allCompletions') searchHints += 1;
      for (const cell of hint.resultCells) {
        state.cells[cell.row][cell.col] = hint.kind === 'place-star' ? 'star' : 'cross';
      }
    }
    const walkMs = performance.now() - started;
    const stars = state.cells.flat().filter((cell) => cell === 'star').length;
    if (hints !== 100 || stars !== 20) {
      console.warn(`seed ${board.seed}: walk ended at ${hints} hints / ${stars} stars; skipping`);
      continue;
    }

    entries.push({
      seed: board.seed,
      puzzle: board.puzzle,
      solution: board.solution,
      regionSizes: board.regionSizes,
      unique: true,
      hints,
      stars,
      capacityHints,
      searchHints,
      walkMs: Math.round(walkMs),
    });
  }
}

entries.sort((a, b) => b.searchHints - a.searchHints || b.capacityHints - a.capacityHints || a.seed - b.seed);

writeFileSync(
  out,
  `${JSON.stringify(
    {
      note:
        'Generated Star Battle boards with proven uniqueness, from scripts/generateBoards.mts. ' +
        'Regenerate the batch, then this file, with scripts/buildGeneratedFixture.mts. ' +
        'capacityHints/searchHints are what answered the hint walk, which is what makes the set a difficulty profile.',
      boards: entries,
    },
    null,
    2,
  )}\n`,
);

console.log(`wrote ${entries.length} boards to ${out}`);
for (const entry of entries) {
  console.log(
    `  seed ${String(entry.seed).padStart(4)}  hints ${entry.hints}  capacity ${String(entry.capacityHints).padStart(2)}  search ${entry.searchHints}  walk ${String(entry.walkMs).padStart(4)}ms  sizes ${entry.regionSizes.slice().sort((a, b) => a - b).join(',')}`,
  );
}
