/**
 * G24 – Pressured Ts
 *
 * A T-shaped region has one crossbar and one stem, so under pressure — crosses,
 * placed stars, full quotas — the cells that can still take a star collapse
 * quickly. Two conclusions follow:
 *
 *   1. need == viable cells, and they pack together → every one of them is a
 *      star (`canPackTogether`, the same test the old body made with
 *      `canPlaceAllStarsSimultaneously`).
 *   2. a star at X leaves the region fewer cells than the stars it would still
 *      need (`need − 1`, since X is in the region) → X is a cross.
 *
 * Both come from `helpers/shapePressure.ts`, shared with G22 and G23, and the
 * shape comes from `findTShapes` in `src/logic/helpers.ts` — the detector the
 * deleted `techniques/pressuredTs.ts` called, read off `ctx.puzzleState`.
 *
 * The deleted body's five strategies reduce to these two, and the reduction is
 * arithmetic rather than a judgement call. `findTShapes` only reports a region
 * when crossbar + stem is every cell of the region, so its "all viable positions"
 * count over crossbar and stem is the region's viable count:
 *
 *   - Strategy 3 (`totalViablePositions === starsNeeded` → all stars) is
 *     Strategy 1 with the same set, and it could only be reached when Strategy
 *     1's pack test had already failed.
 *   - Strategy 4 (crossbar empty and stem exactly fills the quota, and the
 *     mirror) is Strategy 3 whenever the other part has no viable cell at all:
 *     with `viableCrossbar = 0`, `totalViable = viableStem`.
 *   - Strategy 5 is arm 2 above.
 *
 * So the port states the two rules once. Nothing about which cells come out
 * changes: the strategy that could fire on a given state is the one that still
 * fires, under the same conditions.
 *
 * What is not carried over: the duplicated pack test in Strategies 3 and 4 (same
 * set, same answer), and the per-strategy dedup over `forcedCells`. The region's
 * viable cells are visited once.
 *
 * Overlap, stated rather than hidden: arm 2 is G8_pressuredExclusion's test gated
 * on a T shape, and arm 1 is G13_simpleShapes' enumeration result for the same
 * region. Both run in tiers 1–2, so in the pipeline they answer first; this row
 * keeps the guide's Pressured Ts section backed by a schema.
 *
 * Tier 3, priority 24: after G23 in the idiosyncrasy block.
 */

import type { Schema, SchemaContext, SchemaApplication, ExplanationStep, SchemaDeduction } from '../types';
import type { BoardState, CellId } from '../model/types';
import { CellState } from '../model/types';
import {
  buildPackingView,
  buildViabilityIndex,
  canPackTogether,
  starCountInRegion,
} from '../helpers/packingCapacity';
import {
  pressuredCrosses,
  shapePressureExplanation,
  shapePressureStep,
  survivorsAfterStar,
} from '../helpers/shapePressure';
import type { CellClaim } from '../explanation/claims';
import { findTShapes } from '../../helpers';
import type { TShapePattern } from '../../helpers';

function isSupportedBoard(state: BoardState): boolean {
  return state.size === 10 && state.starsPerLine === 2 && state.starsPerRegion === 2;
}

function cellIdsOf(shape: TShapePattern, size: number): CellId[] {
  return shape.cells.map((cell) => cell.row * size + cell.col);
}

/**
 * The typed reasons for one T, or null when a cell cannot be justified.
 *
 * Arm 1 (all stars): the region's viable cells are exactly the stars it still
 * needs, so the region is saturated and each mark is a `unitQuota` over it.
 * Arm 2 (crosses): a star at X is one of the stars the region needs, so it must
 * still place `need - 1` among the cells that survive X. Fewer survivors than
 * that is `wouldStarve`, with the survivor list the count produced.
 */
function shapeClaims(
  regionId: number,
  need: number,
  placed: number,
  viable: CellId[],
  stars: CellId[],
  crosses: CellId[],
  size: number,
): CellClaim[] | null {
  const unit = { kind: 'region' as const, index: regionId };
  if (stars.length > 0) {
    return stars.map((cellId) => ({
      cell: cellId,
      value: 'star' as const,
      reason: { kind: 'unitQuota' as const, unit, need, cells: viable, placed },
    }));
  }

  const claims: CellClaim[] = [];
  for (const cellId of crosses) {
    const survivors = survivorsAfterStar(cellId, viable, size);
    if (survivors.length >= need - 1) return null;
    claims.push({
      cell: cellId,
      value: 'cross',
      reason: {
        kind: 'wouldStarve',
        cell: cellId,
        unit,
        needed: need - 1,
        viable: survivors,
      },
    });
  }
  return claims.length > 0 ? claims : null;
}

function buildExplanation(
  regionId: number,
  cells: CellId[],
  need: number,
  viable: CellId[],
  stars: CellId[],
  crosses: CellId[],
  size: number,
): ReturnType<typeof shapePressureExplanation> {
  const unit = { kind: 'region' as const, id: `region_${regionId}`, areaId: regionId };
  const steps: ExplanationStep[] = [];
  if (stars.length > 0) {
    steps.push(
      shapePressureStep({
        shape: 'T',
        case: 'stars',
        unit,
        regionIds: [regionId],
        remaining: need,
        candidateCells: viable,
        forced: stars,
        cells,
      }),
    );
  }
  if (crosses.length > 0) {
    steps.push(
      shapePressureStep({
        shape: 'T',
        case: 'crosses',
        unit,
        regionIds: [regionId],
        remaining: need,
        candidateCells: viable,
        survivors: crosses.length === 1
          ? survivorsAfterStar(crosses[0], viable, size).length
          : undefined,
        forced: crosses,
        cells,
      }),
    );
  }
  return shapePressureExplanation('G24_pressuredTs', steps);
}

export const G24Schema: Schema = {
  id: 'G24_pressuredTs',
  kind: 'core',
  priority: 24,
  tier: 3,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state, puzzleState } = ctx;
    if (!puzzleState) return [];
    if (!isSupportedBoard(state)) return [];

    const shapes = findTShapes(puzzleState);
    if (shapes.length === 0) return [];

    const view = buildPackingView(state);
    const viability = buildViabilityIndex(state, view);
    const applications: SchemaApplication[] = [];

    for (const shape of shapes) {
      const cells = cellIdsOf(shape, state.size);
      const need = state.starsPerRegion - starCountInRegion(view, shape.regionId);
      if (need <= 0) continue;

      const viable = viability.only(
        cells.filter((cellId) => state.cellStates[cellId] === CellState.Unknown),
      );
      if (viable.length === 0 || viable.length < need) continue;

      let stars: CellId[] = [];
      let crosses: CellId[] = [];

      if (viable.length === need && canPackTogether(view, viable)) {
        stars = [...viable].sort((left, right) => left - right);
      } else {
        crosses = pressuredCrosses(viable, viable, need, state.size, true);
      }

      if (stars.length === 0 && crosses.length === 0) continue;

      const deductions: SchemaDeduction[] = [
        {
          kind: 'area',
          areaType: 'region',
          areaId: shape.regionId,
          candidates: [...viable].sort((left, right) => left - right),
          starsRequired: need,
        },
        ...stars.map((cellId): SchemaDeduction => ({ cell: cellId, type: 'forceStar' })),
        ...crosses.map((cellId): SchemaDeduction => ({ cell: cellId, type: 'forceEmpty' })),
      ];

      const claims = shapeClaims(
        shape.regionId,
        need,
        state.starsPerRegion - need,
        viable,
        stars,
        crosses,
        state.size,
      );
      applications.push({
        ...(claims ? { claims } : {}),
        schemaId: 'G24_pressuredTs',
        params: {
          regionId: shape.regionId,
          need,
          viable,
          crossbar: shape.crossbar.map((cell) => cell.row * state.size + cell.col),
          stem: shape.stem.map((cell) => cell.row * state.size + cell.col),
          forcedStars: stars,
          forcedCrosses: crosses,
          cells,
        },
        deductions,
        explanation: buildExplanation(shape.regionId, cells, need, viable, stars, crosses, state.size),
      });
    }

    return applications;
  },
};
