/**
 * D2 – Region × Row/Column Intersection
 * 
 * Determine when the only place a region can place its band stars
 * is at specific intersection cells.
 *
 * The rule states one thing: this region's remaining stars all have to be placed
 * inside this band, and it has exactly as many candidate cells there as stars
 * left, so every one of those cells is a star. That is the `confinement` reason
 * (`explanation/claims.ts`), and its budget has to be exact, which is why the
 * gate is `exactRegionBandQuota` with the reason `confined` — counting, not the
 * placement search.
 *
 * The old body took its quota from `getRegionBandQuota`, which returns a *lower
 * bound*. A lower bound is still enough to prove the stars (if a region must
 * place at least k stars among k candidates, all k are stars), but no reason
 * shape can state it: `confinement` asserts that everything the region can still
 * place sits in the band, and that is false as soon as the region has a
 * candidate outside it. Those positions are declined rather than described with
 * a sentence the numbers do not support.
 * 
 * Priority: 5
 */

import type { Schema, SchemaContext, SchemaApplication, ExplanationInstance } from '../types';
import type { Region, RowBand, ColumnBand } from '../model/types';
import { getAllCellsOfRegionInBand, enumerateBands, exactRegionBandQuota, getCellsOfRegionInBand } from '../helpers/bandHelpers';
import { countStarsInUnit, remainingStarsInUnit } from '../helpers/units';
import { buildBandBudget } from '../explanation/claims';
import type { Band, CellClaim } from '../explanation/claims';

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

function toClaimBand(band: RowBand | ColumnBand): Band {
  return band.type === 'rowBand'
    ? { kind: 'rowBand', indices: band.rows }
    : { kind: 'colBand', indices: band.cols };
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

    // For each region and band
    for (const region of state.regions) {
      if (remainingStarsInUnit(state, region) <= 0) continue;

      for (const band of bands) {
        // Counting has to settle this region's in-band quota, and it has to say
        // that the region's stars are all in this band. `confined` is exactly
        // "no candidate of the region lies outside the band".
        const exact = exactRegionBandQuota(state, region, band);
        if (!exact || exact.reason !== 'confined') continue;

        const candidates = getCellsOfRegionInBand(region, band, state);
        if (candidates.length === 0) continue;

        const starsInBand = countStarsInUnit(state, getAllCellsOfRegionInBand(region, band, state));
        const remainingStarsNeeded = exact.quota - starsInBand;
        if (remainingStarsNeeded <= 0) continue;

        // Every candidate the region has left is in this band, so the candidate
        // count is the region's whole remaining set.
        if (candidates.length !== remainingStarsNeeded) continue;

        const built = buildBandBudget(
          state,
          toClaimBand(band),
          [region],
          state.starsPerLine,
          remainingStarsNeeded,
        );
        if ('error' in built) continue;

        const claims: CellClaim[] = candidates.map((cellId) => ({
          cell: cellId,
          value: 'star',
          reason: {
            kind: 'confinement',
            budget: built.budget,
            region: region.id,
            cells: candidates,
          },
        }));

        applications.push({
          claims,
          schemaId: 'D2_regionBandIntersection',
          params: {
            regionId: region.id,
            band: band.type === 'rowBand' ? band.rows : band.cols,
            bandType: band.type,
            quota: exact.quota,
          },
          deductions: candidates.map((cell) => ({ cell, type: 'forceStar' as const })),
          explanation: buildD2Explanation(region, band, candidates, exact.quota),
        });
      }
    }

    return applications;
  },
};
