/**
 * G26 – N Rooks
 *
 * On a 10×10 two-star board every aligned 2×2 block holds at most one star, and
 * there are 25 of them for 20 stars. Put two ways:
 *
 *   25 blocks, at most one star each, 20 stars
 *     ⇒ exactly 20 blocks hold a star and exactly 5 are empty;
 *   5 blocks per block row, 2 two-star rows = 4 stars per block row
 *     ⇒ exactly one block per block row is empty (and the same per block
 *       column).
 *
 * So the empty blocks are a permutation of the 5 block rows and 5 block columns.
 * If a block row has no block that is *proved* empty, and one of its candidate
 * blocks lies in a block column where every other block either already holds a
 * star or sits in a block row that already has its empty block, then that column
 * still owes its empty block and this candidate is the only place left for it.
 * The candidate's four cells are crosses.
 *
 * This is the whole rule the deleted `techniques/nRooks.ts` implemented, and the
 * guards are ported with it: it runs only on the 10×10 two-star board, a block is
 * "proved empty" only when all four cells are impossible for a star (a cross, a
 * full row, column or region, or a placed star next door), and it declines when
 * the block's cells are already crossed.
 *
 * The permutation argument is why the gate is that narrow. With four stars per
 * block row and five blocks, "exactly one empty block per row" is forced; at any
 * other size or quota the count is not, and the same conclusion would be a
 * guess. The old body gated on exactly this (`size !== 10 || starsPerUnit !== 2`),
 * so the port keeps the gate instead of generalising the arithmetic.
 *
 * What is not carried over: the `deductions` arm that pushed a `maxStars: 1`
 * block fact for every non-empty block. Those are the 2×2 rule itself, which
 * G1_blockSingleStar states for the windows it can use, and pushing 25 of them
 * per position would flood the pool without adding a conclusion.
 *
 * Tier 3, priority 26: last of the pattern rows, and the only one that reads the
 * block lattice rather than a region shape.
 */

import type {
  Schema,
  SchemaContext,
  SchemaApplication,
  ExplanationInstance,
  SchemaDeduction,
} from '../types';
import type { BoardState, CellId } from '../model/types';
import { CellState, coordToCellId } from '../model/types';
import type { CellClaim } from '../explanation/claims';
import {
  buildPackingView,
  isViableStarCandidate,
  type PackingView,
} from '../helpers/packingCapacity';

interface BlockInfo {
  bRow: number;
  bCol: number;
  topLeft: CellId;
  cells: CellId[];
  mustEmpty: boolean;
  hasFixedStar: boolean;
}

interface BlockRowInfo {
  bRow: number;
  empties: BlockInfo[];
  unknowns: BlockInfo[];
}

interface BlockColInfo {
  bCol: number;
  empties: BlockInfo[];
  unknowns: BlockInfo[];
}

/**
 * A cell that cannot hold a star: crossed, or unknown but ruled out by a full
 * row, column or region, or by a placed star next door. `isViableStarCandidate`
 * is exactly that test, and the star case is answered before it because a star
 * is not "impossible" — the block holds it.
 */
function isImpossibleStar(state: BoardState, view: PackingView, cellId: CellId): boolean {
  const cellState = state.cellStates[cellId];
  if (cellState === CellState.Empty) return true;
  if (cellState === CellState.Star) return false;
  return !isViableStarCandidate(state, view, cellId);
}

function blockAt(bRow: number, bCol: number, size: number): BlockInfo {
  const row = bRow * 2;
  const col = bCol * 2;
  const cells = [
    coordToCellId({ row, col }, size),
    coordToCellId({ row, col: col + 1 }, size),
    coordToCellId({ row: row + 1, col }, size),
    coordToCellId({ row: row + 1, col: col + 1 }, size),
  ];
  return { bRow, bCol, topLeft: cells[0], cells, mustEmpty: false, hasFixedStar: false };
}

function analyseBlocks(state: BoardState, view: PackingView): BlockInfo[] {
  const perSide = state.size / 2;
  const blocks: BlockInfo[] = [];
  for (let bRow = 0; bRow < perSide; bRow += 1) {
    for (let bCol = 0; bCol < perSide; bCol += 1) {
      const block = blockAt(bRow, bCol, state.size);
      block.hasFixedStar = block.cells.some((cellId) => state.cellStates[cellId] === CellState.Star);
      block.mustEmpty = block.cells.every((cellId) => isImpossibleStar(state, view, cellId));
      blocks.push(block);
    }
  }
  return blocks;
}

function buildBlockRows(blocks: BlockInfo[], perSide: number): BlockRowInfo[] {
  const rows: BlockRowInfo[] = [];
  for (let bRow = 0; bRow < perSide; bRow += 1) {
    const rowBlocks = blocks.filter((block) => block.bRow === bRow);
    rows.push({
      bRow,
      empties: rowBlocks.filter((block) => block.mustEmpty),
      unknowns: rowBlocks.filter((block) => !block.mustEmpty && !block.hasFixedStar),
    });
  }
  return rows;
}

function buildBlockCols(
  blocks: BlockInfo[],
  blockRows: BlockRowInfo[],
  perSide: number,
): BlockColInfo[] {
  const rowsWithoutEmpty = new Set(
    blockRows.filter((row) => row.empties.length === 0).map((row) => row.bRow),
  );

  const cols: BlockColInfo[] = [];
  for (let bCol = 0; bCol < perSide; bCol += 1) {
    const colBlocks = blocks.filter((block) => block.bCol === bCol);
    cols.push({
      bCol,
      empties: colBlocks.filter((block) => block.mustEmpty),
      unknowns: colBlocks.filter(
        (block) =>
          !block.mustEmpty && !block.hasFixedStar && rowsWithoutEmpty.has(block.bRow),
      ),
    });
  }
  return cols;
}

/** The block whose column has nothing else to put its empty block on. */
function findForcedEmptyBlock(rows: BlockRowInfo[], cols: BlockColInfo[]): BlockInfo | null {
  for (const row of rows) {
    if (row.empties.length >= 1) continue;

    for (const candidate of row.unknowns) {
      const colInfo = cols.find((col) => col.bCol === candidate.bCol);
      if (!colInfo) continue;

      // The column already has its empty block in another block row.
      if (colInfo.empties.some((block) => block.bRow !== candidate.bRow)) continue;

      // Every other block of the column either holds a star or lives in a block
      // row that has already spent its empty block.
      const others = colInfo.unknowns.filter((block) => block.bRow !== candidate.bRow);
      if (colInfo.empties.length === 0 && others.length === 0) return candidate;
    }
  }

  return null;
}

/**
 * The typed reason for the forced block, or null when nothing is left to mark.
 *
 * The empty-block permutation is a catalogue rule about the block lattice, not
 * an arithmetic derivation over one unit, so the reason is `pattern`: the source
 * is the permutation instance (its block row and block column, built from the
 * same fields the deduction used) and `proved` is the block's cells.
 */
function rooksClaims(block: BlockInfo, forcedEmpty: CellId[]): CellClaim[] | null {
  if (forcedEmpty.length === 0) return null;
  const source =
    `The empty-block permutation of block column ${block.bCol + 1} and block row ${block.bRow + 1}`;
  return forcedEmpty.map((cellId) => ({
    cell: cellId,
    value: 'cross' as const,
    // `proved` is this cell: the renderer writes one sentence per claim.
    reason: { kind: 'pattern' as const, source: { kind: 'catalogue' as const, label: source }, proved: [cellId] },
  }));
}

function buildExplanation(
  block: BlockInfo,
  forcedEmpty: CellId[],
  perSide: number,
): ExplanationInstance {
  return {
    schemaId: 'G26_nRooks',
    steps: [
      {
        kind: 'blockLattice',
        entities: {
          blockRow: block.bRow,
          blockCol: block.bCol,
          block: { cells: block.cells, blockId: block.bRow * perSide + block.bCol },
          blockCells: block.cells,
          forcedEmpty,
          cells: block.cells,
        },
      },
    ],
  };
}

export const G26Schema: Schema = {
  id: 'G26_nRooks',
  kind: 'core',
  priority: 26,
  tier: 3,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state } = ctx;
    // The permutation argument needs four stars per block row over five blocks.
    if (state.size !== 10 || state.starsPerLine !== 2 || state.starsPerRegion !== 2) return [];

    const view = buildPackingView(state);
    const perSide = state.size / 2;
    const blocks = analyseBlocks(state, view);
    const rows = buildBlockRows(blocks, perSide);
    const cols = buildBlockCols(blocks, rows, perSide);

    const block = findForcedEmptyBlock(rows, cols);
    if (!block) return [];

    const forcedEmpty = block.cells.filter(
      (cellId) => state.cellStates[cellId] === CellState.Unknown,
    );
    // Nothing left to mark: the cells are crosses already.
    if (forcedEmpty.length === 0) return [];

    const deductions: SchemaDeduction[] = [
      { kind: 'block', topLeft: block.topLeft, maxStars: 0 },
      ...forcedEmpty.map((cellId): SchemaDeduction => ({ cell: cellId, type: 'forceEmpty' })),
    ];

    const claims = rooksClaims(block, forcedEmpty);
    return [
      {
        ...(claims ? { claims } : {}),
        schemaId: 'G26_nRooks',
        params: {
          blockRow: block.bRow,
          blockCol: block.bCol,
          blockCells: block.cells,
          forcedEmpty,
        },
        deductions,
        explanation: buildExplanation(block, forcedEmpty, perSide),
      },
    ];
  },
};
