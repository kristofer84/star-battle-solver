/**
 * G30 – Entanglement
 *
 * Port of the deleted `techniques/entanglement.ts`. The rule is analytic rather
 * than mined: a unit (row, column or region) is *constrained* when the stars it
 * still needs fit in at most four still-viable cells. When two or three
 * constrained units share candidate cells, those units entangle. For each cell
 * of their union the schema assumes the opposite value and asks whether any of
 * the entangled units is then left with fewer cells than stars to place: if one
 * is, the assumed value is impossible and the cell is forced.
 *
 * Why it fits `apply()` without a budget of its own: the enumeration is over
 * constrained units, of which a 10×10 board has at most 30, so pairs are at most
 * 435 and triplets at most 4060; a set is only analysed when its units actually
 * share a cell. One analysis tests at most eight cells, each against at most
 * three units, so the whole rule is a bounded local check and not a search over
 * solutions. The first entangled set that yields a forced mark ends the
 * enumeration, exactly as the technique returned on its first hit, so the cost
 * of a call is the cost of reaching the first hit. `MAX_POSSIBLE_CELLS` below is
 * not a budget: it is the definition of "constrained", carried from the
 * technique, where the same bound decided which units were entangled.
 *
 * Two deviations from the deleted body, both recorded here:
 *
 *   - The region pass enumerates the regions the puzzle actually has (read from
 *     `def.regions`) instead of the hardcoded ids 0–9. On a 10×10 board that is
 *     the same list in the same order.
 *   - The cross pass no longer counts the assumed star among the cells that unit
 *     can still use. The deleted body counted it for rows and columns (a
 *     `cellInUnit` stub returned `true` there) and not for regions (`false`), so
 *     for rows and columns it asked whether `n + 1` cells could hold `n` stars.
 *     Dropping the assumed cell is the sound direction; it can add a deduction
 *     the technique missed, never remove one it made.
 *
 * Soundness: every mark still goes through the runtime verifier
 * (`verification/schemaHintVerifier.ts`), which proves it by counting solutions
 * under the opposite assumption. This schema does not count anything itself; the
 * deleted technique did not either, which is why its hints were the only ones in
 * the ladder no verifier ever saw.
 *
 * Tier 3, priority 30: the last plain rule, after the mined patterns of G29.
 */

import type { Coords, PuzzleState } from '../../../types/puzzle';
import type {
  ExplanationInstance,
  Schema,
  SchemaApplication,
  SchemaContext,
  SchemaDeduction,
} from '../types';
import {
  cloneState,
  colCells,
  countStars,
  emptyCells,
  getCell,
  isAdjacent,
  neighbors8,
  regionCells,
  rowCells,
} from '../../helpers';
import { coordsToCellId } from '../deductionBridge';
import type { CellClaim } from '../explanation/claims';

/**
 * A unit is constrained when its remaining stars fit in at most this many
 * still-viable cells. Carried from the deleted technique, where the same bound
 * decided which units took part in an entanglement.
 */
const MAX_POSSIBLE_CELLS = 4;

type UnitKind = 'row' | 'column' | 'region';

interface ConstrainedUnit {
  kind: UnitKind;
  id: number;
  /** Stars this unit still has to place. */
  starsNeeded: number;
  /** Cells of the unit that can still hold a star. */
  possibleCells: Coords[];
}

/** Why a cell cannot hold the opposite value: a unit runs out of cells. */
interface ForcedCell {
  cell: Coords;
  type: 'star' | 'cross';
  /** The unit that would be left short. */
  unit: ConstrainedUnit;
  /** Cells it would still have. */
  viable: number;
  /** Those cells, when the argument was a survivor count (the cross pass). */
  survivors?: Coords[];
  /** Stars it would still need. */
  needed: number;
}

function sameCell(a: Coords, b: Coords): boolean {
  return a.row === b.row && a.col === b.col;
}

/**
 * A cell can still hold a star when it is not next to a star and shares no
 * 2×2 block with one. Both are real constraints on every solution, so a cell
 * failing either is out of the running for its unit.
 */
function isViableForStar(state: PuzzleState, cell: Coords): boolean {
  const { size } = state.def;

  for (const neighbor of neighbors8(cell, size)) {
    if (getCell(state, neighbor) === 'star') return false;
  }

  for (let dr = -1; dr <= 0; dr += 1) {
    for (let dc = -1; dc <= 0; dc += 1) {
      const topLeft = { row: cell.row + dr, col: cell.col + dc };
      if (topLeft.row < 0 || topLeft.col < 0) continue;
      if (topLeft.row >= size - 1 || topLeft.col >= size - 1) continue;
      const block: Coords[] = [
        topLeft,
        { row: topLeft.row, col: topLeft.col + 1 },
        { row: topLeft.row + 1, col: topLeft.col },
        { row: topLeft.row + 1, col: topLeft.col + 1 },
      ];
      if (block.some((c) => getCell(state, c) === 'star')) return false;
    }
  }

  return true;
}

/** The region ids this puzzle uses, in ascending order. */
function regionIds(state: PuzzleState): number[] {
  const ids = new Set<number>();
  for (const row of state.def.regions) {
    for (const id of row) ids.add(id);
  }
  return [...ids].sort((a, b) => a - b);
}

/**
 * Every unit whose remaining stars fit in at most `MAX_POSSIBLE_CELLS` viable
 * cells, rows first, then columns, then regions, which is the order the deleted
 * technique enumerated them in (and so the order the pairs are tried in).
 */
function findConstrainedUnits(state: PuzzleState): ConstrainedUnit[] {
  const { size, starsPerUnit } = state.def;
  const units: ConstrainedUnit[] = [];

  const consider = (kind: UnitKind, id: number, cells: Coords[]): void => {
    const stars = countStars(state, cells);
    const empties = emptyCells(state, cells);
    const starsNeeded = starsPerUnit - stars;
    if (starsNeeded <= 0) return;
    // A unit with fewer empty cells than stars needed is already inconsistent;
    // it has nothing to contribute to an entanglement.
    if (empties.length < starsNeeded) return;
    // The deleted technique bounded the empty cells first and the viable ones
    // second; both bounds are kept so the same units are entangled.
    if (empties.length > MAX_POSSIBLE_CELLS) return;
    const possibleCells = empties.filter((cell) => isViableForStar(state, cell));
    if (possibleCells.length < starsNeeded || possibleCells.length > MAX_POSSIBLE_CELLS) return;
    units.push({ kind, id, starsNeeded, possibleCells });
  };

  for (let row = 0; row < size; row += 1) consider('row', row, rowCells(state, row));
  for (let col = 0; col < size; col += 1) consider('column', col, colCells(state, col));
  for (const id of regionIds(state)) consider('region', id, regionCells(state, id));

  return units;
}

/** Cells that appear in both lists, first list's order. */
function findSharedCells(a: Coords[], b: Coords[]): Coords[] {
  return a.filter((cell) => b.some((other) => sameCell(cell, other)));
}

function hasSharedCells(units: ConstrainedUnit[]): boolean {
  for (let i = 0; i < units.length; i += 1) {
    for (let j = i + 1; j < units.length; j += 1) {
      if (findSharedCells(units[i].possibleCells, units[j].possibleCells).length > 0) return true;
    }
  }
  return false;
}

/** The board with one cell marked, for a local counterfactual. */
function withMark(state: PuzzleState, cell: Coords, value: 'star' | 'cross'): PuzzleState {
  const next = cloneState(state);
  next.cells[cell.row][cell.col] = value;
  return next;
}

/** The cells of the entangled units, once each, in unit order. */
function entangledCells(units: ConstrainedUnit[]): Coords[] {
  const cells: Coords[] = [];
  for (const unit of units) {
    for (const cell of unit.possibleCells) {
      if (!cells.some((seen) => sameCell(seen, cell))) cells.push(cell);
    }
  }
  return cells;
}

/**
 * Stars forced by the set: if a cell were a cross, one of the units would be
 * left with fewer cells than stars.
 */
function forcedStars(state: PuzzleState, units: ConstrainedUnit[]): ForcedCell[] {
  const forced: ForcedCell[] = [];

  for (const cell of entangledCells(units)) {
    if (getCell(state, cell) !== 'empty') continue;
    const testState = withMark(state, cell, 'cross');

    for (const unit of units) {
      const viable = unit.possibleCells.filter(
        (candidate) => !sameCell(candidate, cell) && isViableForStar(testState, candidate),
      );
      if (viable.length < unit.starsNeeded) {
        forced.push({ cell, type: 'star', unit, viable: viable.length, needed: unit.starsNeeded });
        break;
      }
    }
  }

  return forced;
}

/**
 * Crosses forced by the set: if a cell were a star, one of the units would be
 * left with fewer cells than stars (the star itself already counts as placed).
 */
function forcedCrosses(
  state: PuzzleState,
  units: ConstrainedUnit[],
  starCells: Coords[],
): ForcedCell[] {
  const forced: ForcedCell[] = [];
  const { starsPerUnit } = state.def;

  for (const cell of entangledCells(units)) {
    if (getCell(state, cell) !== 'empty') continue;
    // A cell the star pass already forced is not a cross candidate.
    if (starCells.some((star) => sameCell(star, cell))) continue;

    const testState = withMark(state, cell, 'star');

    for (const unit of units) {
      const viable = unit.possibleCells.filter(
        (candidate) => !sameCell(candidate, cell) && isViableForStar(testState, candidate),
      );
      const starsInUnit = countStars(testState, unitCells(state, unit));
      if (starsInUnit > starsPerUnit) {
        forced.push({
          cell,
          type: 'cross',
          unit,
          viable: viable.length,
          needed: 0,
        });
        break;
      }
      const needed = starsPerUnit - starsInUnit;
      if (viable.length < needed) {
        forced.push({ cell, type: 'cross', unit, viable: viable.length, survivors: viable, needed });
        break;
      }
    }
  }

  return forced;
}

function unitCells(state: PuzzleState, unit: ConstrainedUnit): Coords[] {
  if (unit.kind === 'row') return rowCells(state, unit.id);
  if (unit.kind === 'column') return colCells(state, unit.id);
  return regionCells(state, unit.id);
}

/**
 * Drop marks that cannot be shown: a cross on a star, a star on a marked cell,
 * or a star next to a star (an existing one or another forced one). A hint may
 * only place stars that can stand together.
 */
function filterValidForcedCells(state: PuzzleState, forced: ForcedCell[]): ForcedCell[] {
  const valid: ForcedCell[] = [];
  const starCandidates = forced.filter((entry) => entry.type === 'star');

  for (const cross of forced.filter((entry) => entry.type === 'cross')) {
    if (getCell(state, cross.cell) === 'star') continue;
    valid.push(cross);
  }

  for (const star of starCandidates) {
    if (getCell(state, star.cell) !== 'empty') continue;

    const touchesExisting = neighbors8(star.cell, state.def.size).some(
      (neighbor) => getCell(state, neighbor) === 'star',
    );
    if (touchesExisting) continue;

    const touchesForced = starCandidates.some(
      (other) => !sameCell(other.cell, star.cell) && isAdjacent(other.cell, star.cell),
    );
    if (touchesForced) continue;

    valid.push(star);
  }

  return valid;
}

/** Analysis of one entangled set: the marks it forces, and why. */
function analyseEntanglement(state: PuzzleState, units: ConstrainedUnit[]): ForcedCell[] {
  const stars = forcedStars(state, units);
  const crosses = forcedCrosses(state, units, stars.map((entry) => entry.cell));
  return filterValidForcedCells(state, [...stars, ...crosses]);
}

interface EntangledSet {
  units: ConstrainedUnit[];
  forced: ForcedCell[];
  /** Whether the set is a pair or a triplet. */
  case: 'pair' | 'triplet';
}

/**
 * The first entangled set that forces a mark: pairs first, then triplets, in
 * unit order. That is the technique's own order and its own early return;
 * `apply()` reports one set per call.
 */
function firstEntangledSet(units: ConstrainedUnit[], state: PuzzleState): EntangledSet | null {
  for (let i = 0; i < units.length; i += 1) {
    for (let j = i + 1; j < units.length; j += 1) {
      const pair = [units[i], units[j]];
      if (findSharedCells(units[i].possibleCells, units[j].possibleCells).length === 0) continue;
      const forced = analyseEntanglement(state, pair);
      if (forced.length > 0) return { units: pair, forced, case: 'pair' };
    }
  }

  for (let i = 0; i < units.length; i += 1) {
    for (let j = i + 1; j < units.length; j += 1) {
      for (let k = j + 1; k < units.length; k += 1) {
        const triplet = [units[i], units[j], units[k]];
        if (!hasSharedCells(triplet)) continue;
        const forced = analyseEntanglement(state, triplet);
        if (forced.length > 0) return { units: triplet, forced, case: 'triplet' };
      }
    }
  }

  return null;
}

function unitEntity(unit: ConstrainedUnit): { kind: UnitKind; areaId: number; id: string } {
  const prefix = unit.kind === 'row' ? 'row' : unit.kind === 'column' ? 'col' : 'region';
  return { kind: unit.kind, areaId: unit.id, id: `${prefix}_${unit.id}` };
}

/**
 * Stars win over crosses when a set forces both: a star narrows the board more
 * than a cross, and a hint may only carry one kind. That is the technique's
 * choice, kept here.
 */
function buildExplanation(set: EntangledSet, state: PuzzleState): ExplanationInstance {
  const stars = set.forced.filter((entry) => entry.type === 'star');
  const reported = stars.length > 0 ? stars : set.forced;
  const type = reported[0].type;

  return {
    schemaId: 'G30_entanglement',
    steps: [
      {
        kind: 'entanglement',
        entities: {
          case: set.case,
          units: set.units.map(unitEntity),
          // Runtime highlight builder: the cells the units share.
          cells: entangledCells(set.units).map((cell) =>
            coordsToCellId(cell.row, cell.col, state.def.size),
          ),
          forced: reported.map((entry) => coordsToCellId(entry.cell.row, entry.cell.col, state.def.size)),
          type: type === 'star' ? 'star' : 'cross',
          reasons: reported.map((entry) => ({
            cell: coordsToCellId(entry.cell.row, entry.cell.col, state.def.size),
            unit: unitEntity(entry.unit),
            viable: entry.viable,
            needed: entry.needed,
            type: entry.type,
          })),
        },
      },
    ],
  };
}

/**
 * The typed reasons for the reported marks, or null when the model cannot state
 * them.
 *
 * The cross pass is exactly `wouldStarve`: assuming a star at C leaves the unit
 * that would break with `viable.length` cells for the `needed` stars it still
 * needs, and both numbers come from the count that produced the mark. The star
 * pass is the opposite direction - assuming a *cross* at C starves the unit, so
 * C is a star - and `wouldStarve` hardcodes the star assumption in its wording,
 * so that half keeps its legacy narrative rather than a sentence that names the
 * wrong assumption. A cross whose contradiction is "this unit already holds more
 * stars than its quota" has no "stars it still needs" to state either; that
 * takes the whole application with it, because every mark must carry a claim.
 */
function entanglementClaims(reported: ForcedCell[], size: number): CellClaim[] | null {
  const claims: CellClaim[] = [];
  for (const entry of reported) {
    if (entry.type !== 'cross') return null;
    if (entry.needed <= 0 || !entry.survivors) return null;
    const cell = coordsToCellId(entry.cell.row, entry.cell.col, size);
    claims.push({
      cell,
      value: 'cross',
      reason: {
        kind: 'wouldStarve',
        cell,
        unit: { kind: entry.unit.kind, index: entry.unit.id },
        needed: entry.needed,
        viable: entry.survivors.map((survivor) => coordsToCellId(survivor.row, survivor.col, size)),
      },
    });
  }
  return claims.length > 0 ? claims : null;
}

function buildApplication(state: PuzzleState, set: EntangledSet): SchemaApplication {
  const { size } = state.def;
  const stars = set.forced.filter((entry) => entry.type === 'star');
  const reported = stars.length > 0 ? stars : set.forced;
  const type = reported[0].type;

  const deductions: SchemaDeduction[] = reported.map((entry) => ({
    cell: coordsToCellId(entry.cell.row, entry.cell.col, size),
    type: type === 'star' ? 'forceStar' : 'forceEmpty',
  }));

  const claims = entanglementClaims(reported, size);
  return {
    ...(claims ? { claims } : {}),
    schemaId: 'G30_entanglement',
    params: {
      case: set.case,
      units: set.units.map(unitEntity),
      candidateCells: entangledCells(set.units).length,
      forcedStars: stars.length,
      forcedCrosses: set.forced.length - stars.length,
    },
    deductions,
    explanation: buildExplanation(set, state),
  };
}

export const G30Schema: Schema = {
  id: 'G30_entanglement',
  kind: 'core',
  priority: 30,
  tier: 3,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const state = ctx.puzzleState;
    if (!state) return [];

    const units = findConstrainedUnits(state);
    if (units.length < 2) return [];

    const set = firstEntangledSet(units, state);
    if (!set) return [];

    return [buildApplication(state, set)];
  },
};
