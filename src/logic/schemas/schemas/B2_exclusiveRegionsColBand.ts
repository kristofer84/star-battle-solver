/**
 * B2 – Exclusive Regions Inside a Column Band
 * 
 * Symmetric to B1 but with columns: every region reaching into the band must
 * contribute an exact number of stars (`exactRegionBandQuota`, never the search
 * lower bound), `buildBandBudget` refuses the ones that cannot, and the target's
 * figure is the band's remaining stars minus the other regions' exact
 * contributions. See A1 for the rule and why the budget replaces the quota
 * search.
 * 
 * Priority: 3
 */

import type {
  Schema,
  SchemaContext,
  SchemaApplication,
  DeductionType,
} from '../types';
import type { CellId, ColumnBand, Region } from '../model/types';
import { CellState } from '../model/types';
import { countStarsInUnit } from '../helpers/units';
import { enumerateColumnBands } from '../helpers/bandHelpers';
import {
  getRegionsIntersectingCols,
  regionFullyInsideCols,
  getCandidatesInRegionAndCols,
  exactRegionBandQuota,
  getAllCellsOfRegionInBand,
} from '../helpers/bandHelpers';
import { buildBandBudget } from '../explanation/claims';
import type { Band, BandBudget, CellClaim } from '../explanation/claims';
import { idToLetter } from '../../helpers';

/** One claim per marking, carrying the budget the figure came from. */
function buildClaims(
  budget: BandBudget,
  target: Region,
  cells: CellId[],
  value: 'star' | 'cross',
): CellClaim[] {
  return cells.map((cell) => ({
    cell,
    value,
    reason: value === 'star' || cells.length !== budget.needInBand
      ? { kind: 'saturation' as const, budget, cells }
      // `saturation` renders "must all be stars" whenever the candidate count
      // equals the band's remaining stars, so the cross states the target's own
      // (zero) in-band figure instead. See A1.
      : {
        // The rule's own premise is "this region places no star in this band", so
        // the sentence states that and nothing wider. It used to be a `unitQuota`
        // with the region's *in-band* placed count, which the renderer stated as
        // the region's whole placed count ("already has all 1 of its stars" for a
        // region holding 2); `recheck` caught it on a corpus position.
        kind: 'areaQuota' as const,
        unit: { kind: 'region' as const, index: target.id },
        area: { kind: 'band' as const, band: budget.band },
        quota: 0,
        cells,
      },
  }));
}

/**
 * B2 Schema implementation
 */
export const B2Schema: Schema = {
  id: 'B2_exclusiveRegions_colBand',
  kind: 'exclusiveArea',
  priority: 3,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const applications: SchemaApplication[] = [];
    const { state } = ctx;
    const { size, starsPerLine } = state;

    const bands = enumerateColumnBands(state);

    for (const band of bands) {
      const cols = band.cols;
      const colsStarsNeeded = cols.length * starsPerLine;
      const regions = getRegionsIntersectingCols(state, cols);

      // Every region reaching into the band takes part in the accounting,
      // including ones whose cells here are decided: a star already placed in the
      // band must be subtracted, or the band looks emptier than it is.
      const regionsWithCandidates = regions.filter(
        (r) => getCandidatesInRegionAndCols(r, cols, state).length > 0,
      );
      if (regionsWithCandidates.length > 4) continue;

      const colCells = new Set<number>();
      for (const col of cols) {
        for (let row = 0; row < size; row += 1) colCells.add(row * size + col);
      }
      let starsAlreadyInBand = 0;
      for (const cellId of colCells) {
        if (state.cellStates[cellId] === CellState.Star) starsAlreadyInBand += 1;
      }
      const starsStillNeededInBand = colsStarsNeeded - starsAlreadyInBand;
      if (starsStillNeededInBand <= 0) continue;

      const remainingInBand = new Map<number, number>();
      for (const region of regions) {
        const exact = exactRegionBandQuota(state, region, band);
        if (!exact) continue;
        const cellsInBand = getAllCellsOfRegionInBand(region, band, state);
        const starsInBand = countStarsInUnit(state, cellsInBand);
        remainingInBand.set(region.id, exact.quota - starsInBand);
      }

      const boardBand: Band = { kind: 'colBand', indices: cols };
      const fullInside = regions.filter((r) => regionFullyInsideCols(r, cols, size));
      const partial = regionsWithCandidates.filter((r) => !regionFullyInsideCols(r, cols, size));

      // One budget for the band, from every region that reaches into it. An
      // inexact contribution makes it fail, and a set of contributions that does
      // not account for the band's remaining stars does too: both mean there is
      // no exact figure to subtract.
      const built = buildBandBudget(state, boardBand, regions, starsPerLine, starsStillNeededInBand);
      if ('error' in built) continue;
      if (built.budget.remainingForTarget !== 0) continue;
      const budget = built.budget;

      for (const target of partial) {
        const otherPartial = partial.filter(r => r !== target);

        const candInTargetBand = getCandidatesInRegionAndCols(target, cols, state);
        if (candInTargetBand.length === 0) continue;

        const contribution = budget.contributions.find((c) => c.region === target.id);
        if (!contribution) continue;
        const starsRemainingInC = contribution.stars;

        let value: 'star' | 'cross';
        if (starsRemainingInC === 0) value = 'cross';
        else if (starsRemainingInC === candInTargetBand.length) value = 'star';
        else continue;

        applications.push({
          claims: buildClaims(budget, target, candInTargetBand, value),
          schemaId: 'B2_exclusiveRegions_colBand',
          params: {
            cols,
            targetRegionId: target.id,
            starsInBand: starsRemainingInC,
            regionCount: regionsWithCandidates.length,
          },
          deductions: candInTargetBand.map(cell => ({
            cell,
            type: (value === 'star' ? 'forceStar' : 'forceEmpty') as DeductionType,
          })),
        });
      }
    }

    return applications;
  },
};
