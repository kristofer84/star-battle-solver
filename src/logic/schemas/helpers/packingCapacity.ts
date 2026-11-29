/**
 * Packing capacity: how many stars a set of candidate cells can hold at once.
 *
 * A placement is legal under the same three constraints the rest of the engine
 * uses: at most `starsPerLine` stars per row and column, at most
 * `starsPerRegion` per region, and no two stars in the same 3×3 neighbourhood
 * (a star blocks all eight neighbours).
 *
 * The counting schemas G5 and G6 need an *upper bound* on how many stars a set
 * can still hold: a quota minus that bound is what turns "the row must spend its
 * stars here" into a forced placement. The bound therefore only has to be sound
 * in one direction. Over-estimating what fits outside an intersection makes the
 * forced count inside smaller, which costs a deduction; under-estimating would
 * invent one. That is why `maxPackableStars` returns `limit` unchanged for sets
 * larger than eight cells instead of enumerating them: the loop over every
 * k-subset is exact only for the small sets the rules actually reason about.
 *
 * This is combinatorics over one state, not a search for solutions: it never
 * looks past the current board, so it is allowed inside a schema. Whether a
 * deduced cell is really forced is the verifier's question, and only it may
 * call `countSolutions`.
 */

import type { BoardState, CellId } from '../model/types';
import { CellState, cellIdToCoord } from '../model/types';

/** Everything the capacity tests read, computed once per schema application. */
export interface PackingView {
  size: number;
  starsPerLine: number;
  starsPerRegion: number;
  rowStars: number[];
  colStars: number[];
  regionStars: Map<number, number>;
  /** Region id per cell, -1 for a cell no region claims. */
  regionByCell: number[];
}

export function buildPackingView(state: BoardState): PackingView {
  const { size } = state;
  const rowStars = new Array<number>(size).fill(0);
  const colStars = new Array<number>(size).fill(0);
  const regionStars = new Map<number, number>();
  const regionByCell = new Array<number>(size * size).fill(-1);

  for (const region of state.regions) {
    for (const cellId of region.cells) regionByCell[cellId] = region.id;
  }

  for (let cellId = 0; cellId < size * size; cellId += 1) {
    if (state.cellStates[cellId] !== CellState.Star) continue;
    const { row, col } = cellIdToCoord(cellId, size);
    rowStars[row] += 1;
    colStars[col] += 1;
    const regionId = regionByCell[cellId];
    regionStars.set(regionId, (regionStars.get(regionId) ?? 0) + 1);
  }

  return {
    size,
    starsPerLine: state.starsPerLine,
    starsPerRegion: state.starsPerRegion,
    rowStars,
    colStars,
    regionStars,
    regionByCell,
  };
}

/** Stars already placed in a row, column or region of the view. */
export function starCountInLine(view: PackingView, kind: 'row' | 'column', index: number): number {
  return kind === 'row' ? view.rowStars[index] : view.colStars[index];
}

export function starCountInRegion(view: PackingView, regionId: number): number {
  return view.regionStars.get(regionId) ?? 0;
}

/**
 * An unknown cell that could still take a star: its row, column and region are
 * all short of quota and no placed star touches it.
 */
export function isViableStarCandidate(
  state: BoardState,
  view: PackingView,
  cellId: CellId,
): boolean {
  if (state.cellStates[cellId] !== CellState.Unknown) return false;

  const { size, starsPerLine, starsPerRegion } = view;
  const { row, col } = cellIdToCoord(cellId, size);
  if (view.rowStars[row] >= starsPerLine) return false;
  if (view.colStars[col] >= starsPerLine) return false;
  const regionId = view.regionByCell[cellId];
  if ((view.regionStars.get(regionId) ?? 0) >= starsPerRegion) return false;

  for (let dr = -1; dr <= 1; dr += 1) {
    for (let dc = -1; dc <= 1; dc += 1) {
      if (dr === 0 && dc === 0) continue;
      const r = row + dr;
      const c = col + dc;
      if (r < 0 || r >= size || c < 0 || c >= size) continue;
      if (state.cellStates[r * size + c] === CellState.Star) return false;
    }
  }

  return true;
}

/**
 * Per-cell viability, plus the two readings the set-logic schemas ask for over
 * and over: how many of these cells could still take a star, and which they are.
 *
 * `isViableStarCandidate` is a scan of the 8-neighbourhood plus three quota
 * lookups, and G10/G11 ask the same question once per unit/region pair, so the
 * answer is cached per cell for one schema application. Neither the answer nor
 * the arithmetic around it changes; only the number of times it is computed.
 */
export interface ViabilityIndex {
  /** One byte per cell: 1 when the cell could still take a star. */
  viable: Uint8Array;
  /** How many cells of `cells` could still take a star. */
  count(cells: CellId[]): number;
  /** Those cells, in the order `cells` lists them. */
  only(cells: CellId[]): CellId[];
}

export function buildViabilityIndex(state: BoardState, view: PackingView): ViabilityIndex {
  const viable = new Uint8Array(view.size * view.size);
  for (let cellId = 0; cellId < viable.length; cellId += 1) {
    viable[cellId] = isViableStarCandidate(state, view, cellId) ? 1 : 0;
  }
  return {
    viable,
    count(cells: CellId[]): number {
      let total = 0;
      for (const cellId of cells) total += viable[cellId];
      return total;
    },
    only(cells: CellId[]): CellId[] {
      return cells.filter((cellId) => viable[cellId] === 1);
    },
  };
}

/** True when every cell in `cells` can be a star at the same time. */
export function canPackTogether(view: PackingView, cells: CellId[]): boolean {
  const { size, starsPerLine, starsPerRegion } = view;

  for (let i = 0; i < cells.length; i += 1) {
    const row = Math.floor(cells[i] / size);
    const col = cells[i] % size;
    const regionId = view.regionByCell[cells[i]];
    let rowUsed = 0;
    let colUsed = 0;
    let regionUsed = 0;

    for (let j = 0; j < i; j += 1) {
      const otherRow = Math.floor(cells[j] / size);
      const otherCol = cells[j] % size;
      if (Math.abs(otherRow - row) <= 1 && Math.abs(otherCol - col) <= 1) return false;
      if (otherRow === row) rowUsed += 1;
      if (otherCol === col) colUsed += 1;
      if (view.regionByCell[cells[j]] === regionId) regionUsed += 1;
    }

    if (view.rowStars[row] + rowUsed + 1 > starsPerLine) return false;
    if (view.colStars[col] + colUsed + 1 > starsPerLine) return false;
    if ((view.regionStars.get(regionId) ?? 0) + regionUsed + 1 > starsPerRegion) {
      return false;
    }
  }

  return true;
}

/**
 * True when `k` of `cells` can hold stars at the same time: mutually
 * non-adjacent and inside every quota.
 *
 * This is the feasibility half of {@link maxPackableStars}, and it exists
 * separately because the rules that ask it ask about cell sets far larger than
 * eight (a whole region minus a cell's neighbourhood), where the fixed-size loop
 * of `maxPackableStars` gives up and returns its limit. A depth-first search
 * that stops at the first `k`-packing is cheap for the `k` these rules use: with
 * two stars per unit it visits at most one pair per candidate pair.
 *
 * Like `maxPackableStars` it is combinatorics over the current board, not a
 * search for solutions: it never looks past the state it is given.
 */
export function packsAtLeast(view: PackingView, cells: CellId[], k: number): boolean {
  if (k <= 0) return true;
  if (cells.length < k) return false;

  const chosen: CellId[] = [];

  function visit(start: number): boolean {
    if (chosen.length >= k) return true;
    if (chosen.length + (cells.length - start) < k) return false;
    for (let index = start; index < cells.length; index += 1) {
      chosen.push(cells[index]);
      const fits = canPackTogether(view, chosen);
      const found = fits && visit(index + 1);
      chosen.pop();
      if (found) return true;
    }
    return false;
  }

  return visit(0);
}

function combinations<T>(items: T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (k > items.length) return [];
  const [first, ...rest] = items;
  const withFirst = combinations(rest, k - 1).map((combo) => [first, ...combo]);
  const withoutFirst = combinations(rest, k);
  return [...withFirst, ...withoutFirst];
}

/**
 * Largest number of cells of `cells` that can hold stars simultaneously, capped
 * at `limit`. `cells` are expected to be viable candidates already.
 *
 * Depth-first over "take / skip", pruning as soon as the current pick is not
 * packable (the three constraints are monotone: a superset of an un-packable
 * set is un-packable), so it visits the same feasible sets the old
 * "all k-subsets, k descending" enumeration did and returns the same largest
 * k. Measured on the example board: G15's 770 bands went from 85-180 ms to
 * 15-25 ms, with the same applications.
 */
export function maxPackableStars(view: PackingView, cells: CellId[], limit: number): number {
  const maxK = Math.min(limit, cells.length);
  if (maxK <= 0) return 0;
  // Conservative fallback: claiming the whole quota keeps the caller's forced
  // count at zero rather than over-claiming a star, at the cost of a deduction.
  if (cells.length > 8) return limit;

  let best = 0;
  const chosen: CellId[] = [];

  function visit(index: number): void {
    if (best >= maxK) return;
    if (chosen.length + (cells.length - index) <= best) return;
    if (index >= cells.length) {
      if (chosen.length > best) best = chosen.length;
      return;
    }

    chosen.push(cells[index]);
    if (canPackTogether(view, chosen)) visit(index + 1);
    chosen.pop();

    visit(index + 1);
  }

  visit(0);
  return best;
}
