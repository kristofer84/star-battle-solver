/**
 * Crosses before the second star, with the counting rule stated and both orderings
 * measured by the same code.
 *
 *   npx tsx scripts/countOpening.mts                 # pipeline order, all bundled boards
 *   npx tsx scripts/countOpening.mts --star-first    # star-first ordering (enumerated marks)
 *
 * The rule: the hint index of the first and second star, and the number of cross
 * hints between them. Every hint in the pipeline walk carries exactly one mark, so
 * hints and marks agree there; the star-first walk is per mark by construction.
 *
 * Star-first is the variant the order probe uses: at each step take the marks the
 * pipeline *could* take (collection pass + branch pass, filtered to those the board
 * entails) and prefer a star. It is not a shipped strategy — it is the measurement
 * that says what the selection order costs.
 */
import { findNextHint } from '../src/logic/techniques';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import { EXAMPLE_REGIONS } from '../tests/fixtures/exampleBoard';
import { samplePuzzles } from '../src/specs/samplePuzzles';
import { parsePuzzleString } from '../tests/helpers/parsePuzzleString';
import { getAllSchemaApplications, findBranchSchemaApplication } from '../src/logic/schemas/runtime';
import { checkEntailment } from '../tests/helpers/soundnessOracle';
import type { PuzzleState } from '../src/types/puzzle';

// Both spellings, because the flag is quoted in more than one place in the docs.
const starFirst = process.argv.includes('--star-first') || process.argv.includes('--strategy=star-first');
const onlyExample = process.argv.includes('--only-example');

interface Mark {
  cell: number;
  value: 'star' | 'cross';
}

/** Marks the pipeline could take at this position, filtered to the entailed ones. */
async function availableMarks(state: PuzzleState): Promise<Mark[]> {
  const marks: Mark[] = [];
  const seen = new Set<string>();
  const push = (cell: number, value: 'star' | 'cross') => {
    const row = Math.floor(cell / state.def.size);
    const col = cell % state.def.size;
    if (state.cells[row][col] !== 'empty') return;
    const key = `${cell}:${value}`;
    if (seen.has(key)) return;
    seen.add(key);
    marks.push({ cell, value });
  };
  for (const app of await getAllSchemaApplications(state)) {
    for (const ded of app.deductions) {
      if ('kind' in ded) continue;
      push(ded.cell, ded.type === 'forceStar' ? 'star' : 'cross');
    }
  }
  const branch = await findBranchSchemaApplication(state);
  if (branch) {
    for (const ded of branch.deductions) {
      if ('kind' in ded) continue;
      push(ded.cell, ded.type === 'forceStar' ? 'star' : 'cross');
    }
  }
  return marks.filter((mark) => checkEntailment(state, mark.cell, mark.value).kind === 'entailed');
}

const boards: Array<[string, PuzzleState]> = [
  ['example', createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: EXAMPLE_REGIONS })],
  ...samplePuzzles.map((p) => [p.name, parsePuzzleString(p.data)] as [string, PuzzleState]),
];

console.log(`strategy: ${starFirst ? 'star-first (enumerated marks)' : 'pipeline (findNextHint)'}`);
const startedAt = performance.now();
console.log('board          hints marks  star1@  star2@  crosses-before-star2  star2 by');
for (const [name, state] of boards) {
  if (onlyExample && name !== 'example') continue;
  let hints = 0;
  const starAt: number[] = [];
  let secondStarBy = '';
  while (hints < 200) {
    if (starFirst) {
      const available = await availableMarks(state);
      if (available.length === 0) break;
      const chosen = available.find((mark) => mark.value === 'star') ?? available[0];
      hints += 1;
      if (chosen.value === 'star') {
        starAt.push(hints);
        if (starAt.length === 2) secondStarBy = 'enumerated star';
      }
      const row = Math.floor(chosen.cell / state.def.size);
      const col = chosen.cell % state.def.size;
      state.cells[row][col] = chosen.value === 'star' ? 'star' : 'cross';
    } else {
      const hint = await findNextHint(state);
      if (!hint) break;
      hints += 1;
      if (hint.kind === 'place-star') {
        starAt.push(hints);
        if (starAt.length === 2) secondStarBy = hint.technique;
      }
      for (const cell of hint.resultCells) {
        state.cells[cell.row][cell.col] = hint.kind === 'place-star' ? 'star' : 'cross';
      }
    }
  }
  const stars = state.cells.flat().filter((cell) => cell === 'star').length;
  const crosses = starAt.length >= 2 ? starAt[1] - starAt[0] - 1 : -1;
  const elapsed = performance.now() - startedAt;
  console.log(
    `${name.padEnd(14)} ${String(hints).padStart(5)} ${String(hints).padStart(5)} ${String(starAt[0]).padStart(7)} ${String(starAt[1] ?? '-').padStart(7)} ${String(crosses).padStart(21)}  ${secondStarBy}  (stars ${stars}, cumulative ${elapsed.toFixed(0)} ms)`,
  );
}
