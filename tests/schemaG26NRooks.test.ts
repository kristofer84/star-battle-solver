import { describe, expect, it } from 'vitest';
import { G26Schema } from '../src/logic/schemas/schemas/G26_nRooks';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';
import { getAllSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';

const ctxOf = (state: PuzzleState) => ({
  state: puzzleStateToBoardState(state),
  puzzleState: state,
});

function setCells(state: PuzzleState, stars: [number, number][], crosses: [number, number][]): void {
  for (const [row, col] of stars) state.cells[row][col] = 'star';
  for (const [row, col] of crosses) state.cells[row][col] = 'cross';
}

/** One region per row, so a cross never falls out of a region quota. */
function rowRegionsState(): PuzzleState {
  const def = createEmptyPuzzleDef();
  for (let row = 0; row < def.size; row += 1) {
    for (let col = 0; col < def.size; col += 1) def.regions[row][col] = row + 1;
  }
  return createEmptyPuzzleState(def);
}

/**
 * The state the old unit test used: columns 0 and 1 are crossed from row 2 down,
 * so block column 0 is empty in block rows 1-4 and block row 0 still owes the
 * empty block its column 1 has nowhere else to put.
 */
function forcedBlockState(): PuzzleState {
  const state = rowRegionsState();
  const crosses: [number, number][] = [];
  for (let row = 2; row < 10; row += 1) {
    crosses.push([row, 0], [row, 1]);
  }
  setCells(state, [], crosses);
  return state;
}

function crossesOf(app: SchemaApplication): number[] {
  return app.deductions
    .filter((deduction): deduction is { cell: number; type: 'forceStar' | 'forceEmpty' } => !('kind' in deduction))
    .filter((deduction) => deduction.type === 'forceEmpty')
    .map((deduction) => deduction.cell)
    .sort((left, right) => left - right);
}

describe('G26_nRooks', () => {
  it('empties the only block its block column can still spend', async () => {
    const state = forcedBlockState();
    const apps = await G26Schema.apply(ctxOf(state));

    expect(apps).toHaveLength(1);
    const app = apps[0];
    expect(app.params.blockRow).toBe(0);
    expect(app.params.blockCol).toBe(1);
    expect(app.params.blockCells).toEqual([2, 3, 12, 13]);
    expect(crossesOf(app)).toEqual([2, 3, 12, 13]);

    // The block itself is stated as a 2×2 fact, addressed by its top-left cell.
    expect(app.deductions[0]).toEqual({ kind: 'block', topLeft: 2, maxStars: 0 });

    // The permutation argument as a typed reason: the block lattice position it
    // read, the block it proved empty and the cells still open in it.
    expect(app.claims?.every((claim) => claim.reason.kind === 'nRooks')).toBe(true);
    expect(app.claims?.[0].reason).toEqual({
      kind: 'nRooks',
      blockRow: 0,
      blockCol: 1,
      block: [2, 3, 12, 13],
      cells: [2, 3, 12, 13],
    });
    expect(buildSchemaNarrative(app!, state).baseExplanation).toBe(
      'Block row 1 and block column 2 each hold exactly one empty 2×2 block, '
      + 'and the block at R1C3 to R2C4 is the only candidate left for both, so it is empty: '
      + 'R1C3, R1C4, R2C3 and R2C4 must all be crosses.',
    );
  });

  it('covers every cell of the board with exactly one block', () => {
    const state = rowRegionsState();
    const memberships = new Map<number, number>();
    for (let bRow = 0; bRow < 5; bRow += 1) {
      for (let bCol = 0; bCol < 5; bCol += 1) {
        const cells = [
          bRow * 2 * 10 + bCol * 2,
          bRow * 2 * 10 + bCol * 2 + 1,
          (bRow * 2 + 1) * 10 + bCol * 2,
          (bRow * 2 + 1) * 10 + bCol * 2 + 1,
        ];
        for (const cellId of cells) memberships.set(cellId, (memberships.get(cellId) ?? 0) + 1);
      }
    }
    expect(memberships.size).toBe(100);
    for (const count of memberships.values()) expect(count).toBe(1);
    expect(state.cells).toHaveLength(10);
  });

  it('says nothing when no block row is that tight', async () => {
    const state = rowRegionsState();
    setCells(state, [[0, 0], [2, 2], [4, 4]], []);
    expect(await G26Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('says nothing once the block is already crossed', async () => {
    const state = forcedBlockState();
    setCells(state, [], [[0, 2], [0, 3], [1, 2], [1, 3]]);
    expect(await G26Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('is gated to the 10×10 two-star board', async () => {
    const def = createEmptyPuzzleDef();
    def.size = 8;
    def.regions = Array.from({ length: 8 }, (_, row) => new Array<number>(8).fill(row));
    const state = createEmptyPuzzleState(def);
    expect(await G26Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('is registered at tier 3, right after G25', () => {
    initSchemas();
    const schema = getSchema('G26_nRooks');
    expect(schema).toBeDefined();
    expect(schema!.tier).toBe(3);
    expect(schema!.priority).toBe(26);

    const ids = getAllSchemas().map((registered) => registered.id);
    expect(ids.indexOf('G26_nRooks')).toBeGreaterThan(ids.indexOf('G25_fish'));
  });
});
