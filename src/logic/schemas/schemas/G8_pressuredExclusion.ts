/**
 * G8 – Pressured Exclusion
 *
 * A cell is a cross when a star there would immediately rule out so many cells
 * that some unit can no longer reach its quota.
 *
 * The cells a hypothetical star at X rules out are exactly the unknown cells of
 * its 8-neighbourhood. Every 2×2 window that contains X has its other three
 * cells inside that neighbourhood, so the old body's separate 2×2 pass added
 * nothing to its adjacency pass (both wrote into one `Set`); here the fact is
 * stated once. For a unit U:
 *
 *   remainingStars(U)   = quota − stars placed − (1 when X ∈ U)
 *   remainingEmpties(U) = unknown cells − (1 when X ∈ U) − |blocked ∩ U|
 *
 * and `remainingStars > remainingEmpties` means the hypothesis "X is a star" is
 * impossible, so X is a cross.
 *
 * The witness unit is written out as an `area` deduction: under the hypothesis,
 * U still needs `neededStars` stars and only `candidates` cells can hold them,
 * and there are fewer cells than stars. That is the same fact the deleted
 * `techniques/pressuredExclusion.ts` carried as an `affectedUnit` string, in the
 * shape `specs/schema-engine.md` §2.1 defines.
 *
 * What is not ported: the countSolutions call. It ran a backtracking search
 * after the arithmetic had already proved the contradiction, so it only asked
 * the same question twice; the blocked set is forced by X being a star and is
 * never estimated, so the rule above is sound without it. Every schema hint
 * still passes `verifyAndBuildSchemaHint`, which runs exactly that search (with
 * a per-check timeout) before the hint is shown. The old body also stayed quiet
 * whenever the search timed out; the arithmetic has no timeout to lose.
 *
 * What is kept, because it is what the technique did: the "do not exhaust the
 * last candidates" guard. When crossing X would leave a unit with no more cells
 * than stars still needed, the board is at exact-fill and E1/G2 own that answer,
 * so this schema declines instead of taking the hint from them.
 *
 * Tier 2, priority 10. Priority 9 is left for G7_exclusion, which is not ported
 * yet (see the migration report); the gap keeps this row's place in the order.
 */

import type {
  Schema,
  SchemaContext,
  SchemaApplication,
  ExplanationInstance,
  SchemaDeduction,
} from '../types';
import type { BoardState, CellId } from '../model/types';
import { CellState, cellIdToCoord, coordToCellId } from '../model/types';
import type { CellClaim, UnitRef } from '../explanation/claims';
import { getNeighbors8 } from '../helpers/cellHelpers';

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
  starsPlaced: number;
  unknownCount: number;
}

interface Witness {
  unit: UnitView;
  /** Stars the unit still needs once X is assumed to be a star. */
  neededStars: number;
  /** Cells of the unit that can still hold those stars under the hypothesis. */
  candidates: CellId[];
}

interface Candidate {
  cell: CellId;
  blocked: CellId[];
  witness: Witness;
}

function summarise(state: BoardState, cells: CellId[]): { starsPlaced: number; unknownCount: number } {
  let starsPlaced = 0;
  let unknownCount = 0;
  for (const cellId of cells) {
    const cellState = state.cellStates[cellId];
    if (cellState === CellState.Star) starsPlaced += 1;
    else if (cellState === CellState.Unknown) unknownCount += 1;
  }
  return { starsPlaced, unknownCount };
}

function unitView(
  state: BoardState,
  kind: UnitKind,
  areaId: number,
  groupId: string,
  cells: CellId[],
  starsRequired: number,
): UnitView {
  const { starsPlaced, unknownCount } = summarise(state, cells);
  return {
    kind,
    areaId,
    unit: { kind, index: areaId },
    groupId,
    cells,
    starsRequired,
    starsPlaced,
    unknownCount,
  };
}

/** Rows first, then columns, then regions: the order the old body checked. */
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
 * The cells a star at `cellId` would rule out: its unknown 8-neighbours. A star
 * is never next to another star, and every 2×2 window holding the cell has its
 * other three cells inside that same neighbourhood.
 */
function blockedByStar(state: BoardState, cellId: CellId): CellId[] {
  const blocked: CellId[] = [];
  for (const neighbour of getNeighbors8(cellId, state.size)) {
    const neighbourId = coordToCellId(neighbour, state.size);
    if (state.cellStates[neighbourId] === CellState.Unknown) blocked.push(neighbourId);
  }
  return blocked;
}

/**
 * The old body's guard: it refused to be the rule that leaves a unit with no
 * slack, comparing stars still needed against cells left after the cross.
 */
function leavesUnitWithoutSlack(unit: UnitView, cellInUnit: boolean): boolean {
  const starsNeeded = unit.starsRequired - unit.starsPlaced;
  const emptiesAfter = unit.unknownCount - (cellInUnit ? 1 : 0);
  return starsNeeded >= emptiesAfter;
}

function buildExplanation(candidate: Candidate): ExplanationInstance {
  const { witness } = candidate;
  return {
    schemaId: 'G8_pressuredExclusion',
    steps: [
      {
        kind: 'pressuredStar',
        entities: {
          cell: candidate.cell,
          blockedCells: candidate.blocked,
          unit: { kind: witness.unit.kind, id: witness.unit.groupId, areaId: witness.unit.areaId },
          unitStars: witness.unit.starsPlaced,
          neededStars: witness.neededStars,
          candidateCells: witness.candidates,
        },
      },
    ],
  };
}

export const G8Schema: Schema = {
  id: 'G8_pressuredExclusion',
  kind: 'core',
  priority: 10,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state } = ctx;
    const size = state.size;

    // "Too speculative on an empty board" was the old body's first line of
    // defence; nothing is under pressure before a mark exists.
    let marks = 0;
    for (let cellId = 0; cellId < state.cellStates.length; cellId += 1) {
      if (state.cellStates[cellId] !== CellState.Unknown) marks += 1;
    }
    if (marks === 0) return [];

    const units = collectUnits(state);
    const rowOf = new Map<CellId, UnitView>();
    const colOf = new Map<CellId, UnitView>();
    const regionOf = new Map<CellId, UnitView>();
    for (const unit of units) {
      if (unit.kind === 'row') for (const cellId of unit.cells) rowOf.set(cellId, unit);
      else if (unit.kind === 'column') for (const cellId of unit.cells) colOf.set(cellId, unit);
      else for (const cellId of unit.cells) regionOf.set(cellId, unit);
    }

    const candidates: Candidate[] = [];

    // Row-major scan, as the old body walked the board: the first cell that
    // survives the guards is the one the runtime sees first.
    for (let cellId = 0; cellId < size * size; cellId += 1) {
      if (state.cellStates[cellId] !== CellState.Unknown) continue;

      const blocked = blockedByStar(state, cellId);
      const blockedSet = new Set(blocked);

      let witness: Witness | null = null;
      for (const unit of units) {
        const inUnit =
          unit.kind === 'row'
            ? rowOf.get(cellId) === unit
            : unit.kind === 'column'
              ? colOf.get(cellId) === unit
              : regionOf.get(cellId) === unit;

        let remainingEmpties = unit.unknownCount - (inUnit ? 1 : 0);
        for (const unitCell of unit.cells) {
          if (blockedSet.has(unitCell)) remainingEmpties -= 1;
        }
        const remainingStars = unit.starsRequired - unit.starsPlaced - (inUnit ? 1 : 0);
        if (remainingStars <= remainingEmpties) continue;

        // `neededStars` counts X as available when X is in the unit, so the
        // contradiction is "more stars than cells" either way: the two counts
        // above differ by the same one when X is in the unit, so
        // remainingStars > remainingEmpties always reads as
        // neededStars > viable.length.
        const neededStars = unit.starsRequired - unit.starsPlaced;
        const viable = unit.cells.filter(
          (unitCell) => state.cellStates[unitCell] === CellState.Unknown && !blockedSet.has(unitCell),
        );

        witness = { unit, neededStars, candidates: viable };
        break;
      }
      if (!witness) continue;

      const row = rowOf.get(cellId);
      const col = colOf.get(cellId);
      const region = regionOf.get(cellId);
      if (!row || !col || !region) continue;
      if (
        leavesUnitWithoutSlack(row, true) ||
        leavesUnitWithoutSlack(col, true) ||
        leavesUnitWithoutSlack(region, true)
      ) {
        continue;
      }

      candidates.push({ cell: cellId, blocked, witness });
    }

    return candidates.map((candidate): SchemaApplication => {
      const deductions: SchemaDeduction[] = [
        { cell: candidate.cell, type: 'forceEmpty' },
        {
          kind: 'area',
          areaType: candidate.witness.unit.kind,
          areaId: candidate.witness.unit.areaId,
          candidates: candidate.witness.candidates,
          starsRequired: candidate.witness.neededStars,
        },
      ];

      // The hypothesis claim: a star here leaves the witness unit more stars to
      // place than cells to place them in. `neededStars` counts the cell itself
      // as one of the unit's stars when it lies in the unit, which is why the
      // candidate list is compared against it as it stands.
      const claims: CellClaim[] = [
        {
          cell: candidate.cell,
          value: 'cross',
          reason: {
            kind: 'wouldStarve',
            cell: candidate.cell,
            unit: candidate.witness.unit.unit,
            needed: candidate.witness.neededStars,
            viable: candidate.witness.candidates,
          },
        },
      ];

      return {
        schemaId: 'G8_pressuredExclusion',
        claims,
        params: {
          cell: candidate.cell,
          row: cellIdToCoord(candidate.cell, size).row,
          col: cellIdToCoord(candidate.cell, size).col,
          unitKind: candidate.witness.unit.kind,
          areaId: candidate.witness.unit.areaId,
          blockedCells: candidate.blocked.length,
          neededStars: candidate.witness.neededStars,
          candidateCount: candidate.witness.candidates.length,
        },
        deductions,
        explanation: buildExplanation(candidate),
      };
    });
  },
};
