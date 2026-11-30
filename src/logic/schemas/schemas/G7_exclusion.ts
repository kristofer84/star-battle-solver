/**
 * G7 – Exclusion
 *
 * A cell cannot be a star when one of the three units through it (row, column,
 * region) could not accommodate that star. Two ways a unit says no:
 *
 *   a) it is already full — `stars + 1 > quota`, so a star here would be one
 *      too many;
 *   b) it has too few cells left — after the star, `quota − stars − 1` stars
 *      would have to fit in `empties − 1` cells, and there are fewer cells than
 *      stars. Read without the hypothesis this is `quota − stars > empties`, so
 *      it can only be true of a board that is already contradictory: the unit
 *      could not reach its quota whatever happens at this cell.
 *
 * Case (b) is kept because it is what the deleted `techniques/exclusion.ts` did,
 * not because it finds anything new on a sound board; on such a board only case
 * (a) fires, and its crosses are the ones the old row-major scan returned first.
 * The scan order is kept too: cells ascending by cell id, reasons in the order
 * row, column, region.
 *
 * The deduction is a plain `cell forceEmpty`. The witness — "this unit has its
 * stars", or "this unit cannot fit its stars" — is a counting fact about a
 * unit's quota, and it is what the claim states: case (a) as a `unitQuota` claim
 * with `need: 0`, case (b) as the `wouldStarve` hypothesis. One claim per cross,
 * so the sentence names the first broken unit; `params.units` still lists every
 * unit the legacy explanation named.
 *
 * Tier 2, priority 9: the slot left free between G6 (8) and G8 (10).
 */

import type {
  Schema,
  SchemaContext,
  SchemaApplication,
  ExplanationInstance,
  SchemaDeduction,
} from '../types';
import type { BoardState, CellId } from '../model/types';
import { CellState, cellIdToCoord } from '../model/types';
import type { CellClaim, UnitRef } from '../explanation/claims';

type UnitKind = 'row' | 'column' | 'region';

/** A unit's quota counted against the board: the three numbers the rule reads. */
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
  starsPlaced: number;
  /** Unknown cells in the unit, the cell under test included. */
  emptyCells: CellId[];
}

/** Which way a hypothetical star breaks the unit. */
type BreakCase = 'full' | 'short';

interface BrokenUnit {
  unit: UnitView;
  breaks: BreakCase;
}

function unitView(
  state: BoardState,
  kind: UnitKind,
  areaId: number,
  groupId: string,
  cells: CellId[],
  starsRequired: number,
): UnitView {
  let starsPlaced = 0;
  const emptyCells: CellId[] = [];
  for (const cellId of cells) {
    const cellState = state.cellStates[cellId];
    if (cellState === CellState.Star) starsPlaced += 1;
    else if (cellState === CellState.Unknown) emptyCells.push(cellId);
  }
  return {
    kind,
    areaId,
    unit: { kind, index: areaId },
    groupId,
    cells,
    starsRequired,
    starsPlaced,
    emptyCells,
  };
}

const emptyCount = (unit: UnitView): number => unit.emptyCells.length;

function collectUnits(state: BoardState): UnitView[] {
  const units: UnitView[] = [];
  for (const row of state.rows) {
    units.push(unitView(state, 'row', row.rowIndex, `row_${row.rowIndex}`, row.cells, row.starsRequired));
  }
  for (const col of state.cols) {
    units.push(unitView(state, 'column', col.colIndex, `col_${col.colIndex}`, col.cells, col.starsRequired));
  }
  for (const region of state.regions) {
    units.push(unitView(state, 'region', region.id, `region_${region.id}`, region.cells, region.starsRequired));
  }
  return units;
}

/**
 * How a star at the cell under test breaks this unit, or null when it does not.
 * The two comparisons are the old body's `wouldBreakUnit`, in its order.
 */
function breaksWithStar(unit: UnitView): BreakCase | null {
  const remaining = unit.starsRequired - (unit.starsPlaced + 1);
  if (remaining < 0) return 'full';
  if (remaining > emptyCount(unit) - 1) return 'short';
  return null;
}

function buildExplanation(cellId: CellId, broken: BrokenUnit[]): ExplanationInstance {
  return {
    schemaId: 'G7_exclusion',
    steps: [
      {
        kind: 'exclusionStar',
        entities: {
          cell: cellId,
          units: broken.map(({ unit, breaks }) => ({
            kind: unit.kind,
            id: unit.groupId,
            areaId: unit.areaId,
            breaks,
            starsPlaced: unit.starsPlaced,
            starsRequired: unit.starsRequired,
            empties: emptyCount(unit),
          })),
        },
      },
    ],
  };
}

/**
 * The claim for one cross, in the shape of the way the witness breaks.
 *
 * - `full`: the unit already holds every star it may hold, so the claim is the
 *   quota itself - `need: 0` among the unit's remaining cells.
 * - `short`: the unit cannot reach its quota whatever happens at this cell, so
 *   the claim is the hypothesis - a star here leaves it fewer cells than stars.
 *
 * The first broken unit is the witness, the same one `params.case` names. The
 * legacy sentence listed every broken unit; a claim carries one reason.
 */
function claimFor(cellId: CellId, broken: BrokenUnit): CellClaim {
  const { unit } = broken;
  if (broken.breaks === 'full') {
    return {
      cell: cellId,
      value: 'cross',
      reason: {
        kind: 'unitQuota',
        unit: unit.unit,
        need: 0,
        cells: unit.emptyCells,
        placed: unit.starsPlaced,
      },
    };
  }
  return {
    cell: cellId,
    value: 'cross',
    reason: {
      kind: 'wouldStarve',
      cell: cellId,
      unit: unit.unit,
      needed: unit.starsRequired - unit.starsPlaced,
      viable: unit.emptyCells,
    },
  };
}

export const G7Schema: Schema = {
  id: 'G7_exclusion',
  kind: 'core',
  priority: 9,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state } = ctx;
    const { size } = state;

    const units = collectUnits(state);
    const rowOf = new Map<CellId, UnitView>();
    const colOf = new Map<CellId, UnitView>();
    const regionOf = new Map<CellId, UnitView>();
    for (const unit of units) {
      if (unit.kind === 'row') for (const cellId of unit.cells) rowOf.set(cellId, unit);
      else if (unit.kind === 'column') for (const cellId of unit.cells) colOf.set(cellId, unit);
      else for (const cellId of unit.cells) regionOf.set(cellId, unit);
    }

    const applications: SchemaApplication[] = [];

    // Row-major over cell ids, the order the old body scanned: the first cell
    // that breaks a unit is the one the runtime sees first.
    for (let cellId = 0; cellId < size * size; cellId += 1) {
      if (state.cellStates[cellId] !== CellState.Unknown) continue;

      const row = rowOf.get(cellId);
      const col = colOf.get(cellId);
      const region = regionOf.get(cellId);
      if (!row || !col || !region) continue;

      const broken: BrokenUnit[] = [];
      for (const unit of [row, col, region]) {
        const breaks = breaksWithStar(unit);
        if (breaks) broken.push({ unit, breaks });
      }
      if (broken.length === 0) continue;

      const coord = cellIdToCoord(cellId, size);
      const deductions: SchemaDeduction[] = [{ cell: cellId, type: 'forceEmpty' }];

      applications.push({
        schemaId: 'G7_exclusion',
        claims: [claimFor(cellId, broken[0])],
        params: {
          row: coord.row,
          col: coord.col,
          units: broken.map(({ unit }) => unit.kind),
          areaIds: broken.map(({ unit }) => unit.areaId),
          case: broken[0].breaks,
        },
        deductions,
        explanation: buildExplanation(cellId, broken),
      });
    }

    return applications;
  },
};
