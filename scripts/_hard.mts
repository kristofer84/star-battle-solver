import { tryGenerate, toPuzzleString } from '../tests/helpers/boardGenerator';
import { findNextHint } from '../src/logic/techniques';
import { lastSchemaPass } from '../src/logic/schemas/runtime';
import { parsePuzzleString } from '../tests/helpers/parsePuzzleString';

console.log('seed  hints  ms  H1  A5  sizes');
for (const seed of [40, 76]) {
  const attempt = tryGenerate(seed, { strategy: 'refine', refineMoves: 400 });
  if (!attempt.ok) { console.log(`${seed} rejected ${attempt.reason}`); continue; }
  const state = parsePuzzleString(toPuzzleString(attempt.puzzle));
  let hints = 0, h1 = 0, a5 = 0, ms = 0;
  for (let step = 0; step < 200; step += 1) {
    const t0 = performance.now();
    const hint = await findNextHint(state);
    ms += performance.now() - t0;
    if (!hint) break;
    hints += 1;
    const who = lastSchemaPass.hit ?? '';
    if (who === 'H1_allCompletions') h1 += 1;
    if (who === 'A5_bandCapacityBounds') a5 += 1;
    for (const cell of hint.resultCells) state.cells[cell.row][cell.col] = hint.kind === 'place-star' ? 'star' : 'cross';
  }
  console.log(`${String(seed).padStart(4)} ${String(hints).padStart(5)} ${ms.toFixed(0).padStart(4)} ${String(h1).padStart(3)} ${String(a5).padStart(3)}  ${[...attempt.puzzle.stats.regionSizes].sort((a, b) => a - b).join(',')}`);
}
