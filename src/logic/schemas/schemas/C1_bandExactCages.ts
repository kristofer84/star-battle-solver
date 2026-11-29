/**
 * C1 – Exact-Match 2×2 Cages in a Band
 * 
 * If number of valid 2×2 blocks equals remaining stars in band,
 * each block must contain exactly one star.
 * 
 * Priority: 4
 */

import type { Schema, SchemaContext, SchemaApplication, ExplanationInstance } from '../types';
import { enumerateBands } from '../helpers/bandHelpers';
import { computeRemainingStarsInBand } from '../helpers/bandHelpers';
import { getValidBlocksInBand } from '../helpers/blockHelpers';
import { findCagePackings, type CageBlock } from '../helpers/blockPacking';

/**
 * C1 Schema implementation
 */
export const C1Schema: Schema = {
  id: 'C1_band_exactCages',
  kind: 'cage2x2',
  priority: 4,
  tier: 3,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const applications: SchemaApplication[] = [];
    const { state } = ctx;
    // Same reasoning as `MAX_TIME_MS` in helpers/bandBudgetTypes.ts: this pass
    // takes 26-36 ms on an idle machine, so a 100 ms cap was binding (and
    // silently dropping bands) under load.
    const MAX_TIME_MS = 400;
    const startTime = performance.now();

    // Enumerate all bands (row and column)
    const bands = enumerateBands(state);

    for (const band of bands) {
      if (performance.now() - startTime > MAX_TIME_MS) break;
      // No yield here: this loop is 20 bands of pure enumeration, and a frame
      // per band is 40 macrotasks (two rAF turns each) inside one schema. The
      // caller (`findNextHint`) already paints between techniques; the time
      // budget above bounds the work. Measured applying this schema once to
      // the example board: 116-137 ms with the per-band yield, 26-36 ms
      // without, same applications.

      const remaining = computeRemainingStarsInBand(band, state);
      if (remaining <= 0) continue;

      // Get all valid blocks in the band
      const allBlocks = getValidBlocksInBand(band, state);
      // Fewer blocks than the band still needs stars: no packing of `remaining`
      // disjoint blocks can exist, so the exact-cover enumeration below can only
      // come back empty. Skipping it here avoids building the boxed block list
      // and the packing cache key for that band (110 bands per call).
      if (allBlocks.length < remaining) continue;
      // Convert to CageBlock format
      const cageBlocks: CageBlock[] = allBlocks.map(block => ({
        id: block.id,
        cells: block.cells,
      }));

      // let startTime = performance.now();
      
      // Use exact-cover packing to find all ways to pack exactly 'remaining' blocks
      //
      // One packing is enough for this rule: it fires when a packing exists and
      // reports the first one as its representative. Enumerating up to 1000 of
      // them per band was the single most expensive call in the schema pass:
      // with the per-band yield gone, this schema spent 1.5-2.8 s of real work
      // on the example board (the old 100 ms cap only checked between bands, so
      // one band could run the full enumeration). With `maxSolutions: 1` it is
      // 26-36 ms: the depth-first order is unchanged, so the representative
      // block set is the same one the full enumeration put first.
      const packing = findCagePackings(cageBlocks, {
        band: {
          type: band.type === 'rowBand' ? 'rowBand' : 'colBand',
          rows: band.type === 'rowBand' ? band.rows : undefined,
          cols: band.type === 'colBand' ? band.cols : undefined,
          cells: band.cells ?? [],
        },
        targetBlockCount: remaining,
        maxSolutions: 1,
      });

      // if (performance.now() - startTime > 1) {
      // console.log('allBlocks', allBlocks.length, 'time', performance.now() - startTime);
      // }
      // C1 condition: there must be at least one solution with exactly 'remaining' blocks
      // This means we can pack exactly 'remaining' non-overlapping blocks
      if (packing.solutions.length === 0) continue;

      // Use the first solution for reporting (all solutions have the same block count)
      const representativeSolution = packing.solutions[0];
      const nonOverlappingBlocks = representativeSolution.blocks;

      // C1 condition met: exactly as many blocks as remaining stars
      // Each block must contain exactly one star
      // This is meta-information (no direct cell deductions, but sets up for C2)

      // Pre-filter: Skip if all cells in blocks are already filled (no unknown cells)
      // This prevents generating applications that will be filtered out
      const hasUnknownCells = nonOverlappingBlocks.some(block => 
        block.cells.some(cellId => state.cellStates[cellId] === 0) // CellState.Unknown
      );

      if (!hasUnknownCells) continue; // Skip if all cells are already filled

      const explanation: ExplanationInstance = {
        schemaId: 'C1_band_exactCages',
        steps: [
          {
            kind: 'countStarsInBand',
            entities: {
              band: band.type === 'rowBand'
                ? { kind: 'rowBand', rows: band.rows }
                : { kind: 'colBand', cols: band.cols },
              remainingStars: remaining,
            },
          },
          {
            kind: 'identifyCandidateBlocks',
            entities: {
              blocks: nonOverlappingBlocks.map(b => ({ kind: 'block2x2', blockId: b.id })),
              blockCount: nonOverlappingBlocks.length,
              solutionCount: packing.solutions.length,
            },
          },
          {
            kind: 'applyPigeonhole',
            entities: {
              note: 'Each block must contain exactly one star',
            },
          },
        ],
      };

      applications.push({
        schemaId: 'C1_band_exactCages',
        params: {
          bandKind: band.type,
          rows: band.type === 'rowBand' ? band.rows : undefined,
          cols: band.type === 'colBand' ? band.cols : undefined,
          remainingStars: remaining,
          blocks: nonOverlappingBlocks.map(b => b.id),
          solutionCount: packing.solutions.length,
        },
        deductions: [], // C1 alone does not force specific cells
        explanation,
      });
    }

    return applications;
  },
};

