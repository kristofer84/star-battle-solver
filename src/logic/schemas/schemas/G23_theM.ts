/**
 * G23 – The M
 *
 * An M-shaped region has two peaks with a valley between them, so its cells sit
 * close enough that a star in one place can rule out almost all of the others.
 * Two conclusions follow, and they are the two arms the deleted
 * `techniques/theM.ts` had:
 *
 *   1. need == viable cells, and those cells fit together → every one of them is
 *      a star. The old body asked `canPlaceAllStarsSimultaneously`; that is
 *      `canPackTogether` over the same cells, and it is needed, because a set of
 *      cells that all need stars can still be impossible when two of them touch.
 *   2. a star at X leaves the region fewer cells than the stars it would still
 *      need (`need − 1` when X is in the region) → X is a cross.
 *
 * The count lives in `helpers/shapePressure.ts`, shared with G22 and G24. The
 * shape comes from `findMShapes` in `src/logic/helpers.ts`, the same detector the
 * technique used, read off `ctx.puzzleState` (the schema board model has no
 * shape index, and a second M detector would be a second definition of "M").
 *
 * What is not carried over:
 *
 *   - Strategy 3 of the old body ("stars must be in the peaks"): it tested the
 *     valley cell for the same count Strategy 2 already tested for every viable
 *     cell, with a weaker legality test (`isValidStarPlacement` rather than
 *     viability). Every cell it could conclude is concluded by arm 2, and the
 *     weaker test could only add cells that a row, column or region quota has
 *     already ruled out, i.e. crosses that another rule owns. Dropped rather
 *     than kept as a second path to the same mark.
 *   - The dedup `Set` and the two passes over the same list: arm 2 visits each
 *     viable cell once.
 *   - `canPlaceAllStarsSimultaneously` as a filter on the cross arm. The old body
 *     never called it there; and `verifyAndBuildSchemaHint` runs `countSolutions`
 *     on whatever mark comes out, so the second question is asked where it
 *     belongs.
 *
 * Overlap with G8 and G13, stated rather than hidden: a cross from arm 2 is also
 * a G8_pressuredExclusion cross (G8 tests every region as a witness for every
 * hypothetical star, and this is that test gated on an M), and a star from arm 1
 * is what G13_simpleShapes concludes by enumerating the same region's
 * placements. Both of those run in tiers 1–2, so in the pipeline they answer
 * first. This row is the shape-gated statement of the guide's rule, so the
 * guide's The M section is backed by a schema and the rule survives any future
 * narrowing of G8 or G13.
 *
 * Tier 3, priority 23: after G22 in the idiosyncrasy block.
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
import { findMShapes } from '../../helpers';
import type { MShapePattern } from '../../helpers';

function isSupportedBoard(state: BoardState): boolean {
  return state.size === 10 && state.starsPerLine === 2 && state.starsPerRegion === 2;
}

function cellIdsOf(shape: MShapePattern, size: number): CellId[] {
  return shape.cells.map((cell) => cell.row * size + cell.col);
}

/**
 * The typed reasons for one M, or null when a cell cannot be justified.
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
        shape: 'M',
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
        shape: 'M',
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
  return shapePressureExplanation('G23_theM', steps);
}

export const G23Schema: Schema = {
  id: 'G23_theM',
  kind: 'core',
  priority: 23,
  tier: 3,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state, puzzleState } = ctx;
    if (!puzzleState) return [];
    if (!isSupportedBoard(state)) return [];

    const shapes = findMShapes(puzzleState);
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

      if (viable.length === need) {
        // The old body returned here whether or not the cells pack: a failing
        // pack falls through to the cross arm instead of concluding stars.
        if (canPackTogether(view, viable)) stars = [...viable].sort((left, right) => left - right);
        else crosses = pressuredCrosses(viable, viable, need, state.size, true);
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
        schemaId: 'G23_theM',
        params: {
          regionId: shape.regionId,
          need,
          viable,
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
