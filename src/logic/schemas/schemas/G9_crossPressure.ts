/**
 * G9 – Cross Pressure
 *
 * The old `techniques/crossPressure.ts` held two rules, and both are ported
 * here. Each one reads a unit's quota against how tightly its remaining cells
 * can be packed:
 *
 *   a) two of three (star placement). A unit that still needs exactly two stars
 *      and has exactly three empty cells must put both in those cells.
 *
 *        - If the three are consecutive along the unit, only the two ends are
 *          far enough apart to hold stars, so the ends are stars.
 *        - Otherwise, if two of the three touch, at most one of that pair can be
 *          a star, so the third cell is a star.
 *
 *   b) one of two (cross placement). A unit that still needs exactly one star
 *      and has exactly two empty cells that are consecutive along it: whichever
 *      of the pair holds the star, the two cells on the far side of the pair
 *      (above and below for a row, left and right for a column) both touch one
 *      of the candidates, so they are crosses.
 *
 * The old body spelled case (a) as "7 crosses and 3 empty cells", which on a
 * ten-cell unit with two stars is the same thing: with three cells left and two
 * stars still needed no star can be placed yet, so the other seven cells are
 * crosses. Here the quota is read directly, so the rule also holds on the
 * smaller boards the tests use.
 *
 * Both cases conclude with the cells that a placed star rules out (its unknown
 * neighbours), which the old body attached to the same hint. Dead guard from the
 * old body: `findStarsInAdjacentBlock` also re-checked that the ends of a
 * consecutive run do not touch each other. Three consecutive cells are two apart
 * by construction, so that check could never fail and is not carried over.
 *
 * Tier 2, priority 11 (after G8; see that file on priority 9 / G7).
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
import { cellListLabel } from '../explanation/labels';
import { areAdjacent, getNeighbors8 } from '../helpers/cellHelpers';

type UnitKind = 'row' | 'column';

interface UnitView {
  kind: UnitKind;
  /** Row index or column index, as the board stores it. */
  index: number;
  /** The same unit as the claim model names it. */
  unit: UnitRef;
  /** `row_3` / `col_3`, the group id shape the phrasing helpers read. */
  groupId: string;
  cells: CellId[];
  starsRequired: number;
  starsPlaced: number;
  /** Unknown cells, ascending along the unit (cell id order is that order). */
  unknowns: CellId[];
}

interface TwoOfThree {
  unit: UnitView;
  case: 'ends' | 'third';
  cells: CellId[];
  forcedStars: CellId[];
  /** The touching pair, in the `third` case. */
  pair: CellId[];
  forcedEmpty: CellId[];
}

interface OneOfTwo {
  unit: UnitView;
  cells: CellId[];
  forcedEmpty: CellId[];
}

function collectUnits(state: BoardState, kind: UnitKind): UnitView[] {
  const build = (index: number, cells: CellId[], starsRequired: number): UnitView => {
    let starsPlaced = 0;
    const unknowns: CellId[] = [];
    for (const cellId of cells) {
      const cellState = state.cellStates[cellId];
      if (cellState === CellState.Star) starsPlaced += 1;
      else if (cellState === CellState.Unknown) unknowns.push(cellId);
    }
    return {
      kind,
      index,
      unit: { kind, index },
      groupId: kind === 'row' ? `row_${index}` : `col_${index}`,
      cells,
      starsRequired,
      starsPlaced,
      unknowns,
    };
  };

  if (kind === 'row') {
    return state.rows.map((row) => build(row.rowIndex, row.cells, row.starsRequired));
  }
  return state.cols.map((col) => build(col.colIndex, col.cells, col.starsRequired));
}

/** True when the cells are consecutive along the unit's direction. */
function isConsecutiveRun(unit: UnitView, cells: CellId[], size: number): boolean {
  const positions = cells
    .map((cellId) => cellIdToCoord(cellId, size))
    .map((coord) => (unit.kind === 'row' ? coord.col : coord.row))
    .sort((a, b) => a - b);
  for (let i = 1; i < positions.length; i += 1) {
    if (positions[i] !== positions[i - 1] + 1) return false;
  }
  return true;
}

/** The old body's `canPlaceStar`: the cell is open and touches no star. */
function canPlaceStar(state: BoardState, cellId: CellId): boolean {
  if (state.cellStates[cellId] !== CellState.Unknown) return false;
  for (const neighbour of getNeighbors8(cellId, state.size)) {
    if (state.cellStates[coordToCellId(neighbour, state.size)] === CellState.Star) return false;
  }
  return true;
}

/** Unknown 8-neighbours of the given cells, deduplicated, in cell id order. */
function unknownNeighbours(state: BoardState, cells: CellId[]): CellId[] {
  const seen = new Set<CellId>();
  for (const cellId of cells) {
    for (const neighbour of getNeighbors8(cellId, state.size)) {
      const neighbourId = coordToCellId(neighbour, state.size);
      if (state.cellStates[neighbourId] !== CellState.Unknown) continue;
      seen.add(neighbourId);
    }
  }
  return Array.from(seen).sort((a, b) => a - b);
}

/**
 * The cells across the run: rows above and below for a row unit, columns left
 * and right for a column unit, at the pair's own coordinates.
 */
function cellsAcrossPair(state: BoardState, unit: UnitView, pair: CellId[]): CellId[] {
  const { size } = state;
  const out: CellId[] = [];
  const seen = new Set<CellId>();

  for (const cellId of pair) {
    const { row, col } = cellIdToCoord(cellId, size);
    const across = unit.kind === 'row'
      ? [{ row: row - 1, col }, { row: row + 1, col }]
      : [{ row, col: col - 1 }, { row, col: col + 1 }];

    for (const coord of across) {
      if (coord.row < 0 || coord.row >= size) continue;
      if (coord.col < 0 || coord.col >= size) continue;
      const neighbourId = coordToCellId(coord, size);
      if (state.cellStates[neighbourId] !== CellState.Unknown) continue;
      if (seen.has(neighbourId)) continue;
      seen.add(neighbourId);
      out.push(neighbourId);
    }
  }

  return out.sort((a, b) => a - b);
}

function buildTwoOfThreeExplanation(candidate: TwoOfThree): ExplanationInstance {
  return {
    schemaId: 'G9_crossPressure',
    steps: [
      {
        kind: 'twoOfThreeInUnit',
        entities: {
          unit: { kind: candidate.unit.kind, id: candidate.unit.groupId, areaId: candidate.unit.index },
          case: candidate.case,
          unitCells: candidate.cells,
          pair: candidate.pair,
          forcedStars: candidate.forcedStars,
          forcedEmpty: candidate.forcedEmpty,
          neededStars: 2,
        },
      },
    ],
  };
}

function buildOneOfTwoExplanation(candidate: OneOfTwo): ExplanationInstance {
  return {
    schemaId: 'G9_crossPressure',
    steps: [
      {
        kind: 'oneOfTwoInUnit',
        entities: {
          unit: { kind: candidate.unit.kind, id: candidate.unit.groupId, areaId: candidate.unit.index },
          unitCells: candidate.cells,
          forcedEmpty: candidate.forcedEmpty,
          neededStars: 1,
        },
      },
    ],
  };
}

/**
 * The words a cross claim uses: the stars the same application places, which is
 * where those crosses come from. `pattern` names its source, so the source is a
 * singular subject that reads on into "rules out".
 */
function starsSource(forcedStars: CellId[], size: number): string {
  const cells = cellListLabel(forcedStars, size);
  if (forcedStars.length === 1) return `The star at ${cells}`;
  return `The pair of stars at ${cells}`;
}

/** One claim per mark, in the shape the case argues in. */
function starClaims(candidate: TwoOfThree): CellClaim[] {
  // The unit's quota is what allows the star: `need` stars among the unit's
  // empty cells, which is the count the rule read off the unit.
  return candidate.forcedStars.map((cellId) => ({
    cell: cellId,
    value: 'star',
    reason: {
      kind: 'unitQuota',
      unit: candidate.unit.unit,
      need: candidate.unit.starsRequired - candidate.unit.starsPlaced,
      cells: candidate.unit.unknowns,
      placed: candidate.unit.starsPlaced,
    },
  }));
}

function crossClaims(
  cells: CellId[],
  source: string,
): CellClaim[] {
  return cells.map((cellId) => ({
    cell: cellId,
    value: 'cross',
    reason: { kind: 'pattern' as const, source: { kind: 'catalogue' as const, label: source }, proved: cells },
  }));
}

export const G9Schema: Schema = {
  id: 'G9_crossPressure',
  kind: 'core',
  priority: 11,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state } = ctx;
    const { size } = state;
    const applications: SchemaApplication[] = [];

    const rows = collectUnits(state, 'row');
    const cols = collectUnits(state, 'column');

    // Case (a) first, rows then columns: the old body looked for star hints
    // before cross hints.
    for (const unit of [...rows, ...cols]) {
      if (unit.unknowns.length !== 3) continue;
      if (unit.starsRequired - unit.starsPlaced !== 2) continue;

      const cells = unit.unknowns;
      let candidate: TwoOfThree | null = null;

      if (isConsecutiveRun(unit, cells, size)) {
        const first = cells[0];
        const last = cells[cells.length - 1];
        if (canPlaceStar(state, first) && canPlaceStar(state, last)) {
          candidate = {
            unit,
            case: 'ends',
            cells,
            forcedStars: [first, last],
            pair: [],
            forcedEmpty: unknownNeighbours(state, [first, last]),
          };
        }
      } else {
        // At most one of a touching pair can be a star, so a third cell exists
        // only when one pair touches. The old body scanned pairs in order.
        for (let i = 0; i < cells.length && !candidate; i += 1) {
          for (let j = i + 1; j < cells.length && !candidate; j += 1) {
            if (!areAdjacent(cells[i], cells[j], size)) continue;
            const third = cells.find((cellId) => cellId !== cells[i] && cellId !== cells[j]);
            if (third === undefined) continue;
            if (!canPlaceStar(state, third)) continue;
            candidate = {
              unit,
              case: 'third',
              cells,
              forcedStars: [third],
              pair: [cells[i], cells[j]],
              forcedEmpty: unknownNeighbours(state, [third]),
            };
          }
        }
      }

      if (!candidate) continue;
      const forced: TwoOfThree = candidate;

      const deductions: SchemaDeduction[] = [
        { kind: 'exclusive-set', cells, starsRequired: 2 },
        ...forced.forcedStars.map((cellId): SchemaDeduction => ({ cell: cellId, type: 'forceStar' })),
        ...forced.forcedEmpty.map((cellId): SchemaDeduction => ({ cell: cellId, type: 'forceEmpty' })),
      ];

      applications.push({
        schemaId: 'G9_crossPressure',
        claims: [
          ...starClaims(forced),
          ...crossClaims(
            forced.forcedEmpty,
            starsSource(forced.forcedStars, size),
          ),
        ],
        params: {
          case: forced.case,
          unitKind: unit.kind,
          areaId: unit.index,
          unitCells: cells,
          forcedStars: forced.forcedStars,
          forcedEmpty: forced.forcedEmpty,
        },
        deductions,
        explanation: buildTwoOfThreeExplanation(forced),
      });
    }

    // Case (b): rows then columns, as the old body's second pass did.
    for (const unit of [...rows, ...cols]) {
      if (unit.unknowns.length !== 2) continue;
      if (unit.starsRequired - unit.starsPlaced !== 1) continue;

      const cells = unit.unknowns;
      if (!isConsecutiveRun(unit, cells, size)) continue;

      const forcedEmpty = cellsAcrossPair(state, unit, cells);
      if (forcedEmpty.length === 0) continue;

      const candidate: OneOfTwo = { unit, cells, forcedEmpty };

      const deductions: SchemaDeduction[] = [
        { kind: 'exclusive-set', cells, starsRequired: 1 },
        ...forcedEmpty.map((cellId): SchemaDeduction => ({ cell: cellId, type: 'forceEmpty' })),
      ];

      applications.push({
        schemaId: 'G9_crossPressure',
        claims: crossClaims(
          forcedEmpty,
          `The pair ${cellListLabel(cells, size)}, one of which must hold a star,`,
        ),
        params: {
          case: 'pairNeighbours',
          unitKind: unit.kind,
          areaId: unit.index,
          unitCells: cells,
          forcedEmpty,
        },
        deductions,
        explanation: buildOneOfTwoExplanation(candidate),
      });
    }

    return applications;
  },
};
