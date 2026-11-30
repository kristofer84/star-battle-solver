/**
 * Group-level helper functions
 */

import type { BoardState, Group, CellId } from '../model/types';
import { emptyCellsInUnit, remainingStarsInUnit } from './units';

/**
 * Get number of stars remaining in a group
 */
export function getStarsRemainingInGroup(group: Group, state: BoardState): number {
  if (group.starsRequired === undefined) return 0;
  return Math.max(0, remainingStarsInUnit(state, { cells: group.cells, starsRequired: group.starsRequired }));
}

/**
 * Get candidate cells in a group (undecided cells only)
 */
export function getCandidatesInGroup(group: Group, state: BoardState): CellId[] {
  return emptyCellsInUnit(state, group.cells);
}

/**
 * Check if a region is fully inside a set of rows
 */
export function regionFullyInsideRows(region: { cells: CellId[] }, rows: number[], size: number): boolean {
  const rowSet = new Set(rows);
  for (const cellId of region.cells) {
    const row = Math.floor(cellId / size);
    if (!rowSet.has(row)) {
      return false;
    }
  }
  return true;
}

/**
 * Check if a region is fully inside a set of columns
 */
export function regionFullyInsideCols(region: { cells: CellId[] }, cols: number[], size: number): boolean {
  const colSet = new Set(cols);
  for (const cellId of region.cells) {
    const col = cellId % size;
    if (!colSet.has(col)) {
      return false;
    }
  }
  return true;
}

