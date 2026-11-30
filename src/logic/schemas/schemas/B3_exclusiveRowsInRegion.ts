/**
 * B3 – Exclusive Rows Inside a Region
 * 
 * Within a region, all candidate cells lie in a small set of rows.
 * Some rows are fully dedicated to the region for stars.
 * By counting required stars and existing placements,
 * deduce how many stars must go into each row.
 * 
 * Priority: 3
 */

import type { Schema, SchemaContext, SchemaApplication } from '../types';
import { getCandidatesInRegionAndRows } from '../helpers/bandHelpers';
import { getStarsRemainingInGroup, getCandidatesInGroup } from '../helpers/groupHelpers';
import type { CellClaim } from '../explanation/claims';
import { CellState } from '../model/types';


/**
 * B3 Schema implementation
 */
export const B3Schema: Schema = {
  id: 'B3_exclusiveRows_region',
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

      // Find which rows contain candidate cells
      const rowsWithCandidates = new Set<number>();
      for (const cellId of candidates) {
        const row = Math.floor(cellId / state.size);
        rowsWithCandidates.add(row);
      }

      const rows = Array.from(rowsWithCandidates).sort((a, b) => a - b);

      // If we have a small set of rows (B3 emphasizes this)
      if (rows.length > 4) {
        continue; // B3 is most useful with small sets
      }

      // Check if we can deduce star quotas per row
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

      // For each row, count candidates
      const rowCandidates = new Map<number, number[]>();
      for (const row of rows) {
        const rowCands = getCandidatesInRegionAndRows(region, [row], state);
        rowCandidates.set(row, rowCands);
      }

      // If total candidates across rows equals remaining stars, all must be stars
      const totalCandidates = Array.from(rowCandidates.values()).reduce(
        (sum, cands) => sum + cands.length,
        0
      );

      if (totalCandidates === remainingStars) {
        const allCandidates = Array.from(rowCandidates.values()).flat();
        const deductions = allCandidates.map(cell => ({
          cell,
          type: 'forceStar' as const,
        }));

        const quotas = new Map<number, number>();
        for (const [row, cands] of rowCandidates.entries()) {
          quotas.set(row, cands.length);
        }

        // A region whose candidates are exactly the stars it still needs: every
        // one of them is a star. The legacy explanation split this over two
        // steps (count the region's quota, then fix it per row); the fact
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
          schemaId: 'B3_exclusiveRows_region',
          params: {
            regionId: region.id,
            rows,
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

