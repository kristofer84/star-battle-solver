/**
 * B4 – Exclusive Columns Inside a Region
 * 
 * Symmetric to B3 but with columns.
 * 
 * Priority: 3
 */

import type { Schema, SchemaContext, SchemaApplication } from '../types';
import { getCandidatesInRegionAndCols } from '../helpers/bandHelpers';
import { getStarsRemainingInGroup, getCandidatesInGroup } from '../helpers/groupHelpers';
import type { CellClaim } from '../explanation/claims';


/**
 * B4 Schema implementation
 */
export const B4Schema: Schema = {
  id: 'B4_exclusiveCols_region',
  kind: 'exclusiveArea',
  priority: 3,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const applications: SchemaApplication[] = [];
    const { state } = ctx;

    // For each region
    for (const region of state.regions) {
      const candidates = getCandidatesInGroup(
        {
          kind: 'region',
          id: `region_${region.id}`,
          cells: region.cells,
          starsRequired: region.starsRequired,
        },
        state
      );

      if (candidates.length === 0) continue;

      // Find which columns contain candidate cells
      const colsWithCandidates = new Set<number>();
      for (const cellId of candidates) {
        const col = cellId % state.size;
        colsWithCandidates.add(col);
      }

      const cols = Array.from(colsWithCandidates).sort((a, b) => a - b);

      // If we have a small set of columns (B4 emphasizes this)
      if (cols.length > 4) {
        continue;
      }

      const remainingStars = getStarsRemainingInGroup(
        {
          kind: 'region',
          id: `region_${region.id}`,
          cells: region.cells,
          starsRequired: region.starsRequired,
        },
        state
      );

      if (remainingStars <= 0) continue;

      // For each column, count candidates
      const colCandidates = new Map<number, number[]>();
      for (const col of cols) {
        const colCands = getCandidatesInRegionAndCols(region, [col], state);
        colCandidates.set(col, colCands);
      }

      // If total candidates across columns equals remaining stars, all must be stars
      const totalCandidates = Array.from(colCandidates.values()).reduce(
        (sum, cands) => sum + cands.length,
        0
      );

      if (totalCandidates === remainingStars) {
        const allCandidates = Array.from(colCandidates.values()).flat();
        const deductions = allCandidates.map(cell => ({
          cell,
          type: 'forceStar' as const,
        }));

        const quotas = new Map<number, number>();
        for (const [col, cands] of colCandidates.entries()) {
          quotas.set(col, cands.length);
        }

        // A region whose candidates are exactly the stars it still needs: every
        // one of them is a star. The legacy explanation split this over two
        // steps (count the region's quota, then fix it per col); the fact
        // is one unit quota, stated once with the numbers the gate used.
        const claims: CellClaim[] = allCandidates.map((cell) => ({
          cell,
          value: 'star' as const,
          reason: {
            kind: 'unitQuota' as const,
            unit: { kind: 'region' as const, index: region.id },
            need: remainingStars,
            cells: allCandidates,
            placed: region.starsRequired - remainingStars,
          },
        }));

        applications.push({
          schemaId: 'B4_exclusiveCols_region',
          params: {
            regionId: region.id,
            cols,
            quotas: Object.fromEntries(quotas),
          },
          deductions,
          claims,
        });
      }
    }

    return applications;
  },
};

