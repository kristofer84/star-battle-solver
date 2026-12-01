import { describe, it, expect } from 'vitest';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { findSchemaBasedHint } from '../src/logic/techniques/schemaBased';
import { C2Schema } from '../src/logic/schemas/schemas/C2_cagesRegionQuota';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import { enumerateRowBands } from '../src/logic/schemas/helpers/bandHelpers';
import { getMaxNonOverlappingBlocksInBand } from '../src/logic/schemas/helpers/blockHelpers';
import { CellState } from '../src/logic/schemas/model/types';
import type { BoardState } from '../src/logic/schemas/model/types';
import { parsePuzzleString } from './helpers/parsePuzzleString';

/**
 * C2 – 2×2 cages vs region quota.
 *
 * The rule concludes "these other cells of the region are crosses" from a band
 * whose disjoint 2×2 blocks each hold one star. It needs two premises and used
 * to state neither:
 *
 * - every empty cell of the band lies inside one of its blocks, or a star may
 *   sit elsewhere in the band and a block inside the region proves nothing;
 * - the blocks wholly inside the region number exactly the stars the region has
 *   left, or it may place another one beside them.
 *
 * The old body compared the block count with `getRegionBandQuota`, which is a
 * lower bound, so it treated "the region needs at least one star here" as "it
 * needs exactly one". On the board below it crossed R1C9, R3C7 and R5C6, and
 * every completion of that board holds a star in each of them.
 */

const EXAMPLE_REGIONS = [
  [0, 0, 0, 1, 1, 1, 2, 2, 3, 3],
  [0, 0, 0, 1, 1, 1, 2, 2, 3, 3],
  [4, 4, 0, 0, 1, 2, 2, 2, 2, 3],
  [4, 0, 0, 0, 1, 2, 2, 3, 2, 3],
  [4, 0, 5, 0, 1, 7, 7, 3, 3, 3],
  [4, 0, 5, 1, 1, 7, 3, 3, 9, 3],
  [4, 5, 5, 5, 1, 7, 3, 8, 9, 3],
  [4, 4, 5, 5, 5, 5, 5, 8, 9, 9],
  [4, 4, 6, 6, 6, 5, 5, 8, 9, 9],
  [6, 6, 6, 5, 5, 5, 5, 8, 9, 9],
];

/** A board as ten rows of `.` (empty), `s` (star) and `x` (cross). */
function stateFromMarks(marks: string[]) {
  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: EXAMPLE_REGIONS });
  for (let row = 0; row < 10; row += 1) {
    for (let col = 0; col < 10; col += 1) {
      const mark = marks[row][col];
      if (mark === 's') state.cells[row][col] = 'star';
      else if (mark === 'x') state.cells[row][col] = 'cross';
    }
  }
  return state;
}

function bandEmpties(board: BoardState, rows: number[]): number[] {
  const cells: number[] = [];
  for (const row of rows) {
    for (let col = 0; col < board.size; col += 1) {
      const cell = row * board.size + col;
      if (board.cellStates[cell] === CellState.Unknown) cells.push(cell);
    }
  }
  return cells;
}

describe('C2 cages vs region quota', () => {
  it('refuses a band whose empty cells lie outside its blocks', async () => {
    // Rows 1–2 on this board pack into three disjoint blocks, but R2C2 is empty
    // and in none of them, so a star may sit there: the block inside region B
    // holds nothing on its own. The old rule crossed R1C9, R3C7 and R5C6 here
    // anyway, and all three are stars in every completion of the board.
    const state = parsePuzzleString(`0x 0x 0x 0x 0s 1x 1 1 1 1x
2 2x 2s 0x 1x 1x 1 1x 1 3x
2 2x 0x 0x 1 3 3 3 3 3x
4x 4x 0s 4x 3 3 3x 3 3x 8
4x 4x 0x 4x 3x 3 3 7 7x 8
5x 4s 4x 4s 6x 6x 7x 7x 8x 8x
5x 6x 4x 6x 6x 6 6 7 7x 8
5s 6x 6x 6 7 7 7x 7x 8x 8
5x 5x 5x 6 6x 7x 9 9 9 9x
5x 5s 6x 6 9 9 9 9x 9 9x`);
    const board = puzzleStateToBoardState(state);

    const applications = (await C2Schema.apply({ state: board, size: 10 } as never)).filter(
      (app) => app.schemaId === C2Schema.id,
    );
    expect(applications).toHaveLength(0);

    // Why it stays quiet: rows 1–2 have an empty cell outside their blocks, so
    // the blocks do not have to hold one star each.
    const band = enumerateRowBands(board).find((entry) => entry.rows[0] === 0 && entry.rows.length === 2)!;
    const blocks = getMaxNonOverlappingBlocksInBand(band, board);
    const blockCells = new Set(blocks.flatMap((block) => block.cells));
    expect(bandEmpties(board, [0, 1]).some((cell) => !blockCells.has(cell))).toBe(true);

    // The board still gets a hint from the schema engine; only this rule holds
    // its tongue.
    expect(await findSchemaBasedHint(state)).not.toBeNull();
  });

  it('concludes only when both premises hold, and states them as data', async () => {
    // Puzzle 1, deep in a solve: rows 8–9 have two empty cells, both inside one
    // of the band's two disjoint blocks, and region J has one star left, in the
    // block it covers.
    const board = puzzleStateToBoardState(stateFromMarks([
      'xxxsxxsxxx',
      'xsxxxxxxsx',
      'xxxsxsxxxx',
      'sxxxxxxxxs',
      'xxxxsxsxxx',
      'xxsxxxxxsx',
      'sxxxxsxxxx',
      'xx.xxxxsx.',
      'xx.xsxxxx.',
      'x.xxxxxsx.',
    ]));

    const applications = (await C2Schema.apply({ state: board, size: 10 } as never)).filter(
      (app) => app.schemaId === C2Schema.id,
    );
    expect(applications).toHaveLength(1);

    const [application] = applications;
    expect(application.deductions).toEqual([{ type: 'forceEmpty', cell: 99 }]);

    const claim = application.claims![0];
    expect(claim.cell).toBe(99);
    expect(claim.value).toBe('cross');

    const reason = claim.reason;
    expect(reason.kind).toBe('cageQuota');
    if (reason.kind !== 'cageQuota') return;
    expect(reason.unit).toEqual({ kind: 'region', index: 9 });
    expect(reason.band).toEqual({ kind: 'rowBand', indices: [7, 8] });
    expect(reason.blocks).toEqual([[78, 79, 88, 89]]);
    expect(reason.quota).toBe(reason.blocks.length);
    expect(reason.bandBlocks).toHaveLength(2);
    expect(reason.cells).toEqual([99]);

    // The premise as data: the band's blocks are one star each, every empty
    // cell of the band lies inside one of them, and the marked cell is outside
    // every block the region owns.
    const bandBlockCells = new Set(reason.bandBlocks.flat());
    expect(reason.bandBlocks.every((block) => block.length === 4)).toBe(true);
    expect([...reason.candidates].sort((a, b) => a - b)).toEqual(bandEmpties(board, [7, 8]));
    expect(reason.candidates.every((cell) => bandBlockCells.has(cell))).toBe(true);
    for (const block of reason.blocks) {
      expect(block.every((cell) => bandBlockCells.has(cell))).toBe(true);
    }
    expect(new Set(reason.blocks.flat()).has(claim.cell)).toBe(false);

    expect(renderClaims(application.claims!, board)).toBe(
      'region J still needs 1 star in rows 8–9, and rows 8–9 still need 2 stars; every empty cell there lies inside one of 2 disjoint 2×2 blocks, so each block holds exactly one of them. The block R8C9 to R9C10 lies wholly inside region J, so it holds one of those stars, and that is every star region J still needs: R10C10 must be a cross.',
    );
  });
});
