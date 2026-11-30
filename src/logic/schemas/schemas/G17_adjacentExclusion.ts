/**
 * G17 – Adjacent Exclusion
 *
 * A cell X is a cross when some unit that still needs stars cannot spend them
 * anywhere but next to X. Assume X is a star: then every cell touching X is
 * ruled out, so the unit's remaining stars have to fit in the cells that do not
 * touch X. When they do not fit, the assumption is impossible:
 *
 *   remaining(U)  = quota(U) − stars already in U
 *   outside(X, U) = the viable cells of U that are not 8-neighbours of X
 *   remaining(U) > 0 and outside(X, U) cannot pack remaining(U) stars
 *     ⇒ X is a cross
 *
 * Two things make this sound. A unit's stars in any completion are empty cells
 * of that unit that are not adjacent to a placed star and whose row, column and
 * region quotas still allow them, i.e. cells of `isViableStarCandidate` — so
 * restricting the candidate set loses no real placement. And `packsAtLeast` is
 * an exact feasibility test over what remains, so a negative answer means no
 * completion of the assumption exists.
 *
 * That is the rule `techniques/adjacentExclusion.ts` implemented, stated once:
 *
 *   - its region case enumerated the region's placements and asked whether every
 *     one of them contained a cell next to X. "Every placement touches X" and
 *     "no placement avoids X's neighbourhood" are the same statement when the
 *     enumeration is complete, so the packing test here is the same rule, with
 *     the row and column quotas included in what a placement has to respect. It
 *     is the first case checked, as it was in the old body.
 *   - its row and column cases only asked whether *every* candidate cell touches
 *     X, which is the same test with the adjacency rule alone: no cell outside
 *     X's shadow leaves nothing to pack. Here the row and column get the packing
 *     test as well, which is strictly more than adjacency (two cells of a row
 *     that both stay outside X's shadow can still be 8-neighbours of each
 *     other), so the schema returns every mark the old body returned and some it
 *     missed.
 *
 * What is not carried over: the 1000-placement and 20-empty-cell bail-outs. They
 * existed because the old body enumerated placements; `packsAtLeast` stops at the
 * first packing it finds and never materialises a placement list, so the bound
 * that is left is the candidate count itself. The timing counters are gone for
 * the same reason G10's are: both loops are bounded by the board.
 *
 * Relation to G8_pressuredExclusion, which reads similar: G8 tests the unit X
 * belongs to, with the count "unknown cells left after X's shadow" as its bound
 * and a guard that declines when the cross would leave the unit at exact fill.
 * This rule tests the units X is *not* part of — the assumption then costs the
 * unit no star of its own — and uses the packing bound. The two overlap on rows
 * and columns, where G8's count is the weaker of the two bounds, and G8 runs
 * first; what this schema adds is the region side and the cases G8's exact-fill
 * guard declines. Both are kept because each fires where the other declines,
 * which the tests pin down.
 *
 * Tier 2, priority 17: after every counting and set-logic schema. This rule is a
 * feasibility test per cell and per unit, so it runs only when the cheaper tier-2
 * rows have nothing to say.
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
import {
  buildPackingView,
  buildViabilityIndex,
  packsAtLeast,
  starCountInLine,
  starCountInRegion,
  type PackingView,
  type ViabilityIndex,
} from '../helpers/packingCapacity';

type UnitKind = 'row' | 'column' | 'region';

interface UnitView {
  kind: UnitKind;
  areaId: number;
  /** The same unit as the claim model names it. */
  unit: UnitRef;
  /** `row_3` / `col_3` / `region_3`, the group id shape the phrasing helpers read. */
  groupId: string;
  cells: CellId[];
  remaining: number;
}

interface Witness {
  unit: UnitView;
  /** Viable cells of the unit that touch X. */
  blocked: CellId[];
  /** Viable cells of the unit that X would leave: the packing has to fail here. */
  outside: CellId[];
}

interface Candidate {
  cell: CellId;
  witness: Witness;
}

/** Ids of the cells a star at `cellId` rules out, including the cell itself. */
function shadowOf(cellId: CellId, size: number): Set<CellId> {
  const { row, col } = cellIdToCoord(cellId, size);
  const shadow = new Set<CellId>();
  for (let dr = -1; dr <= 1; dr += 1) {
    for (let dc = -1; dc <= 1; dc += 1) {
      const r = row + dr;
      const c = col + dc;
      if (r < 0 || r >= size || c < 0 || c >= size) continue;
      shadow.add(r * size + c);
    }
  }
  return shadow;
}

/** Regions, then rows, then columns: the order the old body checked them in. */
function collectUnits(state: BoardState, view: PackingView): UnitView[] {
  const units: UnitView[] = [];
  for (const region of state.regions) {
    units.push({
      kind: 'region',
      areaId: region.id,
      unit: { kind: 'region', index: region.id },
      groupId: `region_${region.id}`,
      cells: region.cells,
      remaining: Math.max(0, region.starsRequired - starCountInRegion(view, region.id)),
    });
  }
  for (const row of state.rows) {
    units.push({
      kind: 'row',
      areaId: row.rowIndex,
      unit: { kind: 'row', index: row.rowIndex },
      groupId: `row_${row.rowIndex}`,
      cells: row.cells,
      remaining: Math.max(0, row.starsRequired - starCountInLine(view, 'row', row.rowIndex)),
    });
  }
  for (const col of state.cols) {
    units.push({
      kind: 'column',
      areaId: col.colIndex,
      unit: { kind: 'column', index: col.colIndex },
      groupId: `col_${col.colIndex}`,
      cells: col.cells,
      remaining: Math.max(0, col.starsRequired - starCountInLine(view, 'column', col.colIndex)),
    });
  }
  return units;
}

/** Everything one schema application needs about the units, computed once. */
interface UnitIndex {
  units: UnitView[];
  /** Viable cells of each unit, in unit order. */
  candidates: CellId[][];
  /** Units that still need stars and could place them: the ones worth testing. */
  usable: boolean[];
  /** For each cell, the indices of the units it is a candidate of. */
  unitsOf: number[][];
}

function buildUnitIndex(state: BoardState, view: PackingView, viability: ViabilityIndex): UnitIndex {
  const units = collectUnits(state, view);
  const candidates = units.map((unit) => viability.only(unit.cells));
  // A unit that still needs stars but cannot place them at all is a broken
  // board, not a reason to cross anything: the same guard G6 keeps for its band.
  // Every mark here has to come from a unit that could still reach its quota, so
  // that the reason is the hypothesis and not the board. Asked once per unit
  // rather than once per unit and cell.
  const usable = units.map(
    (unit, index) => unit.remaining > 0 && packsAtLeast(view, candidates[index], unit.remaining),
  );

  const unitsOf: number[][] = Array.from({ length: view.size * view.size }, () => []);
  units.forEach((_unit, index) => {
    if (!usable[index]) return;
    for (const cellId of candidates[index]) unitsOf[cellId].push(index);
  });

  return { units, candidates, usable, unitsOf };
}

/**
 * The first unit that cannot spend its stars away from X, skipping the units X
 * belongs to: there the assumption hands the unit a star of its own, so the
 * arithmetic differs by one and G8 covers that reading.
 *
 * Only the units that lose a candidate to X's shadow can be the reason, and the
 * shadow is nine cells, so the scan walks those nine cells and their units
 * rather than every unit: that is the difference between 30 tests and 3000 on a
 * 10×10 board.
 */
function witnessFor(
  view: PackingView,
  index: UnitIndex,
  cellId: CellId,
  shadow: Set<CellId>,
): Witness | null {
  const { units, candidates, unitsOf } = index;
  const rowOfCell = Math.floor(cellId / view.size);
  const colOfCell = cellId % view.size;
  const regionOfCell = view.regionByCell[cellId];

  const lost = new Map<number, number>();
  for (const shadowCell of shadow) {
    for (const unitIndex of unitsOf[shadowCell]) {
      lost.set(unitIndex, (lost.get(unitIndex) ?? 0) + 1);
    }
  }
  if (lost.size === 0) return null;

  for (let unitIndex = 0; unitIndex < units.length; unitIndex += 1) {
    if (!lost.has(unitIndex)) continue;
    const unit = units[unitIndex];
    if (unit.kind === 'row' && rowOfCell === unit.areaId) continue;
    if (unit.kind === 'column' && colOfCell === unit.areaId) continue;
    if (unit.kind === 'region' && regionOfCell === unit.areaId) continue;

    // A placement that stays out of X's shadow is exactly what the assumption
    // needs; when one exists the unit is no reason to cross X.
    const outside = candidates[unitIndex].filter((candidate) => !shadow.has(candidate));
    if (packsAtLeast(view, outside, unit.remaining)) continue;

    const blocked = candidates[unitIndex].filter((candidate) => shadow.has(candidate));
    return { unit, blocked, outside };
  }

  return null;
}

function buildExplanation(candidate: Candidate): ExplanationInstance {
  const { witness } = candidate;
  return {
    schemaId: 'G17_adjacentExclusion',
    steps: [
      {
        kind: 'adjacentExclusion',
        entities: {
          cell: candidate.cell,
          unit: {
            kind: witness.unit.kind,
            id: witness.unit.groupId,
            areaId: witness.unit.areaId,
          },
          blockedCells: witness.blocked,
          outsideCells: witness.outside,
          remainingStars: witness.unit.remaining,
          // Highlighted by runtime.ts: the cells the rule reads.
          cells: [candidate.cell, ...witness.blocked, ...witness.outside],
        },
      },
    ],
  };
}

export const G17Schema: Schema = {
  id: 'G17_adjacentExclusion',
  kind: 'core',
  priority: 17,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state } = ctx;
    const view = buildPackingView(state);
    const viability = buildViabilityIndex(state, view);
    const index = buildUnitIndex(state, view, viability);

    const applications: SchemaApplication[] = [];

    // Row-major over the empty cells, as the old body scanned them: the order is
    // the order the runtime sees the marks in.
    for (let cellId = 0; cellId < view.size * view.size; cellId += 1) {
      if (state.cellStates[cellId] !== CellState.Unknown) continue;

      const shadow = shadowOf(cellId, view.size);
      const witness = witnessFor(view, index, cellId, shadow);
      if (!witness) continue;

      const candidate: Candidate = { cell: cellId, witness };
      const deductions: SchemaDeduction[] = [{ cell: cellId, type: 'forceEmpty' }];

      applications.push({
        schemaId: 'G17_adjacentExclusion',
        // The hypothesis claim: a star here costs the unit every candidate that
        // touches this cell, and what is left cannot hold the stars it needs.
        claims: [
          {
            cell: cellId,
            value: 'cross',
            reason: {
              kind: 'wouldStarve',
              cell: cellId,
              unit: witness.unit.unit,
              needed: witness.unit.remaining,
              viable: witness.outside,
            },
          },
        ],
        params: {
          cell: cellId,
          row: cellIdToCoord(cellId, view.size).row,
          col: cellIdToCoord(cellId, view.size).col,
          unitKind: witness.unit.kind,
          areaId: witness.unit.areaId,
          remainingStars: witness.unit.remaining,
          blockedCount: witness.blocked.length,
          outsideCount: witness.outside.length,
        },
        deductions,
        explanation: buildExplanation(candidate),
      });
    }

    return applications;
  },
};
