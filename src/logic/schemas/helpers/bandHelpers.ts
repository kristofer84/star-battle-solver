/**
 * Band (row/column band) helper functions
 */

import { activeSolveSignal } from '../../solverContext';
import type { BoardState, RowBand, ColumnBand, Region, CellId } from '../model/types';
import { CellState, coordToCellId } from '../model/types';
import { regionFullyInsideRows, regionFullyInsideCols } from './groupHelpers';
import { createPlacementValidator, buildPlacementContext } from './placementHelpers';
import { countStarsInUnit, emptyCellsInUnit, remainingStarsInUnit } from './units';

const rowBandsCache = new WeakMap<BoardState, RowBand[]>();
const colBandsCache = new WeakMap<BoardState, ColumnBand[]>();
const allBandsCache = new WeakMap<BoardState, Array<RowBand | ColumnBand>>();
const regionBandQuotaCache = new WeakMap<BoardState, Map<string, number>>();

// Re-export for convenience
export { regionFullyInsideRows, regionFullyInsideCols };

/**
 * Maximum number of stars that can be placed in `cells`, respecting adjacency,
 * row/column and region quotas for the marks already on the board.
 *
 * Synchronous on purpose. It used to be an `async function backtrack` that
 * awaited itself twice per node and awaited a double-frame yield every 1000
 * nodes; measured on the example board, that shape spent most of its time in
 * timers rather than in the search (each `yieldToBrowser()` is two
 * `requestAnimationFrame` turns, i.e. two macrotasks, and a macrotask costs
 * milliseconds when a test run has one fork per CPU). The search order, the
 * node cap and every value it returns are unchanged: only the yield points and
 * the promise machinery are gone. Cancellation is still honoured, through the
 * solve signal, which is read synchronously from the active solver context
 * (`findNextHint` scopes it for the whole attempt, review P1-14).
 */
function computeMaxStarsInCells(cells: CellId[], state: BoardState, limit?: number): number {
  const signal = activeSolveSignal();

  const MAX_NODES = 200_000;
  let nodes = 0;

  if (cells.length === 0) {
    return 0;
  }

  const validator = createPlacementValidator(state);
  const candidates = cells.filter(cellId => state.cellStates[cellId] === CellState.Unknown);
  let best = 0;

  function backtrack(index: number, placed: number): void {
    nodes++;
    if (nodes > MAX_NODES || signal?.aborted) return;

    if (limit !== undefined && best >= limit) {
      return;
    }

    const remaining = candidates.length - index;
    if (placed + remaining <= best) {
      return;
    }

    if (index >= candidates.length) {
      best = Math.max(best, placed);
      return;
    }

    backtrack(index + 1, placed);
    if (signal?.aborted || (limit !== undefined && best >= limit)) return;

    const cellId = candidates[index];
    if (validator.canPlace(cellId)) {
      validator.place(cellId);
      backtrack(index + 1, placed + 1);
      validator.remove(cellId);
    }
  }

  backtrack(0, 0);
  return best;
}

function upperBoundMaxStarsInCells(cells: CellId[], state: BoardState, limit?: number): number {
  const cap = limit ?? Number.POSITIVE_INFINITY;
  if (cap <= 0 || cells.length === 0) return 0;

  const placement = buildPlacementContext(state);
  const { size, starsPerLine, starsPerRegion } = state;

  // Count unknown candidates in the set by row/col/region.
  let unknownTotal = 0;
  const rowUnknown = new Array(size).fill(0);
  const colUnknown = new Array(size).fill(0);
  const regionUnknown = new Map<number, number>();

  for (const cellId of cells) {
    if (state.cellStates[cellId] !== CellState.Unknown) continue;
    unknownTotal += 1;

    const row = Math.floor(cellId / size);
    const col = cellId % size;
    const regionId = placement.regionByCell[cellId];

    rowUnknown[row] += 1;
    colUnknown[col] += 1;
    regionUnknown.set(regionId, (regionUnknown.get(regionId) || 0) + 1);
  }

  if (unknownTotal === 0) return 0;

  // Basic cap: cannot place more than unknowns, nor more than `limit`.
  let ub = Math.min(cap, unknownTotal);

  // Tighten by row capacity.
  let ubRows = 0;
  for (let r = 0; r < size; r += 1) {
    const remaining = Math.max(0, starsPerLine - placement.rowCounts[r]);
    ubRows += Math.min(remaining, rowUnknown[r]);
    if (ubRows >= ub) break;
  }
  ub = Math.min(ub, ubRows);

  // Tighten by column capacity.
  let ubCols = 0;
  for (let c = 0; c < size; c += 1) {
    const remaining = Math.max(0, starsPerLine - placement.colCounts[c]);
    ubCols += Math.min(remaining, colUnknown[c]);
    if (ubCols >= ub) break;
  }
  ub = Math.min(ub, ubCols);

  // Tighten by region capacity.
  let ubRegions = 0;
  for (const [regionId, count] of regionUnknown.entries()) {
    const current = placement.regionCounts.get(regionId) || 0;
    const remaining = Math.max(0, starsPerRegion - current);
    ubRegions += Math.min(remaining, count);
    if (ubRegions >= ub) break;
  }
  ub = Math.min(ub, ubRegions);

  return ub;
}

/**
 * Enumerate all row bands (contiguous subsets of rows)
 */
export function enumerateRowBands(state: BoardState): RowBand[] {
  const cached = rowBandsCache.get(state);
  if (cached) {
    return cached;
  }

  const bands: RowBand[] = [];
  const size = state.size;

  for (let start = 0; start < size; start++) {
    for (let end = start; end < size; end++) {
      const rows: number[] = [];
      const cells: CellId[] = [];

      for (let r = start; r <= end; r++) {
        rows.push(r);
        for (let c = 0; c < size; c++) {
          cells.push(coordToCellId({ row: r, col: c }, size));
        }
      }

      bands.push({
        type: 'rowBand',
        rows,
        cells,
      });
    }
  }

  rowBandsCache.set(state, bands);
  return bands;
}

/**
 * Enumerate all column bands (contiguous subsets of columns)
 */
export function enumerateColumnBands(state: BoardState): ColumnBand[] {
  const cached = colBandsCache.get(state);
  if (cached) {
    return cached;
  }

  const bands: ColumnBand[] = [];
  const size = state.size;

  for (let start = 0; start < size; start++) {
    for (let end = start; end < size; end++) {
      const cols: number[] = [];
      const cells: CellId[] = [];

      for (let c = start; c <= end; c++) {
        cols.push(c);
        for (let r = 0; r < size; r++) {
          cells.push(coordToCellId({ row: r, col: c }, size));
        }
      }

      bands.push({
        type: 'colBand',
        cols,
        cells,
      });
    }
  }

  colBandsCache.set(state, bands);
  return bands;
}

/**
 * Enumerate all bands (row and column bands)
 */
export function enumerateBands(state: BoardState): (RowBand | ColumnBand)[] {
  const cached = allBandsCache.get(state);
  if (cached) {
    return cached;
  }

  const bands = [...enumerateRowBands(state), ...enumerateColumnBands(state)];
  allBandsCache.set(state, bands);
  return bands;
}

/**
 * Get regions that intersect with a set of rows
 */
export function getRegionsIntersectingRows(state: BoardState, rows: number[]): Region[] {
  const rowSet = new Set(rows);
  const size = state.size;

  return state.regions.filter(region => {
    for (const cellId of region.cells) {
      const row = Math.floor(cellId / size);
      if (rowSet.has(row)) {
        return true;
      }
    }
    return false;
  });
}

/**
 * Get regions that intersect with a set of columns
 */
export function getRegionsIntersectingCols(state: BoardState, cols: number[]): Region[] {
  const colSet = new Set(cols);
  const size = state.size;

  return state.regions.filter(region => {
    for (const cellId of region.cells) {
      const col = cellId % size;
      if (colSet.has(col)) {
        return true;
      }
    }
    return false;
  });
}

/**
 * Get regions that intersect with a band
 */
export function getRegionsIntersectingBand(
  state: BoardState,
  band: RowBand | ColumnBand
): Region[] {
  if (band.type === 'rowBand') {
    return getRegionsIntersectingRows(state, band.rows);
  }
  return getRegionsIntersectingCols(state, band.cols);
}

/**
 * Compute remaining stars needed in a band
 */
export function computeRemainingStarsInBand(
  band: RowBand | ColumnBand,
  state: BoardState
): number {
  const totalCapacity = band.type === 'rowBand'
    ? band.rows.length * state.starsPerLine
    : band.cols.length * state.starsPerLine;
  const currentStars = (band.cells ?? []).filter(
    cellId => state.cellStates[cellId] === CellState.Star
  ).length;
  return Math.max(0, totalCapacity - currentStars);
}

/**
 * Get candidate cells in a region that are also in specified rows
 * Candidates are only unknown cells (not already stars or crosses)
 */
export function getCandidatesInRegionAndRows(
  region: Region,
  rows: number[],
  state: BoardState
): CellId[] {
  const rowSet = new Set(rows);
  const size = state.size;

  return region.cells.filter(cellId => {
    const row = Math.floor(cellId / size);
    return rowSet.has(row) && state.cellStates[cellId] === CellState.Unknown;
  });
}

/**
 * Get candidate cells in a region that are also in specified columns
 * Candidates are only unknown cells (not already stars or crosses)
 */
export function getCandidatesInRegionAndCols(
  region: Region,
  cols: number[],
  state: BoardState
): CellId[] {
  const colSet = new Set(cols);
  const size = state.size;

  return region.cells.filter(cellId => {
    const col = cellId % size;
    return colSet.has(col) && state.cellStates[cellId] === CellState.Unknown;
  });
}

/**
 * Get ALL cells of a region that are in a band (including stars and crosses)
 */
export function getAllCellsOfRegionInBand(
  region: Region,
  band: RowBand | ColumnBand,
  state: BoardState
): CellId[] {
  const size = state.size;
  if (band.type === 'rowBand') {
    const rowSet = new Set(band.rows);
    return region.cells.filter(cellId => {
      const row = Math.floor(cellId / size);
      return rowSet.has(row);
    });
  }
  const colSet = new Set(band.cols);
  return region.cells.filter(cellId => {
    const col = cellId % size;
    return colSet.has(col);
  });
}

/**
 * Get cells of a region that are in a band (candidates only - unknown cells)
 */
export function getCellsOfRegionInBand(
  region: Region,
  band: RowBand | ColumnBand,
  state: BoardState
): CellId[] {
  if (band.type === 'rowBand') {
    return getCandidatesInRegionAndRows(region, band.rows, state);
  }
  return getCandidatesInRegionAndCols(region, band.cols, state);
}

/**
 * How many stars this region must place inside this band, given the marks on
 * the board.
 *
 * `async` only for its callers: the computation is synchronous (both searches
 * are plain backtracking), and the `recursionDepth` argument is part of the
 * cache key, not a real recursion.
 */
export async function getRegionBandQuota(
  region: Region,
  band: RowBand | ColumnBand,
  state: BoardState,
  recursionDepth: number = 0
): Promise<number> {
  // ---- cache (per BoardState object) ----
  let cache = regionBandQuotaCache.get(state);
  if (!cache) {
    cache = new Map<string, number>();
    regionBandQuotaCache.set(state, cache);
  }

  const bandKey =
    band.type === 'rowBand'
      ? `r:${band.rows[0]}-${band.rows[band.rows.length - 1]}`
      : `c:${band.cols[0]}-${band.cols[band.cols.length - 1]}`;

  const regionKey = (region as any).id ?? state.regions.indexOf(region);
  const key = `${regionKey}|${bandKey}|d:${recursionDepth}`;

  const cached = cache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  // --------------------------------------

  const allCellsInBand = getAllCellsOfRegionInBand(region, band, state);
  const starsInBand = allCellsInBand.filter(
    cellId => state.cellStates[cellId] === CellState.Star
  ).length;

  if (recursionDepth > 1) {
    cache.set(key, starsInBand);
    return starsInBand;
  }

  const candidatesInBand = getCellsOfRegionInBand(region, band, state);
  if (candidatesInBand.length === 0) {
    cache.set(key, starsInBand);
    return starsInBand;
  }

  const remainingInRegion = remainingStarsInUnit(state, region);
  if (remainingInRegion <= 0) {
    cache.set(key, starsInBand);
    return starsInBand;
  }

  const regionCellSet = new Set(region.cells);
  const remainingInBand = computeRemainingStarsInBand(band, state);
  const otherCellsInBand = band.cells?.filter(cellId => !regionCellSet.has(cellId)) ?? [];

  // The use of maxWithoutRegion here ensures potentially exponential backtracking
  // is avoided for large sets of unknowns (when otherUnknown > 20), while still computing an exact value for smaller instances.
  // This makes the quota calculation efficient and precise where feasible, while preventing solver blow-ups on large boards.
  const otherUnknown = otherCellsInBand.filter(c => state.cellStates[c] === CellState.Unknown).length;

  const maxWithoutRegion =
    otherUnknown <= 20
      ? computeMaxStarsInCells(otherCellsInBand, state, remainingInBand)
      : upperBoundMaxStarsInCells(otherCellsInBand, state, remainingInBand);


  const bandNeedFromRegion = Math.max(0, remainingInBand - maxWithoutRegion);

  const bandCellSet = new Set(allCellsInBand);
  const candidatesOutside = region.cells.filter(
    cellId => !bandCellSet.has(cellId) && state.cellStates[cellId] === CellState.Unknown
  );
  const allCandidates = [...candidatesOutside, ...candidatesInBand];
  const validator = createPlacementValidator(state);

  // Caps to prevent exponential blow-ups
  const MAX_CANDIDATES_FOR_QUOTA = 16;
  if (allCandidates.length > MAX_CANDIDATES_FOR_QUOTA) {
    cache.set(key, starsInBand);
    return starsInBand;
  }

  const MAX_BACKTRACK_NODES = 200_000;
  let nodes = 0;
  let aborted = false;

  let minBand = Number.POSITIVE_INFINITY;
  let maxBand = -1;

  function backtrack(index: number, placed: number, bandPlaced: number): void {
    if (aborted) return;

    nodes++;
    if (nodes > MAX_BACKTRACK_NODES) {
      aborted = true;
      return;
    }

    if (placed > remainingInRegion) return;

    const remainingNeeded = remainingInRegion - placed;
    const remainingAvailable = allCandidates.length - index;
    if (remainingNeeded > remainingAvailable) return;

    if (placed === remainingInRegion) {
      minBand = Math.min(minBand, bandPlaced);
      maxBand = Math.max(maxBand, bandPlaced);
      return;
    }

    if (index >= allCandidates.length) return;

    // Skip current candidate
    backtrack(index + 1, placed, bandPlaced);
    if (aborted) return;

    // Place star if valid
    const cellId = allCandidates[index];
    if (!validator.canPlace(cellId)) return;

    validator.place(cellId);
    backtrack(
      index + 1,
      placed + 1,
      bandPlaced + (bandCellSet.has(cellId) ? 1 : 0)
    );
    validator.remove(cellId);
  }

  backtrack(0, 0, 0);

  if (aborted || minBand === Number.POSITIVE_INFINITY) {
    cache.set(key, starsInBand);
    return starsInBand;
  }

  const lowerBound = Math.max(minBand, Math.min(remainingInRegion, bandNeedFromRegion));
  const result = starsInBand + lowerBound;

  cache.set(key, result);
  return result;
}

/**
 * The stars a region must place in the band, when that number follows from
 * counting alone.
 *
 * `getRegionBandQuota` answers with a *lower bound* from a placement search.
 * Subtracting a lower bound from an exact band total leaves an upper bound, so a
 * schema that then says "the target places exactly N" over-claims: a reader can
 * legitimately ask "what if that region placed one more?". This helper only
 * returns a number that is exact by counting, and `null` when the argument would
 * need the search, so callers can refuse instead of explaining an inequality.
 */
export function exactRegionBandQuota(
  state: BoardState,
  region: Region,
  band: RowBand | ColumnBand
): { quota: number; reason: 'satisfied' | 'confined' | 'allCandidatesForced' } | null {
  const cellsInBand = getAllCellsOfRegionInBand(region, band, state);
  const starsInBand = countStarsInUnit(state, cellsInBand);
  const candidatesInBand = getCellsOfRegionInBand(region, band, state).length;
  const allCandidates = emptyCellsInUnit(state, region.cells).length;
  const remaining = remainingStarsInUnit(state, region);
  const candidatesOutside = allCandidates - candidatesInBand;

  if (remaining === 0) {
    return { quota: starsInBand, reason: 'satisfied' };
  }
  if (candidatesOutside === 0) {
    return { quota: starsInBand + remaining, reason: 'confined' };
  }
  if (remaining === allCandidates) {
    return { quota: starsInBand + candidatesInBand, reason: 'allCandidatesForced' };
  }
  return null;
}

/**
 * Check if all partial regions have known band quotas
 */
export async function allHaveKnownBandQuota(
  regions: Region[],
  band: RowBand | ColumnBand,
  state: BoardState
): Promise<boolean> {
  const size = state.size;

  for (const region of regions) {
    const quota = await getRegionBandQuota(region, band, state);
    const cellsInBand = getAllCellsOfRegionInBand(region, band, state);
    const starsInBand = countStarsInUnit(state, cellsInBand);
    const candidatesInBand = getCellsOfRegionInBand(region, band, state);
    const remainingStars = remainingStarsInUnit(state, region);
    const allCandidates = emptyCellsInUnit(state, region.cells);

    const isFullyInside = band.type === 'rowBand'
      ? regionFullyInsideRows(region, band.rows, size)
      : regionFullyInsideCols(region, band.cols, size);

    const isKnown =
      remainingStars === 0 ||
      candidatesInBand.length === 0 ||
      candidatesInBand.length === allCandidates.length ||
      quota > starsInBand ||
      isFullyInside;

    if (!isKnown) {
      return false;
    }
  }

  return true;
}
