/**
 * Board state construction and conversion
 */

import type { PuzzleDef, PuzzleState } from '../../../types/puzzle';
import type { BoardState, Region, RowGroup, ColumnGroup, Block2x2, CellId } from './types';
import { CellState, toSchemaCellState, coordToCellId } from './types';

/**
 * Positions whose BoardState is kept alive, newest last. A hint attempt asks
 * for the same position two or three times (best application, narrative,
 * collection pass), and every BoardState-derived cache in `helpers/`
 * (`rowBandsCache`, `colBandsCache`, `allBandsCache`, `regionBandQuotaCache`,
 * `regionByCellCache`, ...) is a `WeakMap` keyed on the BoardState object. A
 * fresh object per call meant those caches were rebuilt per call: the band
 * lists (200 bands with their cell arrays) and, worse, the region x band quota
 * results (a backtracking search each, 200 of them on a 10x10).
 *
 * Keyed by `PuzzleDef` identity first, then by the cell signature, so a moved
 * hint or a different puzzle can never read another board's entry. Nothing
 * mutates a BoardState (schemas read `ctx.state`), which is what makes sharing
 * one safe.
 */
const boardStateCache = new WeakMap<PuzzleDef, Map<string, BoardState>>();
const MAX_CACHED_POSITIONS = 8;

function cellSignature(cells: PuzzleState['cells']): string {
  let out = '';
  for (const row of cells) {
    for (const cell of row) out += cell === 'star' ? 'S' : cell === 'cross' ? 'X' : '.';
  }
  return out;
}

/**
 * Convert from PuzzleState to BoardState.
 *
 * Returns the cached BoardState for this position when there is one; see
 * {@link boardStateCache} for why. The same object must therefore be treated as
 * read-only by every caller.
 */
export function puzzleStateToBoardState(state: PuzzleState): BoardState {
  const { def, cells } = state;
  const signature = cellSignature(cells);

  let perPuzzle = boardStateCache.get(def);
  if (!perPuzzle) {
    perPuzzle = new Map<string, BoardState>();
    boardStateCache.set(def, perPuzzle);
  }
  const cached = perPuzzle.get(signature);
  if (cached) return cached;

  const board = buildBoardState(state);
  perPuzzle.set(signature, board);
  if (perPuzzle.size > MAX_CACHED_POSITIONS) {
    const oldest = perPuzzle.keys().next().value;
    if (oldest !== undefined) perPuzzle.delete(oldest);
  }
  return board;
}

function buildBoardState(state: PuzzleState): BoardState {
  const { def, cells } = state;
  const size = def.size;
  const starsPerLine = def.starsPerUnit;
  const starsPerRegion = def.starsPerUnit;

  // Convert cell states
  const cellStates: CellState[] = new Array(size * size);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const cellId = coordToCellId({ row: r, col: c }, size);
      cellStates[cellId] = toSchemaCellState(cells[r][c]);
    }
  }

  // Build regions
  const regionMap = new Map<number, CellId[]>();
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const regionId = def.regions[r][c];
      const cellId = coordToCellId({ row: r, col: c }, size);
      if (!regionMap.has(regionId)) {
        regionMap.set(regionId, []);
      }
      regionMap.get(regionId)!.push(cellId);
    }
  }

  const regions: Region[] = Array.from(regionMap.entries()).map(([id, cells]) => ({
    id,
    cells,
    starsRequired: starsPerRegion,
  }));

  // Build rows
  const rows: RowGroup[] = [];
  for (let r = 0; r < size; r++) {
    const rowCells: CellId[] = [];
    for (let c = 0; c < size; c++) {
      rowCells.push(coordToCellId({ row: r, col: c }, size));
    }
    rows.push({
      type: 'row',
      rowIndex: r,
      cells: rowCells,
      starsRequired: starsPerLine,
    });
  }

  // Build columns
  const cols: ColumnGroup[] = [];
  for (let c = 0; c < size; c++) {
    const colCells: CellId[] = [];
    for (let r = 0; r < size; r++) {
      colCells.push(coordToCellId({ row: r, col: c }, size));
    }
    cols.push({
      type: 'column',
      colIndex: c,
      cells: colCells,
      starsRequired: starsPerLine,
    });
  }

  // Build 2×2 blocks
  const blocks2x2: Block2x2[] = [];
  let blockId = 0;
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const blockCells: CellId[] = [
        coordToCellId({ row: r, col: c }, size),
        coordToCellId({ row: r, col: c + 1 }, size),
        coordToCellId({ row: r + 1, col: c }, size),
        coordToCellId({ row: r + 1, col: c + 1 }, size),
      ];
      blocks2x2.push({
        id: blockId++,
        cells: blockCells,
      });
    }
  }

  return {
    size,
    starsPerLine,
    starsPerRegion,
    cellStates,
    regions,
    rows,
    cols,
    blocks2x2,
  };
}

/**
 * Clone board state (for immutability)
 */
export function cloneBoardState(state: BoardState): BoardState {
  return {
    ...state,
    cellStates: [...state.cellStates],
    regions: state.regions.map(r => ({ ...r, cells: [...r.cells] })),
    rows: state.rows.map(r => ({ ...r, cells: [...r.cells] })),
    cols: state.cols.map(c => ({ ...c, cells: [...c.cells] })),
    blocks2x2: state.blocks2x2.map(b => ({ ...b, cells: [...b.cells] })),
  };
}

