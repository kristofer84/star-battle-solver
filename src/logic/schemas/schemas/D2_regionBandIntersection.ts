/**
 * D2 – Region × Row/Column Intersection
 * 
 * Determine when the only place a region can place its band stars
 * is at specific intersection cells.
 * 
 * Priority: 5
 */

import type { Schema, SchemaContext, SchemaApplication, ExplanationInstance } from '../types';
import type { Region, RowBand, ColumnBand } from '../model/types';
import { CellState } from '../model/types';
import { computeRemainingStarsInBand, enumerateBands, getRegionBandQuota } from '../helpers/bandHelpers';

/**
 * Build D2 explanation
 */
function buildD2Explanation(
  region: Region,
  band: RowBand | ColumnBand,
  candidates: number[],
  quota: number
): ExplanationInstance {
  return {
    schemaId: 'D2_regionBandIntersection',
    steps: [
      {
        kind: 'countRegionQuota',
        entities: {
          region: { kind: 'region', regionId: region.id },
          band: band.type === 'rowBand'
            ? { kind: 'rowBand', rows: band.rows }
            : { kind: 'colBand', cols: band.cols },
          quota,
        },
      },
      {
        kind: 'countRemainingStars',
        entities: {
          // Stated as the conclusion it is: this region must spend its stars on
          // exactly these cells, so they are stars.
          targetRegion: { kind: 'region', regionId: region.id },
          remainingStars: quota,
          cells: candidates,
        },
      },
    ],
  };
}

/**
 * D2 Schema implementation
 */
export const D2Schema: Schema = {
  id: 'D2_regionBandIntersection',
  kind: 'mixed',
  priority: 5,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const applications: SchemaApplication[] = [];
    const { state } = ctx;
    const bands = enumerateBands(state);

    const starsInRegion = new Map<number, number>();
    for (const region of state.regions) {
      starsInRegion.set(
        region.id,
        region.cells.filter(c => state.cellStates[c] === CellState.Star).length,
      );
    }

    // For each region and band
    for (const region of state.regions) {
      const remainingInRegion = region.starsRequired - (starsInRegion.get(region.id) ?? 0);
      if (remainingInRegion <= 0) continue;

      for (const band of bands) {
        const inBandSet = new Set(
          band.type === 'rowBand' ? band.rows : band.cols,
        );
        const inBand = band.type === 'rowBand'
          ? region.cells.filter(cellId => inBandSet.has(Math.floor(cellId / state.size)))
          : region.cells.filter(cellId => inBandSet.has(cellId % state.size));

        // Cheap rejections before the quota search.
        //
        // The rule fires only when `candidates.length === quota - starsInBand`,
        // and that difference lies between two bounds that need no search:
        //
        //   lower = max(0, remainingInRegion - candidatesOutside)   (the region
        //           can only place `candidatesOutside` stars outside the band)
        //   upper = min(remainingInRegion, remainingInBand)         (the band
        //           has only `remainingInBand` stars left to give)
        //
        // So a region with no candidate in the band, or with a candidate count
        // outside [lower, upper], can never fire and never needs the quota. All
        // of it is O(region), while `getRegionBandQuota` is a backtracking
        // search per region and band (10 x 20 pairs on a 10x10). Counted on the
        // example board at one position: 1100 quota calls and 422 ms for this
        // schema before the pre-check, 190 calls and 64 ms after, same
        // applications.
        const remainingInBand = computeRemainingStarsInBand(band, state);
        if (remainingInBand <= 0) continue;

        const candidates = inBand.filter(c => state.cellStates[c] === CellState.Unknown);
        if (candidates.length === 0) continue;

        let candidatesOutside = 0;
        for (const cellId of region.cells) {
          if (state.cellStates[cellId] !== CellState.Unknown) continue;
          const inside = band.type === 'rowBand'
            ? inBandSet.has(Math.floor(cellId / state.size))
            : inBandSet.has(cellId % state.size);
          if (!inside) candidatesOutside += 1;
        }

        const lower = Math.max(0, remainingInRegion - candidatesOutside);
        const upper = Math.min(remainingInRegion, remainingInBand);
        if (candidates.length < lower || candidates.length > upper) continue;

        // Count stars already placed in band
        const starsInBand = inBand.filter(c => state.cellStates[c] === CellState.Star).length;

        const q = await getRegionBandQuota(region, band, state);
        // Remaining stars needed = total quota - already placed
        const remainingStarsNeeded = q - starsInBand;

        // Case 1: Exact match - candidate count equals remaining stars needed
        // All remaining candidates must be stars
        if (candidates.length === remainingStarsNeeded && remainingStarsNeeded > 0) {
          const deductions = candidates.map(c => ({ cell: c, type: 'forceStar' as const }));

          applications.push({
            schemaId: 'D2_regionBandIntersection',
            params: {
              regionId: region.id,
              band: band.type === 'rowBand' ? band.rows : band.cols,
              bandType: band.type,
              quota: q,
            },
            deductions,
            explanation: buildD2Explanation(region, band, candidates, q),
          });
        }
      }
    }

    return applications;
  },
};

