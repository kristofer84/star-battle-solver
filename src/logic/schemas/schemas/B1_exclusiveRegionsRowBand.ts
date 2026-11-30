/**
 * B1 – Exclusive Regions Inside a Row Band
 * 
 * This is essentially a more concrete instantiation of A1,
 * but framed as a schema that emphasizes specific regions in the band.
 * All candidate cells within a row band belong to a small set of regions.
 * 
 * Priority: 3
 */

import type {
  Schema,
  SchemaContext,
  SchemaApplication,
  ExplanationInstance,
  ExplanationStepKind,
  DeductionType,
} from '../types';
import type { RowBand, Region } from '../model/types';
import { enumerateRowBands } from '../helpers/bandHelpers';
import {
  getRegionsIntersectingRows,
  regionFullyInsideRows,
  computeRemainingStarsInBand,
  getCandidatesInRegionAndRows,
  getRegionBandQuota,
  exactRegionBandQuota,
  allHaveKnownBandQuota,
} from '../helpers/bandHelpers';
import { idToLetter } from '../../helpers';

/**
 * Build B1 explanation with named regions
 */
function buildB1Explanation(
  band: RowBand,
  fullInside: Region[],
  otherPartial: Region[],
  target: Region,
  starsRemaining: number,
  allRegions: Region[],
  state: any,
  targetCells: number[] = []
): ExplanationInstance {
  const steps: ExplanationInstance['steps'] = [
    {
      kind: 'countStarsInBand' as ExplanationStepKind,
      entities: {
        band: {
          kind: 'rowBand',
          rows: band.rows,
        },
        starsNeeded: band.rows.length * state.starsPerLine,
        regions: allRegions.map((r) => ({
          name: idToLetter(r.id),
          regionId: r.id,
        })),
      },
    },
  ];

  if (fullInside.length > 0) {
    steps.push({
      kind: 'countRegionQuota' as ExplanationStepKind,
      entities: {
        regions: fullInside.map((r) => ({
          name: idToLetter(r.id),
          kind: 'region',
          regionId: r.id,
        })),
        totalStars: fullInside.reduce((sum, r) => sum + r.starsRequired, 0),
        note: 'fully contained regions',
      },
    });
  }

  if (otherPartial.length > 0) {
    steps.push({
      kind: 'countRegionQuota' as ExplanationStepKind,
      entities: {
        regions: otherPartial.map((r) => ({
          name: idToLetter(r.id),
          kind: 'region',
          regionId: r.id,
        })),
        note: 'known band quotas',
      },
    });
  }

  steps.push({
    kind: 'countRemainingStars' as ExplanationStepKind,
    entities: {
      remainingStars: starsRemaining,
      targetRegion: {
        name: idToLetter(target.id),
        kind: 'region',
        regionId: target.id,
      },
      // The cells the deduction marks, so the sentence can name them.
      cells: targetCells,
    },
  });

  return {
    schemaId: 'B1_exclusiveRegions_rowBand',
    steps,
  };
}

/**
 * B1 Schema implementation
 * Uses A1 logic but with enhanced explanation emphasizing named regions
 */
export const B1Schema: Schema = {
  id: 'B1_exclusiveRegions_rowBand',
  kind: 'exclusiveArea',
  priority: 3,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const applications: SchemaApplication[] = [];
    const { state } = ctx;
    const size = state.size;

    const bands = enumerateRowBands(state);

    for (const band of bands) {
      const rows = band.rows;
      const rowsStarsNeeded = rows.length * state.starsPerLine;
      const regions = getRegionsIntersectingRows(state, rows);

      // Get all regions with candidates in the band (exclusive set)
      const regionsWithCandidates = regions.filter(r => {
        const candidates = getCandidatesInRegionAndRows(r, rows, state);
        return candidates.length > 0;
      });

      // If we have a small set of regions (B1 emphasizes this)
      if (regionsWithCandidates.length > 4) {
        // B1 is most useful with small sets, but we can still apply
        continue;
      }

      const fullInside = regionsWithCandidates.filter(r => regionFullyInsideRows(r, rows, size));
      const partial = regionsWithCandidates.filter(r => !regionFullyInsideRows(r, rows, size));

      for (const target of partial) {
        const otherPartial = partial.filter(r => r !== target);

        // Every quota this argument subtracts has to be exact by counting.
        // `getRegionBandQuota` returns a lower bound from a placement search, and
        // subtracting a lower bound leaves an upper bound, which cannot support
        // "the target places exactly N".
        const otherQuotas: number[] = [];
        let everyOtherQuotaExact = true;
        for (const r of otherPartial) {
          const exact = exactRegionBandQuota(state, r, band);
          if (!exact) {
            everyOtherQuotaExact = false;
            break;
          }
          otherQuotas.push(exact.quota);
        }
        if (!everyOtherQuotaExact) continue;

        const starsForcedFullInside = fullInside.reduce(
          (sum, r) => sum + r.starsRequired,
          0
        );

        const starsForcedOtherPartial = otherQuotas.reduce((sum, quota) => sum + quota, 0);

        const starsForcedInR = starsForcedFullInside + starsForcedOtherPartial;
        const starsRemainingInR = rowsStarsNeeded - starsForcedInR;

        const candInTargetBand = getCandidatesInRegionAndRows(target, rows, state);

        if (starsRemainingInR < 0 || starsRemainingInR > candInTargetBand.length) {
          continue;
        }

        if (starsRemainingInR === 0 || starsRemainingInR === candInTargetBand.length) {
          const deductions = candInTargetBand.map(cell => ({
            cell,
            type: (starsRemainingInR === 0 ? 'forceEmpty' : 'forceStar') as DeductionType,
          }));

          const explanation = buildB1Explanation(
            band,
            fullInside,
            otherPartial,
            target,
            starsRemainingInR,
            regionsWithCandidates,
            state,
            candInTargetBand
          );

          applications.push({
            schemaId: 'B1_exclusiveRegions_rowBand',
            params: {
              rows,
              targetRegionId: target.id,
              starsInBand: starsRemainingInR,
              regionCount: regionsWithCandidates.length,
            },
            deductions,
            explanation,
          });
        }
      }
    }

    return applications;
  },
};

