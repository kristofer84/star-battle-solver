/**
 * G11 – Set Differentials
 *
 * Two overlapping composites of one unit, and what their difference can hold.
 * For a unit U (a row or a column) and two regions R1 and R2:
 *
 *   A = U ∩ R1           the smaller shape
 *   B = U ∩ (R1 ∪ R2)    the larger shape, A ⊆ B
 *   D = B \ A = U ∩ R2   the difference
 *
 * Everything below counts stars *still to come*, not stars already placed, so a
 * bound on "stars in D" is a bound on what is left to decide there.
 *
 *   rem(U) = quota(U) − stars in U
 *   v(X)   = cells of X that can still hold a star (unknown, touching no star,
 *            in units that are not already full)
 *
 * Lower bound on the future stars of A — a star still to come in U can only stand
 * in a viable cell of U, and a star still to come in R1 only in a viable cell of
 * R1:
 *
 *   low(A) = max(0, rem(U) − |v(U \ A)|, rem(R1) − |v(R1 \ A)|)
 *
 * Upper bound on the future stars of A: at most R1's remaining quota, and at most
 * one per viable cell.
 *
 *   cap(A) = min(rem(R1), |v(A)|)
 *
 * The same two readings for B, which is bounded by the unit and by both regions:
 *
 *   low(B) = max(0, rem(U) − |v(U \ B)|, rem(R1) + rem(R2) − |v((R1 ∪ R2) \ B)|)
 *   cap(B) = min(rem(U), rem(R1) + rem(R2), |v(B)|)
 *
 * The future stars of D are (future stars of B) − (future stars of A), so
 *
 *   cap(B) − low(A)   is an upper bound on them,
 *   low(B) − cap(A)   is a lower bound on them,
 *
 * and no more than |v(D)| stars fit in D at all:
 *
 *   - upper bound 0 → nothing is left to place in D, so every viable cell of D is
 *     a cross;
 *   - lower bound |v(D)| → all of them are stars.
 *
 * Why this is a rewrite and not a copy: the deleted
 * `techniques/setDifferentials.ts` was disabled (`findSetDifferentialsHint`
 * returned null on its first line, "fundamental logical flaws") because its
 * `maxStarsB` mixed stars already on the board with stars it could still hold,
 * and its `minStarsA` was a minimum over the whole shape while the subtraction
 * treated it as a floor for the same cells. Both are fixed here by counting only
 * future stars and by keeping every bound inside its own cell set. Nothing is
 * enabled that was not arithmetic first: each mark still passes
 * `verifyAndBuildSchemaHint`, which runs `countSolutions` before a hint is shown.
 *
 * Deduction shape: stars come out as an `exclusive-set` over D (exactly |v(D)|
 * stars there, i.e. all of them) plus the cell marks; crosses come out as an
 * `area` bound on the unit's cells in R2 (`maxStars` at the stars already there)
 * plus the cell marks. Neither is forced into a cell-only shape.
 *
 * Guards carried over from the old body: a pair skips a region that already has
 * its stars (`rem ≤ 0`), which is why the two shapes have to be able to spend
 * stars at all. Not carried over: its `maxStarsWithTwoByTwo` estimate (the 2×2
 * constraint is implied by "touching no star": any two cells of a 2×2 window are
 * 8-neighbours) and its `reg2 === reg1` skip, which left the ordered pair
 * half-explored; here every ordered pair of distinct regions is read.
 *
 * Tier 2, priority 13: last in the set-logic family, after G10_squeeze.
 */

import type {
  Schema,
  SchemaContext,
  SchemaApplication,
  ExplanationInstance,
  SchemaDeduction,
} from '../types';
import type { BoardState, CellId } from '../model/types';
import { CellState } from '../model/types';
import type { CellClaim, UnitRef } from '../explanation/claims';
import {
  buildPackingView,
  buildViabilityIndex,
  canPackTogether,
  starCountInLine,
  starCountInRegion,
  type PackingView,
} from '../helpers/packingCapacity';

type UnitKind = 'row' | 'column';

interface UnitView {
  kind: UnitKind;
  /** Row index or column index, as the board stores it. */
  index: number;
  /** `row_3` / `col_3`, the group id shape the phrasing helpers read. */
  groupId: string;
  cells: CellId[];
  /** Stars the unit still needs, never negative. */
  remaining: number;
}

interface RegionView {
  id: number;
  cells: CellId[];
  remaining: number;
}

interface Differential {
  unit: UnitView;
  regionA: RegionView;
  regionB: RegionView;
  shapeA: CellId[];
  shapeB: CellId[];
  difference: CellId[];
  viableDifference: CellId[];
  case: 'stars' | 'crosses';
  lowA: number;
  capB: number;
  /** Upper bound on the future stars of the difference. */
  upperInDifference: number;
  /** Lower bound on the future stars of the difference. Present for stars. */
  lowerInDifference?: number;
  /** `min(rem(R1), |v(A)|)`, read for the stars case. */
  capA?: number;
  /** Upper bound on the future stars of B, read for the stars case. */
  lowB?: number;
}

function collectUnits(state: BoardState, view: PackingView): UnitView[] {
  const rows = state.rows.map((row) => ({
    kind: 'row' as UnitKind,
    index: row.rowIndex,
    groupId: `row_${row.rowIndex}`,
    cells: row.cells,
    remaining: Math.max(0, row.starsRequired - starCountInLine(view, 'row', row.rowIndex)),
  }));
  const cols = state.cols.map((col) => ({
    kind: 'column' as UnitKind,
    index: col.colIndex,
    groupId: `col_${col.colIndex}`,
    cells: col.cells,
    remaining: Math.max(0, col.starsRequired - starCountInLine(view, 'column', col.colIndex)),
  }));
  return [...rows, ...cols];
}

function collectRegions(state: BoardState, view: PackingView): RegionView[] {
  return state.regions.map((region) => ({
    id: region.id,
    cells: region.cells,
    remaining: Math.max(0, region.starsRequired - starCountInRegion(view, region.id)),
  }));
}

/** Cells of `cells` that lie outside `exclude`. */
function without(cells: CellId[], exclude: Set<CellId>): CellId[] {
  return cells.filter((cellId) => !exclude.has(cellId));
}

/**
 * The typed reason for the stars case, or null when no single unit carries it.
 *
 * The stars case fires when `lowB - capA` equals the viable count of the
 * difference. Both bounds are sums over one unit and its regions, so the
 * difference is not itself a unit; what the claim model can state is a unit
 * whose remaining stars exactly fill its own viable cells ("every one of these
 * is a star"). Whichever unit is saturated is named, in the order
 * `row/column, region A, region B`: the first one whose quota the difference's
 * cells sit inside. When none is saturated the claim model has no shape for the
 * differential, so the application keeps its legacy narrative rather than
 * inventing one.
 */
function starsClaims(
  unit: UnitView,
  unitViableCells: CellId[],
  regionA: RegionView,
  regionViableA: CellId[],
  regionB: RegionView,
  regionViableB: CellId[],
  forced: CellId[],
  view: PackingView,
): CellClaim[] | null {
  const candidates: Array<{ unit: UnitRef; need: number; cells: CellId[]; placed: number }> = [
    {
      unit: { kind: unit.kind, index: unit.index },
      need: unit.remaining,
      cells: unitViableCells,
      placed: starCountInLine(view, unit.kind, unit.index),
    },
    {
      unit: { kind: 'region', index: regionA.id },
      need: regionA.remaining,
      cells: regionViableA,
      placed: starCountInRegion(view, regionA.id),
    },
    {
      unit: { kind: 'region', index: regionB.id },
      need: regionB.remaining,
      cells: regionViableB,
      placed: starCountInRegion(view, regionB.id),
    },
  ];

  const saturated = candidates.find((entry) => entry.need > 0 && entry.need === entry.cells.length);
  if (!saturated) return null;

  return forced.map((cellId) => ({
    cell: cellId,
    value: 'star' as const,
    reason: { kind: 'unitQuota' as const, ...saturated },
  }));
}

function buildExplanation(candidate: Differential): ExplanationInstance {
  return {
    schemaId: 'G11_setDifferentials',
    steps: [
      {
        kind: 'setDifferential',
        entities: {
          case: candidate.case,
          unit: { kind: candidate.unit.kind, id: candidate.unit.groupId, areaId: candidate.unit.index },
          regions: [
            { kind: 'region', regionId: candidate.regionA.id },
            { kind: 'region', regionId: candidate.regionB.id },
          ],
          shapeA: candidate.shapeA,
          shapeB: candidate.shapeB,
          difference: candidate.difference,
          unitCells: candidate.viableDifference,
          forced: candidate.viableDifference,
          unitRemaining: candidate.unit.remaining,
          regionARemaining: candidate.regionA.remaining,
          regionBRemaining: candidate.regionB.remaining,
          lowA: candidate.lowA,
          capA: candidate.capA,
          lowB: candidate.lowB,
          capB: candidate.capB,
          upperInDifference: candidate.upperInDifference,
          lowerInDifference: candidate.lowerInDifference,
        },
      },
    ],
  };
}

export const G11Schema: Schema = {
  id: 'G11_setDifferentials',
  kind: 'multiRegion',
  priority: 13,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state } = ctx;
    const view = buildPackingView(state);
    const viability = buildViabilityIndex(state, view);

    const units = collectUnits(state, view);
    const regions = collectRegions(state, view);

    // Everything the bounds need is a count over cells that are already in hand:
    // the unit's viable cells, each region's, and each (unit, region) slice. The
    // totals make every "outside" count a subtraction, so the pair loop below is
    // arithmetic rather than a scan of the board.
    const unitViable = units.map((unit) => viability.count(unit.cells));
    const regionViable = regions.map((region) => viability.count(region.cells));
    const slices = units.map((unit) => regions.map((region) => {
      const cells = unit.cells.filter((cellId) => view.regionByCell[cellId] === region.id);
      return { cells, viable: viability.only(cells) };
    }));

    const applications: SchemaApplication[] = [];
    // Several region pairs of one unit can conclude the same cells (a region that
    // is full from one side is reached from the other side too); the first
    // reading of a unit's forced set is the one kept.
    const seen = new Set<string>();

    for (let unitIndex = 0; unitIndex < units.length; unitIndex += 1) {
      const unit = units[unitIndex];
      if (unit.remaining <= 0) continue;

      for (let aIndex = 0; aIndex < regions.length; aIndex += 1) {
        const regionA = regions[aIndex];
        if (regionA.remaining <= 0) continue;

        const shapeA = slices[unitIndex][aIndex].cells;
        if (shapeA.length === 0) continue;
        const viableA = slices[unitIndex][aIndex].viable;

        for (let bIndex = 0; bIndex < regions.length; bIndex += 1) {
          if (bIndex === aIndex) continue;
          const regionB = regions[bIndex];
          if (regionB.remaining <= 0) continue;

          const difference = slices[unitIndex][bIndex].cells;
          if (difference.length === 0) continue;

          const viableDifference = slices[unitIndex][bIndex].viable;
          if (viableDifference.length === 0) continue;

          const shapeB = [...shapeA, ...difference];
          const sharedTotal = viableA.length + viableDifference.length;

          const lowA = Math.max(
            0,
            unit.remaining - (unitViable[unitIndex] - viableA.length),
            regionA.remaining - (regionViable[aIndex] - viableA.length),
          );
          const capB = Math.min(
            unit.remaining,
            regionA.remaining + regionB.remaining,
            sharedTotal,
          );
          const upperInDifference = capB - lowA;

          // A negative upper bound means the bounds contradict each other: the
          // board has no solution left and no hint is owed.
          if (upperInDifference < 0) continue;

          const seenKey = `${unit.kind}:${unit.index}:${viableDifference.join(',')}`;
          if (seen.has(seenKey)) continue;

          if (upperInDifference === 0) {
            // Nothing is left for the difference: mark its viable cells empty.
            const starsInDifference = difference.filter(
              (cellId) => state.cellStates[cellId] === CellState.Star,
            ).length;

            seen.add(seenKey);
            applications.push({
              schemaId: 'G11_setDifferentials',
              params: {
                case: 'crosses',
                unitKind: unit.kind,
                areaId: unit.index,
                regionA: regionA.id,
                regionB: regionB.id,
                shapeA,
                shapeB,
                difference,
                lowA,
                capB,
                upperInDifference,
                forced: viableDifference,
              },
              deductions: [
                // At most the stars already there: `starsInDifference` + 0.
                {
                  kind: 'area',
                  areaType: unit.kind,
                  areaId: unit.index,
                  candidates: viableDifference,
                  maxStars: starsInDifference,
                },
                ...viableDifference.map((cellId): SchemaDeduction => ({ cell: cellId, type: 'forceEmpty' })),
              ],
              explanation: buildExplanation({
                unit,
                regionA,
                regionB,
                shapeA,
                shapeB,
                difference,
                viableDifference,
                case: 'crosses',
                lowA,
                capB,
                upperInDifference,
              }),
            });
            continue;
          }

          // A larger shape can be bounded from below by its own two quotas, and
          // the smaller one from above by the region it sits in.
          const capA = Math.min(regionA.remaining, viableA.length);
          const lowB = Math.max(
            0,
            unit.remaining - (unitViable[unitIndex] - sharedTotal),
            regionA.remaining + regionB.remaining
              - (regionViable[aIndex] + regionViable[bIndex] - sharedTotal),
          );
          const lowerInDifference = lowB - capA;

          if (lowerInDifference !== viableDifference.length) continue;
          if (upperInDifference < viableDifference.length) continue;
          if (!canPackTogether(view, viableDifference)) continue;

          seen.add(seenKey);
          const claims = starsClaims(
            unit,
            viability.only(unit.cells),
            regionA,
            viability.only(regionA.cells),
            regionB,
            viability.only(regionB.cells),
            viableDifference,
            view,
          );
          applications.push({
            ...(claims ? { claims } : {}),
            schemaId: 'G11_setDifferentials',
            params: {
              case: 'stars',
              unitKind: unit.kind,
              areaId: unit.index,
              regionA: regionA.id,
              regionB: regionB.id,
              shapeA,
              shapeB,
              difference,
              lowA,
              capA,
              lowB,
              capB,
              upperInDifference,
              lowerInDifference,
              forced: viableDifference,
            },
            deductions: [
              {
                kind: 'exclusive-set',
                cells: viableDifference,
                starsRequired: viableDifference.length,
              },
              ...viableDifference.map((cellId): SchemaDeduction => ({ cell: cellId, type: 'forceStar' })),
            ],
            explanation: buildExplanation({
              unit,
              regionA,
              regionB,
              shapeA,
              shapeB,
              difference,
              viableDifference,
              case: 'stars',
              lowA,
              capB,
              upperInDifference,
              capA,
              lowB,
              lowerInDifference,
            }),
          });
        }
      }
    }

    return applications;
  },
};
