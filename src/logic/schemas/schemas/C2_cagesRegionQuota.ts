/**
 * C2 – 2×2 Cages vs Region Quota
 *
 * If a band's empty cells all lie inside its disjoint 2×2 blocks, the band's
 * remaining stars fill those blocks one each. A region that wholly covers as
 * many of those blocks as it has stars left therefore holds all of its stars in
 * them, and every other empty cell of the region is a cross.
 *
 * The two premises cannot be dropped. Without the first, a star may sit in any
 * other band cell and a block wholly inside the region proves nothing; without
 * the second, the region can place another star beside the blocks. An earlier
 * body asserted both and used the placement search's lower-bound band quota as
 * if it were exact, which crossed cells that the solution holds stars.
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
} from '../helpers/bandHelpers';
import { remainingStarsInUnit } from '../helpers/units';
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

      // The count argument needs the band's own stars to sit in those blocks:
      // every empty cell of the band has to lie inside one of them. Without
      // this check a star could sit anywhere else in the band, and a block
      // wholly inside a region would prove nothing about where that region's
      // stars go.
      const bandCells = band.cells;
      if (!bandCells) {
        continue;
      }
      const bandEmptyCells = bandCells.filter(
        cellId => state.cellStates[cellId] === CellState.Unknown
      );
      const blockCellSet = new Set<number>(maxBlocks.flatMap(block => block.cells));
      if (!bandEmptyCells.every(cellId => blockCellSet.has(cellId))) {
        continue;
      }

      const regions = getRegionsIntersectingBand(state, band);

      for (const region of regions) {
        // The region's own remaining-star count is exact by definition, and it
        // is what the conclusion needs: if the blocks the band puts wholly
        // inside the region number exactly the region's remaining stars, those
        // blocks account for every star the region still has to place.
        const remainingInRegion = remainingStarsInUnit(state, region);
        if (remainingInRegion <= 0) {
          continue;
        }

        const regionCellSet = new Set(region.cells);
        const fullBlocksInRegion: Block2x2[] = maxBlocks.filter(block =>
          block.cells.every(cellId => regionCellSet.has(cellId))
        );

        if (fullBlocksInRegion.length !== remainingInRegion) {
          continue;
        }

        const fullBlockCellSet = new Set<number>();
        for (const block of fullBlocksInRegion) {
          block.cells.forEach(cellId => fullBlockCellSet.add(cellId));
        }

        const forcedCrossCells = region.cells.filter(
          cellId => state.cellStates[cellId] === CellState.Unknown && !fullBlockCellSet.has(cellId)
        );
        if (forcedCrossCells.length === 0) {
          continue;
        }

        const deductions = forcedCrossCells.map(cell => ({
          type: 'forceEmpty' as const,
          cell,
        }));

        // The band's empty cells all lie in its `remaining` disjoint 2x2
        // blocks and each block holds at most one star, so each holds exactly
        // one. This region wholly covers as many of those blocks as it has
        // stars left: those blocks account for every one of them, and no other
        // cell of the region can hold a star.
        const claims: CellClaim[] = forcedCrossCells.map((cell) => ({
          cell,
          value: 'cross' as const,
          reason: {
            kind: 'cageQuota' as const,
            unit: { kind: 'region' as const, index: region.id },
            band: { kind: 'rowBand' as const, indices: band.rows },
            quota: remainingInRegion,
            blocks: fullBlocksInRegion.map((block) => block.cells),
            bandBlocks: maxBlocks.map((block) => block.cells),
            candidates: bandEmptyCells,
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
            quotaDB: remainingInRegion,
          },
          deductions,
          claims,
        });
      }
    }

    return applications;
  },
};

