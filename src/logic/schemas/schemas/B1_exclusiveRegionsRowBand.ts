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
import { CellState } from '../model/types';
import { countStarsInUnit } from '../helpers/units';
import { enumerateRowBands } from '../helpers/bandHelpers';
import {
  getRegionsIntersectingRows,
  regionFullyInsideRows,
  computeRemainingStarsInBand,
  getCandidatesInRegionAndRows,
  getRegionBandQuota,
  exactRegionBandQuota,
  getAllCellsOfRegionInBand,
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
          kind: 'rowBand',
          rows: band.rows,
        },
        starsNeeded: band.rows.length * state.starsPerLine - remaining.starsAlreadyInBand,
        alreadyPlaced: remaining.starsAlreadyInBand,
        isRemaining: true,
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

      // Every region that reaches into the band takes part in the accounting,
      // including ones whose cells here are already decided. A region with a star
      // in the band and no empty cell left used to be filtered out, so the star it
      // already placed was never subtracted and the band looked emptier than it
      // is: a row with one star in it was then argued to need two more.
      const regionsInBand = regions;
      const regionsWithCandidates = regionsInBand.filter(
        (r) => getCandidatesInRegionAndRows(r, rows, state).length > 0,
      );
      if (regionsWithCandidates.length > 4) continue;

      // Stars already placed in the band, and the ones still missing there.
      const rowCells = new Set<number>();
      for (const row of rows) {
        for (let col = 0; col < size; col += 1) rowCells.add(row * size + col);
      }
      let starsAlreadyInBand = 0;
      for (const cellId of rowCells) {
        if (state.cellStates[cellId] === CellState.Star) starsAlreadyInBand += 1;
      }
      const starsStillNeededInBand = rowsStarsNeeded - starsAlreadyInBand;
      if (starsStillNeededInBand <= 0) continue;

      // Remaining stars per region, in the band, exact by counting.
      const remainingInBand = new Map<number, number>();
      let everyRegionExact = true;
      for (const region of regionsInBand) {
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

      const fullInside = regionsInBand.filter(r => regionFullyInsideRows(r, rows, size));
      const partial = regionsWithCandidates.filter(r => !regionFullyInsideRows(r, rows, size));

      for (const target of partial) {
        const otherPartial = partial.filter(r => r !== target);

        // Remaining stars the other regions must still place here. Exact by the
        // counting above, so subtracting them leaves an exact figure for the
        // target rather than an upper bound.
        const starsStillNeededByFullInside = fullInside.reduce(
          (sum, r) => sum + (remainingInBand.get(r.id) ?? 0),
          0,
        );
        const starsStillNeededByOtherPartial = otherPartial.reduce(
          (sum, r) => sum + (remainingInBand.get(r.id) ?? 0),
          0,
        );
        const starsRemainingInR =
          starsStillNeededInBand - starsStillNeededByFullInside - starsStillNeededByOtherPartial;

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
            candInTargetBand,
            { bandStars: rowsStarsNeeded, starsAlreadyInBand, byRegion: remainingInBand }
          );

          applications.push({
            schemaId: 'B1_exclusiveRegions_rowBand',
            params: {
              rows,
              targetRegionId: target.id,
              starsInBand: starsRemainingInR,
              regionCount: regionsWithCandidates.length,
              starsAlreadyInBand,
              bandStars: rowsStarsNeeded,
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

