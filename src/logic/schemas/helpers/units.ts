/**
 * Unit-level cell helpers for the CellId board model.
 *
 * A "unit" here is any `cells: CellId[]` list: a `Region`, `RowGroup`,
 * `ColumnGroup`, a `Group`, a row/column band, or an ad-hoc candidate set.
 *
 * These four functions replace the private copies that had grown in
 * `cellHelpers` (`getStarCountInCells`), `groupHelpers` (`getStarCountInGroup`),
 * `blockHelpers` (`getStarCountInGroup`, `getStarCountInRegion`),
 * `bandHelpers` (`getStarCountInRegion`) and the same filter inlined in G3 and
 * G4. Every one of them was the identical `cellStates[cellId] === CellState.X`
 * scan under a different name.
 */

import type { BoardState, CellId } from '../model/types';
import { CellState } from '../model/types';

/**
 * Stars already placed in these cells.
 *
 * Takes a cell list rather than the whole unit so callers can pass a band
 * intersection or a 2x2 block without wrapping it in a `Group`.
 */
export function countStarsInUnit(state: BoardState, cells: CellId[]): number {
  let stars = 0;
  for (const cellId of cells) {
    if (state.cellStates[cellId] === CellState.Star) stars += 1;
  }
  return stars;
}

/**
 * Cells a star can still go in (undecided), i.e. the `Coords`-model notion of
 * an empty cell.
 *
 * Note the model difference: in this board model `CellState.Empty` means a
 * *forced cross*, not "undecided". So this filters `Unknown`, and anything that
 * truly wants the crosses must compare against `CellState.Empty` explicitly.
 */
export function emptyCellsInUnit(state: BoardState, cells: CellId[]): CellId[] {
  return cells.filter((cellId) => state.cellStates[cellId] === CellState.Unknown);
}

/** Stars a unit still needs: `starsRequired` minus the stars already in it. */
export function remainingStarsInUnit(
  state: BoardState,
  unit: { cells: CellId[]; starsRequired?: number },
): number {
  const quota = unit.starsRequired ?? 0;
  return quota - countStarsInUnit(state, unit.cells);
}
