/**
 * G2 – Unit Exact Fill
 *
 * A unit (row, column or region) that still needs k stars and has exactly k
 * empty cells left must put a star in every one of them. The complement, a unit
 * that already holds its full quota, must turn its remaining empty cells into
 * crosses.
 *
 * Both cases are cell deductions read straight off the quota. The counting is
 * the same arithmetic E1_candidateDeficit does (E1 runs at priority 1 and
 * therefore answers first whenever the board is consistent); G2 keeps the
 * guarantees the old `techniques/exactFill.ts` added before it spoke, so the
 * technique's hint set survives verbatim:
 *
 *   - the empties to be filled are never adjacent to each other,
 *   - none of them touches an existing star,
 *   - filling them never pushes another unit past its quota (a row/column fill
 *     is checked against the regions it lands in, a region fill against the rows
 *     and columns it lands in).
 *
 * A board that fails one of those is already contradictory, so declining is the
 * same answer the technique gave. Merging E1 into G2 is a later step, not this
 * port.
 *
 * Tier 1, priority 4: a counting rule with no search.
 */

import type { Schema, SchemaContext, SchemaApplication, ExplanationInstance } from '../types';
import type { BoardState, CellId } from '../model/types';
import { CellState, cellIdToCoord, coordToCellId } from '../model/types';
import type { CellClaim, UnitRef } from '../explanation/claims';
import { areAdjacent, getNeighbors8 } from '../helpers/cellHelpers';

type UnitKind = 'row' | 'column' | 'region';

interface UnitView {
  kind: UnitKind;
  /** Row index, column index or region id, as the board stores it. */
  areaId: number;
  /** The same unit as the claim model names it. */
  unit: UnitRef;
  /** `row_3` / `col_3` / `region_3`, the group id shape the phrasing helpers read. */
  groupId: string;
  cells: CellId[];
  starsRequired: number;
}

function collectUnits(state: BoardState): UnitView[] {
  const units: UnitView[] = [];
  for (const row of state.rows) {
    units.push({
      kind: 'row',
      areaId: row.rowIndex,
      unit: { kind: 'row', index: row.rowIndex },
      groupId: `row_${row.rowIndex}`,
      cells: row.cells,
      starsRequired: row.starsRequired,
    });
  }
  for (const col of state.cols) {
    units.push({
      kind: 'column',
      areaId: col.colIndex,
      unit: { kind: 'column', index: col.colIndex },
      groupId: `col_${col.colIndex}`,
      cells: col.cells,
      starsRequired: col.starsRequired,
    });
  }
  for (const region of state.regions) {
    units.push({
      kind: 'region',
      areaId: region.id,
      unit: { kind: 'region', index: region.id },
      groupId: `region_${region.id}`,
      cells: region.cells,
      starsRequired: region.starsRequired,
    });
  }
  return units;
}

/** Two cells of the same fill are adjacent, so both cannot be stars. */
function emptiesAreMutuallyAdjacent(empties: CellId[], size: number): boolean {
  for (let i = 0; i < empties.length; i += 1) {
    for (let j = i + 1; j < empties.length; j += 1) {
      if (areAdjacent(empties[i], empties[j], size)) return true;
    }
  }
  return false;
}

/** An empty cell sitting next to an existing star cannot become a star. */
function emptiesTouchExistingStar(state: BoardState, empties: CellId[]): boolean {
  for (const cellId of empties) {
    for (const neighbor of getNeighbors8(cellId, state.size)) {
      const neighborId = coordToCellId(neighbor, state.size);
      if (state.cellStates[neighborId] === CellState.Star) return true;
    }
  }
  return false;
}

/** False when `added` stars would not exceed `starsRequired` inside `cells`. */
function fitsQuota(state: BoardState, cells: CellId[], added: number, starsRequired: number): boolean {
  let placed = 0;
  for (const cellId of cells) {
    if (state.cellStates[cellId] === CellState.Star) placed += 1;
  }
  return placed + added <= starsRequired;
}

/**
 * The technique's third guard: filling a row or column is checked against the
 * regions it lands in, filling a region against the rows and columns it lands in.
 */
function fillWouldOverflowQuota(state: BoardState, unit: UnitView, empties: CellId[]): boolean {
  const { size } = state;

  if (unit.kind === 'region') {
    for (const row of state.rows) {
      const added = empties.filter((cellId) => cellIdToCoord(cellId, size).row === row.rowIndex);
      if (added.length > 0 && !fitsQuota(state, row.cells, added.length, row.starsRequired)) return true;
    }
    for (const col of state.cols) {
      const added = empties.filter((cellId) => cellIdToCoord(cellId, size).col === col.colIndex);
      if (added.length > 0 && !fitsQuota(state, col.cells, added.length, col.starsRequired)) return true;
    }
    return false;
  }

  for (const region of state.regions) {
    const regionCells = new Set(region.cells);
    const added = empties.filter((cellId) => regionCells.has(cellId));
    if (added.length > 0 && !fitsQuota(state, region.cells, added.length, region.starsRequired)) return true;
  }
  return false;
}

function buildExplanation(unit: UnitView, remaining: number, empties: CellId[]): ExplanationInstance {
  return {
    schemaId: 'G2_unitExactFill',
    steps: [
      {
        kind: 'countStarsInBand',
        entities: {
          unit: { kind: unit.kind, id: unit.groupId, areaId: unit.areaId },
          remainingStars: remaining,
          emptyCells: empties,
        },
      },
    ],
  };
}

export const G2Schema: Schema = {
  id: 'G2_unitExactFill',
  kind: 'core',
  priority: 4,
  tier: 1,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state } = ctx;
    const applications: SchemaApplication[] = [];

    for (const unit of collectUnits(state)) {
      const empties: CellId[] = [];
      let starsPlaced = 0;
      for (const cellId of unit.cells) {
        const cellState = state.cellStates[cellId];
        if (cellState === CellState.Star) starsPlaced += 1;
        else if (cellState === CellState.Unknown) empties.push(cellId);
      }

      if (empties.length === 0) continue;

      const remaining = unit.starsRequired - starsPlaced;

      // Complement: the unit already holds every star it is allowed, so nothing
      // else in it can be a star. An over-full unit is contradictory; it says
      // nothing about its empties, and the old technique stayed silent there.
      if (remaining === 0) {
        // The quota claim: nothing left to place, so every remaining cell in the
        // unit is a cross. `need: 0` and the unit's empty cells are the numbers
        // the rule read.
        const claims: CellClaim[] = empties.map((cellId) => ({
          cell: cellId,
          value: 'cross',
          reason: { kind: 'unitQuota', unit: unit.unit, need: 0, cells: empties, placed: starsPlaced },
        }));
        applications.push({
          schemaId: 'G2_unitExactFill',
          claims,
          params: {
            case: 'forcedEmpty',
            unitKind: unit.kind,
            areaId: unit.areaId,
            starsRequired: unit.starsRequired,
            starsPlaced,
            remainingStars: 0,
            emptyCells: empties,
          },
          deductions: empties.map((cellId) => ({ cell: cellId, type: 'forceEmpty' as const })),
          explanation: buildExplanation(unit, 0, empties),
        });
        continue;
      }

      if (remaining < 0) continue;
      if (remaining !== empties.length) continue;

      // Every empty cell becomes a star, so the fill has to be legal as a set.
      if (emptiesAreMutuallyAdjacent(empties, state.size)) continue;
      if (emptiesTouchExistingStar(state, empties)) continue;
      if (fillWouldOverflowQuota(state, unit, empties)) continue;

      applications.push({
        schemaId: 'G2_unitExactFill',
        // Exact fill: the unit still needs `remaining` stars and has exactly
        // that many empty cells, which is how the legacy sentence put it too.
        claims: empties.map((cellId): CellClaim => ({
          cell: cellId,
          value: 'star',
          reason: {
            kind: 'unitQuota',
            unit: unit.unit,
            need: remaining,
            cells: empties,
            placed: starsPlaced,
          },
        })),
        params: {
          case: 'forcedStar',
          unitKind: unit.kind,
          areaId: unit.areaId,
          starsRequired: unit.starsRequired,
          starsPlaced,
          remainingStars: remaining,
          emptyCells: empties,
        },
        deductions: empties.map((cellId) => ({ cell: cellId, type: 'forceStar' as const })),
        explanation: buildExplanation(unit, remaining, empties),
      });
    }

    return applications;
  },
};
