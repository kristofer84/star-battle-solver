/**
 * C2 – 2×2 Cages vs Region Quota
 * 
 * If a region fully covers some blocks in a band where C1 holds,
 * and the number of fully-covered blocks equals the region's band quota,
 * then all other region cells in the band are forced empty.
 * 
 * Priority: 4
 */

import type { Schema, SchemaContext, SchemaApplication } from '../types';
import type { CellClaim } from '../explanation/claims';
import type { RowBand, Block2x2 } from '../model/types';
import { CellState } from '../model/types';
import { enumerateRowBands } from '../helpers/bandHelpers';
import {
  computeRemainingStarsInBand,
  getRegionsIntersectingBand,
  getCellsOfRegionInBand,
  getAllCellsOfRegionInBand,
  getRegionBandQuota,
} from '../helpers/bandHelpers';
import { getMaxNonOverlappingBlocksInBand } from '../helpers/blockHelpers';

/**
 * C2 Schema implementation
 */
export const C2Schema: Schema = {
  id: 'C2_cages_regionQuota',
  kind: 'cage2x2',
  priority: 4,
  tier: 3,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const applications: SchemaApplication[] = [];
    const { state } = ctx;

    const bands: RowBand[] = enumerateRowBands(state).filter(b => b.rows.length === 2);

    for (const band of bands) {
      const remaining = computeRemainingStarsInBand(band, state);
      const maxBlocks = getMaxNonOverlappingBlocksInBand(band, state);

      if (maxBlocks.length !== remaining) {
        continue;
      }

      const regions = getRegionsIntersectingBand(state, band);

      for (const region of regions) {
        const quota = await getRegionBandQuota(region, band, state);
        const cellsInBand = getAllCellsOfRegionInBand(region, band, state);
        const unknownInBand = cellsInBand.filter(
          cellId => state.cellStates[cellId] === CellState.Unknown
        );

        if (quota === 0 || unknownInBand.length === 0) {
          continue;
        }

        const regionCellSet = new Set(region.cells);
        const fullBlocksInRegion: Block2x2[] = maxBlocks.filter(block =>
          block.cells.every(cellId => regionCellSet.has(cellId))
        );

        if (fullBlocksInRegion.length !== quota) {
          continue;
        }

        const fullBlockCellSet = new Set<number>();
        for (const block of fullBlocksInRegion) {
          block.cells.forEach(cellId => fullBlockCellSet.add(cellId));
        }

        const forcedCrossCells = unknownInBand.filter(cellId => !fullBlockCellSet.has(cellId));
        if (forcedCrossCells.length === 0) {
          continue;
        }

        const deductions = forcedCrossCells.map(cell => ({
          type: 'forceEmpty' as const,
          cell,
        }));

        // The band's remaining stars are exactly its maximal set of disjoint
        // 2x2 blocks, and this region wholly covers `quota` of them. Each of
        // those blocks therefore holds one of the region's stars, and no other
        // region cell in the band can be a star.
        const claims: CellClaim[] = forcedCrossCells.map((cell) => ({
          cell,
          value: 'cross' as const,
          reason: {
            kind: 'cageQuota' as const,
            unit: { kind: 'region' as const, index: region.id },
            band: { kind: 'rowBand' as const, indices: band.rows },
            quota,
            blocks: fullBlocksInRegion.map((block) => block.cells),
            cells: forcedCrossCells,
          },
        }));

        applications.push({
          schemaId: 'C2_cages_regionQuota',
          params: {
            bandKind: band.type,
            regionId: region.id,
            rows: band.rows,
            fullBlocksForRegion: fullBlocksInRegion.map(b => b.id),
            quotaDB: quota,
          },
          deductions,
          claims,
        });
      }
    }

    return applications;
  },
};

