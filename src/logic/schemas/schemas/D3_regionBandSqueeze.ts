import type { Schema, SchemaApplication, SchemaContext, ExplanationInstance } from '../types';
import type { CellId, ColumnBand, ColumnGroup, Region, RowBand, RowGroup } from '../model/types';
import { countStarsInUnit, remainingStarsInUnit } from '../helpers/units';
import { createPlacementValidator } from '../helpers/placementHelpers';
import { exactRegionBandQuota } from '../helpers/bandHelpers';
import { buildBandBudget } from '../explanation/claims';
import type { Band, CellClaim } from '../explanation/claims';

/**
 * D3 – Region Band Squeeze
 *
 * A line and a region share a strip of cells. When the region's remaining stars
 * can only go in this line, and the line's part of the region holds exactly that
 * many cells that can still take a star, every one of them is a star.
 *
 * The rule used to argue with the placement validator alone: "the region cannot
 * place its remaining stars outside this line", where "cannot place" meant
 * adjacent cells and exhausted quotas. `confinement` says the same thing about
 * the region's cells, but its budget has to be exact, so the gate here is
 * `exactRegionBandQuota` with the reason `confined` — counting, not the search
 * or the validator. The validator still narrows the cells the claim names: a
 * cell it rules out can never hold a star, so it is not one of the cells the
 * region "can still place" in.
 *
 * What that leaves out: positions where the region *could* place outside the
 * line but is squeezed by the line's own quota (`lineNeeded` in the old body).
 * That is an "at least k must land here" figure with no exact cell set, and no
 * reason shape states it, so those positions are declined rather than described
 * with a sentence that over-claims.
 */

function buildSqueezeExplanation(
  lineIndex: number,
  lineType: 'row' | 'col',
  regionId: number,
  forced: number[]
): ExplanationInstance {
  return {
    schemaId: 'D3_regionBandSqueeze',
    steps: [
      {
        kind: 'countRemainingStars',
        entities: {
          lineType,
          lineIndex,
          regionId,
          forcedCount: forced.length,
        },
      },
      {
        kind: 'applyPigeonhole',
        entities: {
          forcedCells: forced,
        },
      },
    ],
  };
}

function toClaimBand(lineType: 'row' | 'col', lineIndex: number): Band {
  return lineType === 'row'
    ? { kind: 'rowBand', indices: [lineIndex] }
    : { kind: 'colBand', indices: [lineIndex] };
}

function processLineAndRegion(
  line: RowGroup | ColumnGroup,
  region: Region,
  starsPerLine: number,
  state: SchemaContext['state'],
  shape: Set<number>,
  applications: SchemaApplication[],
  lineType: 'row' | 'col',
  lineIndex: number
) {
  const band = toClaimBand(lineType, lineIndex);
  const modelBand: RowBand | ColumnBand = lineType === 'row'
    ? { type: 'rowBand', rows: [lineIndex], cells: line.cells }
    : { type: 'colBand', cols: [lineIndex], cells: line.cells };

  // Counting has to settle the region's quota in this line, and it has to say
  // that everything the region has left belongs here. A search or validator
  // argument cannot be stated: `confinement` asserts the region cannot place
  // outside the line, and only counting proves that.
  const exact = exactRegionBandQuota(state, region, modelBand);
  if (!exact || exact.reason !== 'confined') return;

  const regionRemaining = remainingStarsInUnit(state, region);
  if (regionRemaining <= 0) return;

  const lineRemaining = starsPerLine - countStarsInUnit(state, line.cells);
  if (lineRemaining <= 0) return;

  // The cells of the line that belong to the region and can still take a star.
  const validator = createPlacementValidator(state);
  const shapeCandidates: CellId[] = line.cells.filter(
    (cell) => shape.has(cell) && validator.canPlace(cell),
  );
  if (shapeCandidates.length === 0) return;
  if (shapeCandidates.length !== regionRemaining) return;

  // The region's stars are all in this line and there are exactly as many cells
  // for them as stars left, so each of those cells holds one.
  const built = buildBandBudget(state, band, [region], starsPerLine, regionRemaining);
  if ('error' in built) return;

  const claims: CellClaim[] = shapeCandidates.map((cell) => ({
    cell,
    value: 'star',
    reason: {
      kind: 'confinement',
      budget: built.budget,
      region: region.id,
      cells: shapeCandidates,
    },
  }));

  applications.push({
    claims,
    schemaId: 'D3_regionBandSqueeze',
    params: {
      lineType,
      lineIndex,
      regionId: region.id,
    },
    deductions: shapeCandidates.map(cell => ({ cell, type: 'forceStar' as const })),
    explanation: buildSqueezeExplanation(lineIndex, lineType, region.id, shapeCandidates),
  });
}

export const D3RegionBandSqueezeSchema: Schema = {
  id: 'D3_regionBandSqueeze',
  kind: 'core',
  priority: 3,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const applications: SchemaApplication[] = [];
    const { state } = ctx;
    const { starsPerLine } = state;

    for (const row of state.rows) {
      for (const region of state.regions) {
        const regionCells = new Set(region.cells);
        const shape = new Set(row.cells.filter(cell => regionCells.has(cell)));
        if (shape.size === 0) continue;

        processLineAndRegion(row, region, starsPerLine, state, shape, applications, 'row', row.rowIndex);
      }
    }

    for (const col of state.cols) {
      for (const region of state.regions) {
        const regionCells = new Set(region.cells);
        const shape = new Set(col.cells.filter(cell => regionCells.has(cell)));
        if (shape.size === 0) continue;

        processLineAndRegion(col, region, starsPerLine, state, shape, applications, 'col', col.colIndex);
      }
    }

    return applications;
  },
};
