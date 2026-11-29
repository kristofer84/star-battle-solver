/**
 * C3 – Region-Local Cage Schema
 * 
 * For each band and region:
 * - Identify valid 2×2 blocks fully inside region ∩ band
 * - Use exact-cover packing to find all ways to pack quota blocks
 * - Deduce: cells never appearing in any solution → cross
 * 
 * Priority: 5
 */

import type { Schema, SchemaContext, SchemaApplication, ExplanationInstance } from '../types';
import type { BoardState, RowBand, ColumnBand, Region, Block2x2 } from '../model/types';
import { enumerateBands, computeRemainingStarsInBand } from '../helpers/bandHelpers';
import {
  getRegionsIntersectingBand,
  getAllCellsOfRegionInBand,
  getRegionBandQuota,
} from '../helpers/bandHelpers';
import { getValidBlocksInBand } from '../helpers/blockHelpers';
import { findCagePackings, type CageBlock } from '../helpers/blockPacking';
import { CellState } from '../model/types';

/** Whether any cell of this band is still undecided. */
function bandHasUndecidedCell(band: RowBand | ColumnBand, state: BoardState): boolean {
  for (const cellId of band.cells ?? []) {
    if (state.cellStates[cellId] === CellState.Unknown) return true;
  }
  return false;
}

/**
 * C3 Schema implementation
 */
export const C3RegionLocalCagesSchema: Schema = {
  id: 'C3_regionLocalCages',
  kind: 'cage2x2',
  priority: 5,
  tier: 3,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const applications: SchemaApplication[] = [];
    const { state } = ctx;

    // Enumerate all bands (row and column)
    const bands = enumerateBands(state);

    for (const band of bands) {
      // A band that already holds its stars states nothing, and the same is true
      // of a band with no undecided cell left: every deduction below is a cross
      // on an undecided cell. Both checks are two comparisons and they keep the
      // 110-band x region loop (each pass is a full packing enumeration, the most
      // expensive call in the collection pass) from running for nothing.
      const remainingInBand = computeRemainingStarsInBand(band, state);
      if (remainingInBand <= 0) continue;
      if (!bandHasUndecidedCell(band, state)) continue;

      // Get all valid blocks in the band
      const allBlocks = getValidBlocksInBand(band, state);
      
      // Get regions intersecting this band
      const regions = getRegionsIntersectingBand(state, band);

      for (const region of regions) {
        // Get region's quota in this band
        const quota = await getRegionBandQuota(region, band, state);
        if (quota <= 0) continue;

        // Get all cells of region in band
        const regionCells = new Set(getAllCellsOfRegionInBand(region, band, state));

        // Every deduction this rule makes is a cross on a cell that is still
        // undecided; with no undecided cell in region x band there is nothing to
        // conclude, and the packing enumeration below is the most expensive call
        // in the collection pass (a full enumeration per band x region, because
        // `possibleCells` needs every packing, not the first).
        let hasUndecided = false;
        for (const cellId of regionCells) {
          if (state.cellStates[cellId] === CellState.Unknown) {
            hasUndecided = true;
            break;
          }
        }
        if (!hasUndecided) continue;
        
        // Filter blocks to only those fully inside region ∩ band
        const regionBlocks: CageBlock[] = allBlocks
          .filter(block => {
            // Block must be fully inside region (all 4 cells in region)
            return block.cells.every(cell => regionCells.has(cell));
          })
          .map(block => ({
            id: block.id,
            cells: block.cells,
          }));

        // Fewer disjoint blocks than the quota needs: no packing can exist, so
        // there is no packing to enumerate and nothing to conclude.
        if (regionBlocks.length < quota) continue;

        // Run exact-cover packing
        // RowBand.cells is optional in the model; packing only uses rows/cols
        // for bounds, so an absent cell list is passed through as empty.
        const packing = findCagePackings(regionBlocks, {
          band: {
            type: band.type === 'rowBand' ? 'rowBand' : 'colBand',
            rows: band.type === 'rowBand' ? band.rows : undefined,
            cols: band.type === 'colBand' ? band.cols : undefined,
            cells: band.cells ?? [],
          },
          targetBlockCount: quota,
        });

        // If no solutions, skip (might indicate inconsistency, but let other schemas handle it)
        if (packing.solutions.length === 0) continue;

        // Build deductions: cells never appearing in any solution → cross
        const deductions: Array<{ cell: number; to: 'cross' }> = [];
        
        for (const cell of regionCells) {
          // Only consider unknown cells
          if (state.cellStates[cell] === CellState.Unknown) {
            // If cell is not in any solution, it must be empty
            if (!packing.possibleCells.has(cell)) {
              deductions.push({ cell, to: 'cross' });
            }
          }
        }

        if (deductions.length > 0) {
          // Build explanation
          const explanation: ExplanationInstance = {
            schemaId: 'C3_regionLocalCages',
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
                kind: 'identifyCandidateBlocks',
                entities: {
                  blocks: regionBlocks.map(b => ({ kind: 'block2x2', blockId: b.id })),
                  blockCount: regionBlocks.length,
                },
              },
              {
                kind: 'applyPigeonhole',
                entities: {
                  note: `Found ${packing.solutions.length} valid packings of ${quota} blocks`,
                },
              },
              {
                kind: 'eliminateOtherRegionCells',
                entities: {
                  cells: deductions.map(d => ({ kind: 'cell', cell: d.cell })),
                  reason: 'Cells never appear in any valid packing',
                },
              },
            ],
          };

          applications.push({
            schemaId: 'C3_regionLocalCages',
            deductions: deductions.map(d => ({
              cell: d.cell,
              type: 'forceEmpty',
            })),
            params: {
              regionId: region.id,
              band: {
                type: band.type,
                rows: band.type === 'rowBand' ? band.rows : undefined,
                cols: band.type === 'colBand' ? band.cols : undefined,
              },
              quota,
              solutionCount: packing.solutions.length,
            },
            explanation,
          });
        }
      }
    }

    return applications;
  },
};

