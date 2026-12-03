/** Crosses before the second star, with the counting rule stated. */
import { findNextHint } from '../src/logic/techniques';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import { EXAMPLE_REGIONS } from '../tests/fixtures/exampleBoard';
import { samplePuzzles } from '../src/specs/samplePuzzles';
import { parsePuzzleString } from '../tests/helpers/parsePuzzleString';

const boards: Array<[string, ReturnType<typeof parsePuzzleString>]> = [
  ['example', createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: EXAMPLE_REGIONS })],
  ...samplePuzzles.map((p) => [p.name, parsePuzzleString(p.data)] as [string, ReturnType<typeof parsePuzzleString>]),
];

console.log('board          hints marks  star1@  star2@  crosses-before-star2  star2 by');
for (const [name, state] of boards) {
  let hints = 0;
  let marks = 0;
  const starHint: number[] = [];
  let secondStarBy = '';
  while (hints < 200) {
    const hint = await findNextHint(state);
    if (!hint) break;
    hints += 1;
    marks += hint.resultCells.length;
    if (hint.kind === 'place-star') {
      starHint.push(hints);
      if (starHint.length === 2) secondStarBy = hint.technique;
    }
    for (const cell of hint.resultCells) {
      state.cells[cell.row][cell.col] = hint.kind === 'place-star' ? 'star' : 'cross';
    }
  }
  const crosses = starHint.length >= 2 ? starHint[1] - starHint[0] - 1 : -1;
  console.log(
    `${name.padEnd(14)} ${String(hints).padStart(5)} ${String(marks).padStart(5)} ${String(starHint[0]).padStart(7)} ${String(starHint[1] ?? '-').padStart(7)} ${String(crosses).padStart(21)}  ${secondStarBy}`,
  );
}
