/**
 * A1 – Row-Band vs Regions Star-Budget Squeeze
 * 
 * Given a band of rows, consider regions that intersect it.
 * Some regions are fully inside, some are partial.
 * By counting stars already committed, deduce how many stars
 * a specific partial region must place in the band.
 * 
 * Priority: 2 (after E1)
 */

import type { Schema, SchemaContext, SchemaApplication, ExplanationInstance, ExplanationStepKind, DeductionType } from '../types';
import type { RowBand, Region } from '../model/types';
import { enumerateRowBands } from '../helpers/bandHelpers';
import {
  getRegionBandQuota,
} from '../helpers/bandHelpers';
import { MAX_CANDIDATES_FOR_QUOTA, MAX_TIME_MS, MAX_QUOTA_CALLS, type RegionBandInfo, type BaseRegionBandInfo } from '../helpers/bandBudgetTypes';
import { CellState } from '../model/types';

type QuotaReason = 'singleCandidate' | 'allCandidatesInBand' | 'allGlobalCandidatesForced' | 'computed';

function getQuotaReason(info: BaseRegionBandInfo): QuotaReason {
  if (info.candidatesInBandCount === 1 && info.quota > info.starsInBand) return 'singleCandidate';
  if (info.candidatesInBandCount === info.allCandidatesCount) return 'allCandidatesInBand';
  if (info.remainingInRegion === info.allCandidatesCount) return 'allGlobalCandidatesForced';
  return 'computed';
}

function buildA1Explanation(
  band: RowBand,
  fullInside: Region[],
  otherPartialInfos: BaseRegionBandInfo[],
  target: Region,
  starsRemaining: number,
  starsPerLine: number,
): ExplanationInstance {
  const steps: ExplanationInstance['steps'] = [
    {
      kind: 'countStarsInBand' as ExplanationStepKind,
      entities: {
        band: { kind: 'rowBand', rows: band.rows },
        starsNeeded: band.rows.length * starsPerLine,
      },
    },
  ];

  if (fullInside.length > 0) {
    steps.push({
      kind: 'countRegionQuota' as ExplanationStepKind,
      entities: {
        regions: fullInside.map(r => ({ kind: 'region', regionId: r.id })),
        totalStars: fullInside.reduce((sum, r) => sum + r.starsRequired, 0),
      },
    });
  }

  for (const info of otherPartialInfos) {
    // A region that puts no stars in the band adds nothing to the sum; saying so
    // makes the reader check arithmetic that is not part of the argument.
    if (info.quota === 0 && info.starsInBand === 0) continue;
    steps.push({
      kind: 'partialRegionBandQuota' as ExplanationStepKind,
      entities: {
        regionId: info.region.id,
        quota: info.quota,
        starsInBand: info.starsInBand,
        quotaReason: getQuotaReason(info),
        // `computed` comes from getRegionBandQuota, which returns a lower bound,
        // not an exact count. The rendered sentence has to say "at least" or the
        // stated numbers over-claim what the argument proved.
        quotaIsLowerBound: getQuotaReason(info) === 'computed',
      },
    });
  }

  steps.push({
    kind: 'countRemainingStars' as ExplanationStepKind,
    entities: {
      remainingStars: starsRemaining,
      targetRegion: { kind: 'region', regionId: target.id },
    },
  });

  return { schemaId: 'A1_rowBand_regionBudget', steps };
}

/**
 * A1 Schema implementation
 */
export const A1Schema: Schema = {
  id: 'A1_rowBand_regionBudget',
  kind: 'bandBudget',
  priority: 2,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const startTime = performance.now();
    const applications: SchemaApplication[] = [];
    const { state } = ctx;
    const size = state.size;

    // Performance budget: limit processing time to prevent UI freezing
    let quotaCallCount = 0;

    // Enumerate all row bands
    const bands = enumerateRowBands(state);

    let bandIndex = 0;
    for (const band of bands) {
      // Early exit if we've exceeded time budget
      if (performance.now() - startTime > MAX_TIME_MS) {
        console.warn('Time budget exceeded');
        break;
      }
      
      // Early exit if we've hit quota call limit
      if (quotaCallCount >= MAX_QUOTA_CALLS) {
        console.warn('Quota call limit reached');
        break;
      }
      const rows = band.rows;
      const rowsStarsNeeded = rows.length * state.starsPerLine;
      const startRow = rows[0];
      const endRow = rows[rows.length - 1];

      type A1RegionBandInfo = RegionBandInfo<{ quotaKnown: boolean }>;

      function getCandidateCellsInBand(region: Region): number[] {
        const result: number[] = [];
        for (const cellId of region.cells) {
          const row = Math.floor(cellId / size);
          if (row < startRow || row > endRow) continue;
          if (state.cellStates[cellId] === CellState.Unknown) {
            result.push(cellId);
          }
        }
        return result;
      }

      // Early exit check before expensive region processing
      if (performance.now() - startTime > MAX_TIME_MS) {
        console.warn('Band processing timed out');
        break;
      }
      
      // Compute intersecting regions and per-region stats in one pass.
      const regionInfos: A1RegionBandInfo[] = [];
      for (const region of state.regions) {
        // Check time budget during region processing
        if (performance.now() - startTime > MAX_TIME_MS) {
          console.warn('Region processing timed out');
          break;
        }
        let anyInBand = false;
        let allInBand = true;
        let starsInBand = 0;
        let candidatesInBandCount = 0;
        let starsInRegion = 0;
        let allCandidatesCount = 0;

        for (const cellId of region.cells) {
          const cellState = state.cellStates[cellId];
          if (cellState === CellState.Star) {
            starsInRegion += 1;
          } else if (cellState === CellState.Unknown) {
            allCandidatesCount += 1;
          }

          const row = Math.floor(cellId / size);
          const inBand = row >= startRow && row <= endRow;
          if (inBand) {
            anyInBand = true;
            if (cellState === CellState.Star) {
              starsInBand += 1;
            } else if (cellState === CellState.Unknown) {
              candidatesInBandCount += 1;
            }
          } else {
            allInBand = false;
          }
        }

        if (!anyInBand) {
          continue;
        }

        const remainingInRegion = region.starsRequired - starsInRegion;
        const isFullInside = allInBand;

        // Determine whether this region's band quota is "known" without doing any heavy work.
        // Only fall back to `getRegionBandQuota` when it has a chance to return something
        // stronger than the trivial lower bound (stars already in the band).
        let quota = starsInBand;
        let quotaKnown = false;

        if (isFullInside) {
          quota = region.starsRequired;
          quotaKnown = true;
        } else if (remainingInRegion <= 0) {
          quota = starsInBand;
          quotaKnown = true;
        } else if (candidatesInBandCount === allCandidatesCount) {
          quota = starsInBand + remainingInRegion;
          quotaKnown = true;
        } else if (remainingInRegion === allCandidatesCount) {
          // All remaining candidates globally must be stars — region fully committed.
          // In-band contribution is exactly candidatesInBandCount (no call needed).
          quota = starsInBand + candidatesInBandCount;
          quotaKnown = true;
        } else {
          // `getRegionBandQuota` bails out when the region has too many candidates; in that
          // situation, calling it is pure overhead.
          if (allCandidatesCount <= MAX_CANDIDATES_FOR_QUOTA) {
            // Limit number of expensive quota calls to prevent locking
            if (quotaCallCount >= MAX_QUOTA_CALLS) {
              // Skip this quota call to prevent excessive computation
              quotaKnown = false;
            } else {
              quotaCallCount++;
              quota = await getRegionBandQuota(region, band, state);
              quotaKnown = quota > starsInBand;
              
              // Check time after expensive quota call
              if (performance.now() - startTime > MAX_TIME_MS) {
                console.warn('Quota call timed out');
                break;
              }
            }
          }
        }

        regionInfos.push({
          region,
          isFullInside,
          starsInBand,
          candidatesInBandCount,
          allCandidatesCount,
          starsInRegion,
          remainingInRegion,
          quota,
          quotaKnown,
        });
      }

      const fullInsideInfos = regionInfos.filter(info => info.isFullInside);
      const partialInfos = regionInfos.filter(info => !info.isFullInside);
      if (partialInfos.length === 0) {
        continue;
      }

      const fullInside = fullInsideInfos.map(info => info.region);
      const starsForcedFullInside = fullInsideInfos.reduce(
        (sum, info) => sum + info.region.starsRequired,
        0
      );

      // Pass 0: direct forced-star deductions.
      // A partial region with exactly 1 band candidate whose minimum contribution is 1
      // must use that candidate as a star — independent of other regions' quotas.
      for (const info of partialInfos) {
        if (!info.quotaKnown) continue;
        if (info.candidatesInBandCount !== 1) continue;
        const moreNeededInBand = info.quota - info.starsInBand;
        if (moreNeededInBand !== 1) continue;
        if (info.remainingInRegion === 0) continue;
        if (performance.now() - startTime > MAX_TIME_MS) break;

        const candInTargetBand = getCandidateCellsInBand(info.region);
        if (candInTargetBand.length === 0) continue;

        const otherPartialInfosForExpl = partialInfos.filter(i => i.region !== info.region);
        // Same rule as the bounded path below: a lower-bound quota cannot be
        // subtracted from an exact band figure without leaving an over-claim.
        if (otherPartialInfosForExpl.some((other) => getQuotaReason(other) === 'computed')) continue;
        applications.push({
          schemaId: 'A1_rowBand_regionBudget',
          params: { rows, targetRegionId: info.region.id, starsInBand: moreNeededInBand },
          deductions: candInTargetBand.map(cell => ({ cell, type: 'forceStar' as DeductionType })),
          explanation: buildA1Explanation(band, fullInside, otherPartialInfosForExpl, info.region, moreNeededInBand, state.starsPerLine),
        });
      }

      const unknownPartialInfos = partialInfos.filter(info => {
        const region = info.region;
        const starsInBand = info.starsInBand;
        const remainingStars = region.starsRequired - info.starsInRegion;
        const isKnown =
          remainingStars === 0 ||
          info.candidatesInBandCount === info.allCandidatesCount ||
          info.quota === region.starsRequired ||
          info.quota > starsInBand;
        return !isKnown;
      });

      // If 2+ partial regions have unknown quotas, no target can satisfy the
      // "all other partial quotas are known" precondition.
      if (unknownPartialInfos.length > 1) {
        continue;
      }

      const allPartialHaveKnownQuotas = unknownPartialInfos.length === 0;
      const totalPartialQuota = allPartialHaveKnownQuotas
        ? partialInfos.reduce((sum, info) => sum + info.quota, 0)
        : 0;

      const targets = allPartialHaveKnownQuotas ? partialInfos : unknownPartialInfos;

      // Check time before target processing
      if (performance.now() - startTime > MAX_TIME_MS) {
        console.warn('Target processing timed out before targets');
        break;
      }

      // For each valid target partial region
      for (const targetInfo of targets) {
        // Check time during target processing
        if (performance.now() - startTime > MAX_TIME_MS) {
          console.warn('Target processing timed out');
          break;
        }
        const target = targetInfo.region;
        const otherPartialInfos = partialInfos.filter(info => info.region !== target);

        // Every quota this argument subtracts has to be exact. `computed` comes
        // from getRegionBandQuota, which returns a lower bound: subtracting a
        // lower bound leaves an upper bound, so "the target places exactly N"
        // would over-claim. The reader cannot reproduce the sum either, and a
        // reader who asks "what if that region placed two instead of one" is
        // right to. Refuse the case rather than explain a number that is only
        // an upper bound.
        const everyOtherQuotaExact = otherPartialInfos.every(
          (info) => getQuotaReason(info) !== 'computed'
        );
        if (!everyOtherQuotaExact) continue;

        const starsForcedOtherPartial = allPartialHaveKnownQuotas
          ? (totalPartialQuota - targetInfo.quota)
          : partialInfos.reduce((sum, info) => (info.region === target ? sum : sum + info.quota), 0);

        const starsForcedInR = starsForcedFullInside + starsForcedOtherPartial;
        const starsRemainingInR = rowsStarsNeeded - starsForcedInR;

        // Get candidates in target region within band
        const candInTargetBand = getCandidateCellsInBand(target);
        if (candInTargetBand.length === 0) continue;

        const remainingInTarget = targetInfo.remainingInRegion;
        if (remainingInTarget === 0) continue;

        // Soundness guard: starsRemainingInR is an upper bound when other quotas
        // are lower bounds. Skip if it implies more new stars than the target can
        // hold — otherwise the schema emits forceStar over-quota deductions whose
        // narrative ("E must place 3 stars") is impossible by region capacity.
        if (starsRemainingInR - targetInfo.starsInBand > remainingInTarget) continue;

        // Check if we can make a deduction
        if (starsRemainingInR < 0 || starsRemainingInR > candInTargetBand.length) {
          continue;
        }

        if (starsRemainingInR === 0 || starsRemainingInR === candInTargetBand.length) {
          const deductions = candInTargetBand.map(cell => ({
            cell,
            type: (starsRemainingInR === 0 ? 'forceEmpty' : 'forceStar') as DeductionType,
          }));

          const explanation = buildA1Explanation(
            band,
            fullInside,
            otherPartialInfos,
            target,
            starsRemainingInR,
            state.starsPerLine,
          );

          applications.push({
            schemaId: 'A1_rowBand_regionBudget',
            params: {
              rows,
              targetRegionId: target.id,
              starsInBand: starsRemainingInR,
            },
            deductions,
            explanation,
          });
        }
      }
      bandIndex++;
    }

    return applications;
  },
};

