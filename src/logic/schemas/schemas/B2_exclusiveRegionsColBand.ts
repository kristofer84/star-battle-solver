/**
 * B2 – Exclusive Regions Inside a Column Band
 * 
 * Symmetric to B1 but with columns.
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
import type { ColumnBand, Region } from '../model/types';
import { CellState } from '../model/types';
import { countStarsInUnit } from '../helpers/units';
import { enumerateColumnBands } from '../helpers/bandHelpers';
import {
  getRegionsIntersectingCols,
  regionFullyInsideCols,
  computeRemainingStarsInBand,
  getCandidatesInRegionAndCols,
  getRegionBandQuota,
  exactRegionBandQuota,
  getAllCellsOfRegionInBand,
  allHaveKnownBandQuota,
} from '../helpers/bandHelpers';
import { idToLetter } from '../../helpers';

/**
 * Build B2 explanation with named regions (symmetric to B1)
 */
function buildB2Explanation(
  band: ColumnBand,
  fullInside: Region[],
  otherPartial: Region[],
  target: Region,
  starsRemaining: number,
  allRegions: Region[],
  state: any,
  targetCells: number[] = [],
  remaining: { bandStars: number; starsAlreadyInBand: number; byRegion: Map<number, number> } = {
    bandStars: 0,
    starsAlreadyInBand: 0,
    byRegion: new Map(),
  }
): ExplanationInstance {
  const steps: ExplanationInstance['steps'] = [
    {
      kind: 'countStarsInBand' as ExplanationStepKind,
      entities: {
        band: {
          kind: 'colBand',
          cols: band.cols,
        },
        starsNeeded: band.cols.length * state.starsPerLine - remaining.starsAlreadyInBand,
        alreadyPlaced: remaining.starsAlreadyInBand,
        isRemaining: true,
        note: 'Regions A, B, C, D cover the band',
        regions: allRegions.map((r, i) => ({
          name: idToLetter(i),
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
        totalStars: fullInside.reduce((sum, r) => sum + (remaining.byRegion.get(r.id) ?? 0), 0),
        isRemaining: true,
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
      cells: targetCells,
    },
  });

  return {
    schemaId: 'B2_exclusiveRegions_colBand',
    steps,
  };
}

/**
 * B2 Schema implementation
 */
export const B2Schema: Schema = {
  id: 'B2_exclusiveRegions_colBand',
  kind: 'exclusiveArea',
  priority: 3,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const applications: SchemaApplication[] = [];
    const { state } = ctx;
    const size = state.size;

    const bands = enumerateColumnBands(state);

    for (const band of bands) {
      const cols = band.cols;
      const colsStarsNeeded = cols.length * state.starsPerLine;
      const regions = getRegionsIntersectingCols(state, cols);

      // Every region reaching into the band takes part in the accounting,
      // including ones whose cells here are decided: a star already placed in the
      // band must be subtracted, or the band looks emptier than it is.
      const regionsWithCandidates = regions.filter(
        (r) => getCandidatesInRegionAndCols(r, cols, state).length > 0,
      );
      if (regionsWithCandidates.length > 4) continue;

      const colCells = new Set<number>();
      for (const col of cols) {
        for (let row = 0; row < size; row += 1) colCells.add(row * size + col);
      }
      let starsAlreadyInBand = 0;
      for (const cellId of colCells) {
        if (state.cellStates[cellId] === CellState.Star) starsAlreadyInBand += 1;
      }
      const starsStillNeededInBand = colsStarsNeeded - starsAlreadyInBand;
      if (starsStillNeededInBand <= 0) continue;

      const remainingInBand = new Map<number, number>();
      let everyRegionExact = true;
      for (const region of regions) {
        const exact = exactRegionBandQuota(state, region, band);
        if (!exact) {
          everyRegionExact = false;
          break;
        }
        const cellsInBand = getAllCellsOfRegionInBand(region, band, state);
        const starsInBand = countStarsInUnit(state, cellsInBand);
        remainingInBand.set(region.id, exact.quota - starsInBand);
      }
      if (!everyRegionExact) continue;

      const fullInside = regions.filter((r) => regionFullyInsideCols(r, cols, size));
      const partial = regionsWithCandidates.filter((r) => !regionFullyInsideCols(r, cols, size));

      for (const target of partial) {
        const otherPartial = partial.filter(r => r !== target);

        const starsStillNeededByFullInside = fullInside.reduce(
          (sum, r) => sum + (remainingInBand.get(r.id) ?? 0),
          0,
        );
        const starsStillNeededByOtherPartial = otherPartial.reduce(
          (sum, r) => sum + (remainingInBand.get(r.id) ?? 0),
          0,
        );
        const starsRemainingInC =
          starsStillNeededInBand - starsStillNeededByFullInside - starsStillNeededByOtherPartial;

        const candInTargetBand = getCandidatesInRegionAndCols(target, cols, state);

        if (starsRemainingInC < 0 || starsRemainingInC > candInTargetBand.length) {
          continue;
        }

        if (starsRemainingInC === 0 || starsRemainingInC === candInTargetBand.length) {
          const deductions = candInTargetBand.map(cell => ({
            cell,
            type: (starsRemainingInC === 0 ? 'forceEmpty' : 'forceStar') as DeductionType,
          }));

          const explanation = buildB2Explanation(
            band,
            fullInside,
            otherPartial,
            target,
            starsRemainingInC,
            regionsWithCandidates,
            state,
            candInTargetBand,
            { bandStars: colsStarsNeeded, starsAlreadyInBand, byRegion: remainingInBand }
          );

          applications.push({
            schemaId: 'B2_exclusiveRegions_colBand',
            params: {
              cols,
              targetRegionId: target.id,
              starsInBand: starsRemainingInC,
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

