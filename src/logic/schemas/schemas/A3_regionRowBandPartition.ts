/**
 * A3 – Region vs Row-Band Star Quota (Internal Partition)
 * 
 * Inside a region, its cells are partitioned by row bands.
 * If quotas in some bands are known, deduce the quota for the remaining band.
 * 
 * Priority: 2
 */

import type { Schema, SchemaContext, SchemaApplication } from '../types';
import type { CellClaim } from '../explanation/claims';
import type { RowBand } from '../model/types';
import { enumerateRowBands } from '../helpers/bandHelpers';
import { getRegionBandQuota } from '../helpers/bandHelpers';
import { MAX_CANDIDATES_FOR_QUOTA, MAX_TIME_MS, MAX_QUOTA_CALLS, type RowBandRange } from '../helpers/bandBudgetTypes';
import { CellState } from '../model/types';

/**
 * A3 Schema implementation
 */
export const A3Schema: Schema = {
  id: 'A3_region_rowBandPartition',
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

    // Pre-compute all bands once (expensive operation)
    const allBands = enumerateRowBands(state);
    const bandRanges: RowBandRange[] = allBands.map(band => ({
      band,
      startRow: band.rows[0],
      endRow: band.rows[band.rows.length - 1],
    }));

    // For each region
    for (const region of state.regions) {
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

      // Early exit: Skip regions that already have all stars placed
      let starsPlaced = 0;
      let allCandidatesCount = 0;
      for (const cellId of region.cells) {
        const cellState = state.cellStates[cellId];
        if (cellState === CellState.Star) {
          starsPlaced += 1;
        } else if (cellState === CellState.Unknown) {
          allCandidatesCount += 1;
        }
      }
      if (starsPlaced >= region.starsRequired) continue;

      const remainingInRegion = region.starsRequired - starsPlaced;

      // Compute candidate counts in each band without allocating arrays.
      const intersectingBandRanges: Array<(typeof bandRanges)[number] & { candidatesInBandCount: number; starsInBand: number }> = [];

      for (const br of bandRanges) {
        let candidatesInBandCount = 0;
        let starsInBand = 0;
        for (const cellId of region.cells) {
          const row = Math.floor(cellId / size);
          if (row < br.startRow || row > br.endRow) continue;
          const cellState = state.cellStates[cellId];
          if (cellState === CellState.Unknown) {
            candidatesInBandCount += 1;
          } else if (cellState === CellState.Star) {
            starsInBand += 1;
          }
        }
        if (candidatesInBandCount > 0) {
          intersectingBandRanges.push({ ...br, candidatesInBandCount, starsInBand });
        }
      }

      // Early exit: Need at least 2 bands to partition
      if (intersectingBandRanges.length < 2) continue;

      // Cache quotas per band for this region to avoid recomputation.
      const quotaByBandKey = new Map<string, number>();

      async function quotaForBand(br: { band: RowBand; startRow: number; endRow: number; starsInBand: number; candidatesInBandCount: number }): Promise<number> {
        const key = `${br.startRow}-${br.endRow}`;
        const cached = quotaByBandKey.get(key);
        if (cached !== undefined) {
          return cached;
        }

        // Use the same cutoff behavior as `getRegionBandQuota` to avoid wasted work.
        // When the region has too many candidates overall, `getRegionBandQuota` returns `starsInBand`.
        let quota = br.starsInBand;
        if (allCandidatesCount <= MAX_CANDIDATES_FOR_QUOTA) {
          // Limit number of expensive quota calls to prevent locking
          if (quotaCallCount < MAX_QUOTA_CALLS && performance.now() - startTime <= MAX_TIME_MS) {
            quotaCallCount++;
            quota = await getRegionBandQuota(region, br.band, state);
          }
          // If limits exceeded, use trivial quota (starsInBand)
        }
        quotaByBandKey.set(key, quota);
        return quota;
      }

      function candidatesInBand(br: { startRow: number; endRow: number }): number[] {
        const result: number[] = [];
        for (const cellId of region.cells) {
          const row = Math.floor(cellId / size);
          if (row < br.startRow || row > br.endRow) continue;
          if (state.cellStates[cellId] === CellState.Unknown) {
            result.push(cellId);
          }
        }
        return result;
      }

      // Check time before target processing
      if (performance.now() - startTime > MAX_TIME_MS) {
        console.warn('Target processing timed out before targets');
        break;
      }

      // Try to find a band where we can deduce the quota
      // by knowing quotas of all other bands
      for (const targetBR of intersectingBandRanges) {
        // Check time during target processing
        if (performance.now() - startTime > MAX_TIME_MS) {
          console.warn('Target processing timed out');
          break;
        }

        // Early exit: Check if target band has any candidates
        const candidatesInTargetBand = candidatesInBand(targetBR);
        if (candidatesInTargetBand.length === 0) continue;

        const otherBands = intersectingBandRanges.filter(b => b !== targetBR);

        // Early exit: Need at least one other band
        if (otherBands.length === 0) continue;

        // Check if we know quotas for all other bands
        // (Simplified - full implementation would track deduced quotas)
        let knownQuotas = 0;
        let totalKnownQuota = 0;

        for (const br of otherBands) {
          if (br.candidatesInBandCount === 0) continue; // quota irrelevant for deduction

          const quota = await quotaForBand(br);
          // If quota is known (not 0 or matches some pattern), count it
          // This is simplified - real implementation needs quota tracking
          if (quota > 0) {
            knownQuotas++;
            totalKnownQuota += quota;
          }
        }

        // Early exit: Can't deduce if we don't know all other quotas
        if (knownQuotas !== otherBands.length) continue;

        const regionQuota = region.starsRequired;
        const targetBandQuota = remainingInRegion - totalKnownQuota;

        // Early exit: Invalid quota
        if (targetBandQuota < 0) continue;

        // If quota equals candidate count, force all to stars
        if (targetBandQuota === candidatesInTargetBand.length && targetBandQuota > 0) {
          const deductions = candidatesInTargetBand.map(cell => ({
            cell,
            type: 'forceStar' as const,
          }));

          // The target band's quota for this region is exactly its candidate
          // count there, so those candidates are its stars. `areaQuota` states
          // the band quota the partition computed, which is the number the gate
          // compared, not the region's total remaining stars.
          const claims: CellClaim[] = candidatesInTargetBand.map((cell) => ({
            cell,
            value: 'star' as const,
            reason: {
              kind: 'areaQuota' as const,
              unit: { kind: 'region' as const, index: region.id },
              area: { kind: 'band' as const, band: { kind: 'rowBand' as const, indices: targetBR.band.rows } },
              quota: targetBandQuota,
              cells: candidatesInTargetBand,
            },
          }));

          applications.push({
            schemaId: 'A3_region_rowBandPartition',
            params: {
              regionId: region.id,
              targetBand: targetBR.band.rows,
              quota: targetBandQuota,
            },
            deductions,
            claims,
          });
        }
      }
    }

    return applications;
  },
};

