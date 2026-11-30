/**
 * G10 – Squeeze
 *
 * The set-arithmetic rule the deleted `techniques/squeeze.ts` carried, stated
 * once. For a unit U (a row or a column) and a region R, let
 *
 *   S = U ∩ R                        the cells they share
 *   v(X) = the cells of X that can still hold a star
 *   rem(U) = the unit's quota − the stars already in it
 *
 * A star placed in U later can only stand in a cell of v(U) — a cell that is
 * already marked, or that touches a star, or whose row, column or region is
 * already full, cannot take one. So
 *
 *   stars still to come in S ≥ rem(U) − |v(U \ S)|
 *   stars still to come in S ≥ rem(R) − |v(R \ S)|
 *
 * and the larger of those lower bounds has to fit inside v(S):
 *
 *   needed(S) = max(rem(U) − |v(U \ S)|, rem(R) − |v(R \ S)|, 0)
 *
 * When `needed(S)` equals the number of viable cells in S, every one of them is
 * a star. Both terms are lower bounds over necessary conditions, so neither
 * invents a star, and `isViableStarCandidate` only drops cells that provably
 * cannot be stars. The 2×2 constraint needs no separate test: any two cells of a
 * 2×2 window are 8-neighbours, so "touches no star" already caps a window at one
 * star.
 *
 * Why the old body's second pass (a single unit whose remaining stars exactly
 * fill its viable cells) is not here: it is this rule with the region term
 * dropped, and it adds nothing. If rem(U) = |v(U)|, then for any region R that
 * holds a viable cell of U, |v(U) \ S| = |v(U)| − |v(S)|, so the unit term is
 * exactly |v(S)| and `needed(S)` equals it as long as the region term is at most
 * |v(S)|. The region term can only exceed |v(S)| when rem(R) > |v(S)| + |v(R \ S)|
 * = |v(R)|, i.e. when the region needs more stars than it has cells that could
 * hold one — a board that has no solution left, where no hint is owed. So every
 * conclusion of the single-unit pass is also a conclusion of this pass, on the
 * same cell set. "Remaining stars equal remaining empty cells" is G2's rule and
 * runs a tier earlier.
 *
 * What else is not carried over:
 *
 *   - `canPlaceAllStarsSimultaneously` as a filter. The old body called it after
 *     the arithmetic had already concluded; here every mark still passes
 *     `verifyAndBuildSchemaHint`, which runs `countSolutions` for exactly this
 *     question before a hint is shown.
 *   - the partial case of `findSqueezeResult`, which emitted an area-relation
 *     when `0 < needed(S) < |v(S)|` and left the deduction to `mainSolver`. That
 *     fact is a lower bound rather than the "exactly N stars" the relation shape
 *     states, and there is no deduction pool to carry it yet (tier 4). Emitting
 *     it here would also shadow every later schema in
 *     `findBestSchemaApplication`, which returns the first application that keeps
 *     any deduction. The firing case states the set fact it uses as an
 *     `exclusive-set` beside the cells it forces.
 *   - the timing counters and the `MAX_ITERATIONS` bail-out: both loops are
 *     bounded by the board, so they had nothing to protect.
 *
 * Tier 2, priority 12: after G8/G9, and after every counting schema, because this
 * rule reads the same quotas they do and should not take their hints.
 */

import type {
  Schema,
  SchemaContext,
  SchemaApplication,
  ExplanationInstance,
  SchemaDeduction,
} from '../types';
import type { BoardState, CellId } from '../model/types';
import type { CellClaim, UnitRef } from '../explanation/claims';
import {
  buildPackingView,
  buildViabilityIndex,
  starCountInRegion,
  type PackingView,
} from '../helpers/packingCapacity';

interface UnitView {
  kind: 'row' | 'column' | 'region';
  /** Row index, column index or region id, as the board stores it. */
  areaId: number;
  /** `row_3` / `col_3` / `region_3`, the group id shape the phrasing helpers read. */
  groupId: string;
  cells: CellId[];
  /** Stars the unit still needs, never negative. */
  remaining: number;
}

interface Candidate {
  unit: UnitView;
  region: UnitView;
  /** Viable cells of the shared set: every one of them is a star. */
  viableShared: CellId[];
  unitOutside: number;
  regionOutside: number;
  needed: number;
}

/**
 * The typed reason for the forced stars, or null when no single unit carries it.
 *
 * `needed` is the larger of two lower bounds, `rem(U) - |v(U \ S)|` and
 * `rem(R) - |v(R \ S)|`, and it equals `|v(S)|`. Whichever bound wins is a unit
 * whose remaining stars exactly fill its own viable cells: if the unit term wins,
 * `rem(U) = |v(U)|`; if the region term wins, `rem(R) = |v(R)|`. Such a unit is
 * saturated, and every one of its viable cells is a star, which is what a
 * `unitQuota` claim states with the count it used. A position where neither is
 * saturated is not expressible in the claim model, so it says nothing and the
 * application keeps its legacy narrative.
 */
function squeezeClaims(
  candidate: Candidate,
  unitViable: CellId[],
  regionViable: CellId[],
  view: PackingView,
): CellClaim[] | null {
  const placedInUnit = candidate.unit.kind === 'region'
    ? starCountInRegion(view, candidate.unit.areaId)
    : candidate.unit.kind === 'row'
      ? view.rowStars[candidate.unit.areaId]
      : view.colStars[candidate.unit.areaId];
  const placedInRegion = starCountInRegion(view, candidate.region.areaId);

  const saturated: { unit: UnitRef; need: number; cells: CellId[]; placed: number } | null =
    candidate.unit.remaining === unitViable.length
      ? {
        unit: { kind: candidate.unit.kind, index: candidate.unit.areaId },
        need: candidate.unit.remaining,
        cells: unitViable,
        placed: placedInUnit,
      }
      : candidate.region.remaining === regionViable.length
        ? {
          unit: { kind: 'region', index: candidate.region.areaId },
          need: candidate.region.remaining,
          cells: regionViable,
          placed: placedInRegion,
        }
        : null;
  if (!saturated) return null;

  return candidate.viableShared.map((cellId) => ({
    cell: cellId,
    value: 'star' as const,
    reason: { kind: 'unitQuota' as const, ...saturated },
  }));
}

function buildUnits(state: BoardState, view: PackingView): { rowsAndCols: UnitView[]; regions: UnitView[] } {
  const rowsAndCols: UnitView[] = [
    ...state.rows.map((row) => ({
      kind: 'row' as const,
      areaId: row.rowIndex,
      groupId: `row_${row.rowIndex}`,
      cells: row.cells,
      remaining: Math.max(0, row.starsRequired - view.rowStars[row.rowIndex]),
    })),
    ...state.cols.map((col) => ({
      kind: 'column' as const,
      areaId: col.colIndex,
      groupId: `col_${col.colIndex}`,
      cells: col.cells,
      remaining: Math.max(0, col.starsRequired - view.colStars[col.colIndex]),
    })),
  ];
  const regions: UnitView[] = state.regions.map((region) => ({
    kind: 'region' as const,
    areaId: region.id,
    groupId: `region_${region.id}`,
    cells: region.cells,
    remaining: Math.max(0, region.starsRequired - starCountInRegion(view, region.id)),
  }));
  return { rowsAndCols, regions };
}

function buildExplanation(candidate: Candidate): ExplanationInstance {
  return {
    schemaId: 'G10_squeeze',
    steps: [
      {
        kind: 'squeezeInUnit',
        entities: {
          unit: {
            kind: candidate.unit.kind,
            id: candidate.unit.groupId,
            areaId: candidate.unit.areaId,
          },
          regions: [{ kind: 'region', regionId: candidate.region.areaId }],
          unitCells: candidate.viableShared,
          forced: candidate.viableShared,
          unitRemaining: candidate.unit.remaining,
          regionRemaining: candidate.region.remaining,
          unitOutside: candidate.unitOutside,
          regionOutside: candidate.regionOutside,
          neededStars: candidate.needed,
        },
      },
    ],
  };
}

export const G10Schema: Schema = {
  id: 'G10_squeeze',
  kind: 'core',
  priority: 12,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state } = ctx;
    const view = buildPackingView(state);
    const viability = buildViabilityIndex(state, view);

    const { rowsAndCols, regions } = buildUnits(state, view);
    const unitViable = rowsAndCols.map((unit) => viability.count(unit.cells));
    const regionViable = regions.map((region) => viability.count(region.cells));

    const applications: SchemaApplication[] = [];

    // Rows then columns, as the old body scanned them: the runtime reads the
    // first application, so the order is part of the rule.
    for (let unitIndex = 0; unitIndex < rowsAndCols.length; unitIndex += 1) {
      const unit = rowsAndCols[unitIndex];
      if (unit.remaining <= 0) continue;

      for (let regionIndex = 0; regionIndex < regions.length; regionIndex += 1) {
        const region = regions[regionIndex];
        if (region.remaining <= 0) continue;

        const regionId = region.areaId;
        const shared = unit.cells.filter((cellId) => view.regionByCell[cellId] === regionId);
        if (shared.length === 0) continue;

        const viableShared = viability.only(shared);
        if (viableShared.length === 0) continue;

        // Every viable cell of the shared set is inside both units, so the two
        // "outside" counts are totals minus the shared ones.
        const unitOutside = unitViable[unitIndex] - viableShared.length;
        const regionOutside = regionViable[regionIndex] - viableShared.length;

        const needed = Math.max(0, unit.remaining - unitOutside, region.remaining - regionOutside);
        if (needed !== viableShared.length) continue;

        const deductions: SchemaDeduction[] = [
          { kind: 'exclusive-set', cells: viableShared, starsRequired: needed },
          ...viableShared.map((cellId): SchemaDeduction => ({ cell: cellId, type: 'forceStar' })),
        ];
        const candidate: Candidate = { unit, region, viableShared, unitOutside, regionOutside, needed };
        const claims = squeezeClaims(
          candidate,
          viability.only(unit.cells),
          viability.only(region.cells),
          view,
        );

        applications.push({
          ...(claims ? { claims } : {}),
          schemaId: 'G10_squeeze',
          params: {
            unitKind: unit.kind,
            areaId: unit.areaId,
            regionId,
            unitRemaining: unit.remaining,
            regionRemaining: region.remaining,
            unitOutside,
            regionOutside,
            neededStars: needed,
            forced: viableShared,
          },
          deductions,
          explanation: buildExplanation(candidate),
        });
      }
    }

    return applications;
  },
};
