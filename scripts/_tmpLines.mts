/** Temporary: list which lines of a board have case-split results. */
import { createEmptyPuzzleState, type PuzzleState } from '../src/types/puzzle';
import { enumerateLinePlacements } from '../src/logic/techniques/lineCaseSplit';
import { propagateFixedPoint } from '../src/logic/propagation';
import { rowCells, colCells, emptyCells, countStars, cellLabelList } from '../src/logic/helpers';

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

function state(): PuzzleState {
  const s = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: REGIONS });
  BOARD.split('\n').forEach((line, r) => {
    [...line.trim()].forEach((ch, c) => {
      if (ch === 's') s.cells[r][c] = 'star';
      else if (ch === 'x') s.cells[r][c] = 'cross';
    });
  });
  return s;
}

function dump(name: string, st: PuzzleState) {
  let filled = 0;
  for (let r = 0; r < 10; r += 1) for (let c = 0; c < 10; c += 1) if (st.cells[r][c] !== 'empty') filled += 1;
  console.log(`== ${name} filled=${filled}`);
  let budget = 30;
  for (const lineType of ['row', 'column'] as const) {
    for (let id = 0; id < 10; id += 1) {
      if (budget <= 0) { console.log('  budget out'); return; }
      const list = lineType === 'row' ? rowCells(st, id) : colCells(st, id);
      const remaining = 2 - countStars(st, list);
      if (remaining <= 0) continue;
      const empties = emptyCells(st, list);
      if (empties.length === 0 || remaining > 2 || empties.length > 4) continue;
      const placements = enumerateLinePlacements(st, empties, remaining);
      if (placements.length < 2 || placements.length > 4) continue;
      const results = placements.map((p) => {
        budget -= 1;
        return propagateFixedPoint(st, { cells: p, value: 'star' }, 8);
      });
      const dead = results.filter((r) => !r.ok) as any[];
      console.log(`  ${lineType} ${id + 1}: ${placements.length} placements, ${dead.length} dead`);
      placements.forEach((p, i) => {
        console.log(`    [${i}] ${cellLabelList(p)} ${results[i].ok ? 'ok' : 'DEAD: ' + (results[i] as any).contradiction}`);
      });
    }
  }
}

dump('REGIONS board', state());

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

dump('PUZZLE board', parsePuzzle(PUZZLE));
