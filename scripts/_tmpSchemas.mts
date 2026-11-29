/** Temporary: inspect G27/G28 output on the test boards. */
import { createEmptyPuzzleState, type PuzzleState } from '../src/types/puzzle';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { G28Schema } from '../src/logic/schemas/schemas/G28_lineCaseSplit';
import { G27Schema } from '../src/logic/schemas/schemas/G27_forcingChains';
import { deadHypothesisDeductions, commonDeductions } from '../src/logic/schemas/branchResolver';
import { branchExplanation } from '../src/logic/schemas/runtime';
import { renderExplanation } from '../src/logic/schemas/explanations/templates';

const ctxOf = (state: PuzzleState) => ({ state: puzzleStateToBoardState(state), puzzleState: state });

const REGIONS: number[][] = [
  [0, 0, 0, 0, 1, 1, 1, 1, 1, 1],
  [0, 0, 0, 7, 7, 1, 1, 1, 1, 1],
  [5, 0, 7, 7, 7, 7, 1, 1, 1, 3],
  [5, 5, 4, 7, 7, 6, 6, 6, 6, 3],
  [5, 5, 4, 4, 6, 6, 6, 6, 6, 3],
  [5, 4, 4, 4, 8, 8, 6, 6, 3, 3],
  [5, 4, 4, 4, 8, 8, 6, 3, 3, 3],
  [9, 9, 9, 9, 9, 8, 2, 2, 3, 3],
  [9, 9, 9, 9, 9, 2, 2, 2, 2, 3],
  [9, 9, 9, 9, 2, 2, 2, 2, 2, 2],
];

const BOARD = `xxs..xxxsx
..x.sx.xxx
xsxxxx....
.x..sxsxx.
..s...xxx.
x..xxs.sxx
sxxsx.xxxx
xx.xxsxxsx
.s.sx.xx..
xx..xxxsxs`;

function regionsState(): PuzzleState {
  const s = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: REGIONS });
  BOARD.split('\n').forEach((line, r) => {
    [...line.trim()].forEach((ch, c) => {
      if (ch === 's') s.cells[r][c] = 'star';
      else if (ch === 'x') s.cells[r][c] = 'cross';
    });
  });
  return s;
}

const PUZZLE = `0x 0x 0x 0x 0x 1s 1x 2s 2x 2x
0x 0 0x 3 3x 3x 1x 1x 1x 2s
0x 0 0x 3 4x 3 3 1 5x 5x
0x 0 0x 0 4 3x 6x 1x 1 5
4x 4 4x 4 4 3x 6s 6x 1x 5x
7 8x 8 4 3x 3x 8x 6x 6s 5x
7 8x 8 4x 4 3 8 5x 5x 5x
7 8x 8 8 8 3x 8 5x 5 5
7 7x 7x 9x 8x 8x 8 5 5 8x
7x 7x 9s 9x 9s 8x 8x 8x 8x 8x`;

function parsePuzzle(puzzleStr: string): PuzzleState {
  const lines = puzzleStr.trim().split('\n').map((l) => l.trim());
  const regions: number[][] = [];
  for (let r = 0; r < 10; r += 1) {
    const cells = lines[r].split(/\s+/);
    const regionRow: number[] = [];
    for (let c = 0; c < 10; c += 1) {
      const m = cells[c].match(/^(\d+)([xs]?)$/);
      if (!m) throw new Error(`bad ${cells[c]}`);
      regionRow.push(parseInt(m[1], 10));
    }
    regions.push(regionRow);
  }
  const s = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
  for (let r = 0; r < 10; r += 1) {
    const cells = lines[r].split(/\s+/);
    for (let c = 0; c < 10; c += 1) {
      const m = cells[c].match(/^(\d+)([xs]?)$/);
      if (!m) continue;
      if (m[2] === 's') s.cells[r][c] = 'star';
      else if (m[2] === 'x') s.cells[r][c] = 'cross';
    }
  }
  return s;
}

async function dump(name: string, state: PuzzleState) {
  const ctx = ctxOf(state);
  const branches = await G28Schema.branch(ctx);
  console.log(`== ${name}: ${branches.length} branches`);
  for (const b of branches) {
    console.log(`  hypo ${JSON.stringify(b.hypothesis)} contradiction=${b.contradiction ?? '-'}`);
    if (b.explanation) console.log(`    prose: ${b.explanation}`);
  }
  console.log(`  dead→ ${JSON.stringify(deadHypothesisDeductions(branches))}`);
  console.log(`  common→ ${JSON.stringify(commonDeductions(branches))}`);
  const marks = deadHypothesisDeductions(branches);
  this;
  const instance = branchExplanation('G28_lineCaseSplit', branches, marks as any);
  console.log(`  instance: ${renderExplanation(instance, ctx).join(' | ')}`);

  const apps = await G28Schema.apply(ctx);
  console.log(`  apply: ${apps.length}`);
  for (const app of apps) {
    console.log(`    deductions: ${JSON.stringify(app.deductions)}`);
    console.log(`    text: ${renderExplanation(app.explanation, ctx).join(' | ')}`);
  }
}

await dump('REGIONS', regionsState());
await dump('PUZZLE', parsePuzzle(PUZZLE));

const rowRegions: number[][] = [];
for (let r = 0; r < 10; r += 1) rowRegions.push(new Array(10).fill(r));
const split = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: rowRegions });
for (const c of [0, 1, 2, 4, 5, 6, 9]) split.cells[2][c] = 'cross';
const b27 = await G27Schema.branch(ctxOf(split));
console.log(`== G27: ${JSON.stringify(b27.map((b) => [b.hypothesis, b.contradiction ?? '-']))}`);
console.log(`  dead→ ${JSON.stringify(deadHypothesisDeductions(b27))}`);
console.log(`  instance: ${renderExplanation(branchExplanation('G27_forcingChains', b27, deadHypothesisDeductions(b27) as any), ctxOf(split)).join(' | ')}`);
