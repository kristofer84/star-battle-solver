/**
 * G4 – Adjacent Units
 *
 * A unit that is short of stars can only pack them into its remaining empty
 * cells so tightly. Two cases of that packing, both old
 * `techniques/adjacentRowCol.ts`:
 *
 *   a) the unit needs one more star and has exactly one empty cell left → that
 *      cell is a star;
 *   b) the unit needs m stars and its empties are one contiguous run of 2m
 *      cells → whichever alternating half of the run holds the stars, every
 *      cell directly above and below the run (left and right for a column)
 *      touches one of them, so those neighbours are crosses.
 *
 * Case (b) is the run argument: a run of 2m contiguous cells has exactly two
 * ways to hold m non-touching stars, {1,3,…,2m−1} and {2,4,…,2m}, and every
 * cell of the run is a star or horizontally next to one in both of them.
 *
 * The ported half of case (a) is narrower than the old condition
 * (`empties.length === 2m − 1`, "all empty cells must be stars"). That general
 * claim is false for m ≥ 2: three contiguous empties needing two stars take
 * only the two ends, and the middle cell is a cross. The old technique never
 * emitted it either, because its `canPlaceAllStarsSimultaneously` guard rejects
 * any pair of candidates that touch, which a contiguous run always has. So the
 * old rule only ever survived as "one empty cell, one star needed", which is
 * what is ported here; the 2m−1 alternating rule is reported as not ported
 * rather than invented inside a port.
 *
 * Tier 2, priority 6: one pass over the units, no search.
 */

import type { Schema, SchemaContext, SchemaApplication, ExplanationInstance, SchemaDeduction } from '../types';
import type { BoardState, CellId } from '../model/types';
import { CellState, cellIdToCoord, coordToCellId } from '../model/types';
import { getNeighbors8 } from '../helpers/cellHelpers';

type UnitKind = 'row' | 'column';

interface UnitView {
  kind: UnitKind;
  /** Row index or column index, as the board stores it. */
  index: number;
  /** `row_3` / `col_3`, the group id shape the phrasing helpers read. */
  groupId: string;
  cells: CellId[];
  starsRequired: number;
}

function collectUnits(state: BoardState, kind: UnitKind): UnitView[] {
  if (kind === 'row') {
    return state.rows.map((row) => ({
      kind,
      index: row.rowIndex,
      groupId: `row_${row.rowIndex}`,
      cells: row.cells,
      starsRequired: row.starsRequired,
    }));
  }
  return state.cols.map((col) => ({
    kind,
    index: col.colIndex,
    groupId: `col_${col.colIndex}`,
    cells: col.cells,
    starsRequired: col.starsRequired,
  }));
}

function unknownCells(state: BoardState, cells: CellId[]): CellId[] {
  return cells.filter((cellId) => state.cellStates[cellId] === CellState.Unknown);
}

function starCount(state: BoardState, cells: CellId[]): number {
  return cells.filter((cellId) => state.cellStates[cellId] === CellState.Star).length;
}

/** True when the cells are consecutive along the unit's direction. */
function isContiguousRun(empties: CellId[], kind: UnitKind, size: number): boolean {
  if (empties.length === 0) return false;
  const positions = empties
    .map((cellId) => cellIdToCoord(cellId, size))
    .map((coord) => (kind === 'row' ? coord.col : coord.row))
    .sort((a, b) => a - b);
  for (let i = 1; i < positions.length; i += 1) {
    if (positions[i] !== positions[i - 1] + 1) return false;
  }
  return true;
}

/** The cells above and below a row run, or left and right of a column run. */
function perpendicularNeighbours(
  state: BoardState,
  empties: CellId[],
  kind: UnitKind,
): CellId[] {
  const { size } = state;
  const out: CellId[] = [];
  const seen = new Set<CellId>();

  for (const cellId of empties) {
    const { row, col } = cellIdToCoord(cellId, size);
    const neighbours = kind === 'row'
      ? [{ row: row - 1, col }, { row: row + 1, col }]
      : [{ row, col: col - 1 }, { row, col: col + 1 }];

    for (const neighbour of neighbours) {
      if (neighbour.row < 0 || neighbour.row >= size) continue;
      if (neighbour.col < 0 || neighbour.col >= size) continue;
      const neighbourId = coordToCellId(neighbour, size);
      if (seen.has(neighbourId)) continue;
      if (state.cellStates[neighbourId] !== CellState.Unknown) continue;
      seen.add(neighbourId);
      out.push(neighbourId);
    }
  }

  return out;
}

/**
 * The old technique's feasibility guard for "all empties become stars", kept for
 * the one-cell case it reaches: the cell must not touch a star and no unit it
 * belongs to may go over its quota.
 */
function canTakeAllStars(state: BoardState, cellId: CellId): boolean {
  const { size } = state;
  const { row, col } = cellIdToCoord(cellId, size);

  const touchesStar = getNeighbors8(cellId, size).some(
    (neighbor) => state.cellStates[coordToCellId(neighbor, size)] === CellState.Star,
  );
  if (touchesStar) return false;

  if (starCount(state, state.rows[row].cells) + 1 > state.starsPerLine) return false;
  if (starCount(state, state.cols[col].cells) + 1 > state.starsPerLine) return false;

  const regionId = state.regions.find((region) => region.cells.includes(cellId));
  if (!regionId) return false;
  if (starCount(state, regionId.cells) + 1 > state.starsPerRegion) return false;

  return true;
}

function buildExplanation(
  unit: UnitView,
  unitCase: 'allStars' | 'neighbourCrosses',
  remainingStars: number,
  runCells: CellId[],
  forced: CellId[],
): ExplanationInstance {
  return {
    schemaId: 'G4_adjacentUnits',
    steps: [
      {
        kind: 'runInUnit',
        entities: {
          unit: { kind: unit.kind, id: unit.groupId, areaId: unit.index },
          case: unitCase,
          remainingStars,
          runCells,
          forced,
        },
      },
    ],
  };
}

export const G4Schema: Schema = {
  id: 'G4_adjacentUnits',
  kind: 'core',
  priority: 6,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state } = ctx;
    const applications: SchemaApplication[] = [];
    const units: UnitView[] = [...collectUnits(state, 'row'), ...collectUnits(state, 'column')];

    // Case (a) over every unit first, then case (b): the old technique
    // preferred a star hint over a cross hint in the same way.
    for (const unit of units) {
      const empties = unknownCells(state, unit.cells);
      const remainingStars = unit.starsRequired - starCount(state, unit.cells);

      if (remainingStars <= 0 || empties.length === 0) continue;
      if (remainingStars !== 1 || empties.length !== 1) continue;
      if (!canTakeAllStars(state, empties[0])) continue;

      const deductions: SchemaDeduction[] = [
        { kind: 'exclusive-set', cells: empties, starsRequired: remainingStars },
        { cell: empties[0], type: 'forceStar' },
      ];

      applications.push({
        schemaId: 'G4_adjacentUnits',
        params: {
          case: 'allStars',
          unitKind: unit.kind,
          areaId: unit.index,
          remainingStars,
          runCells: empties,
          forced: empties,
        },
        deductions,
        explanation: buildExplanation(unit, 'allStars', remainingStars, empties, empties),
      });
    }

    for (const unit of units) {
      const empties = unknownCells(state, unit.cells);
      const remainingStars = unit.starsRequired - starCount(state, unit.cells);

      if (remainingStars <= 0 || empties.length === 0) continue;
      if (empties.length !== 2 * remainingStars) continue;
      if (!isContiguousRun(empties, unit.kind, state.size)) continue;

      const forced = perpendicularNeighbours(state, empties, unit.kind);
      if (forced.length === 0) continue;

      const deductions: SchemaDeduction[] = [
        { kind: 'exclusive-set', cells: empties, starsRequired: remainingStars },
        ...forced.map((cellId): SchemaDeduction => ({ cell: cellId, type: 'forceEmpty' })),
      ];

      applications.push({
        schemaId: 'G4_adjacentUnits',
        params: {
          case: 'neighbourCrosses',
          unitKind: unit.kind,
          areaId: unit.index,
          remainingStars,
          runCells: empties,
          forced,
        },
        deductions,
        explanation: buildExplanation(unit, 'neighbourCrosses', remainingStars, empties, forced),
      });
    }

    return applications;
  },
};
