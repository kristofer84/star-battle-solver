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
  ExplanationInstance,
  ExplanationStepKind,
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

/**
 * Build B2 explanation with named regions (symmetric to B1)
 */
function buildB2Explanation(
  band: ColumnBand,
  fullInside: Region[],
  otherPartial: Region[],
  target: Region,
  starsRemaining: number,
  allRegions: Region[],
  state: any,
  targetCells: number[] = [],
  remaining: { bandStars: number; starsAlreadyInBand: number; byRegion: Map<number, number> } = {
    bandStars: 0,
    starsAlreadyInBand: 0,
    byRegion: new Map(),
  }
): ExplanationInstance {
  const steps: ExplanationInstance['steps'] = [
    {
      kind: 'countStarsInBand' as ExplanationStepKind,
      entities: {
        band: {
          kind: 'colBand',
          cols: band.cols,
        },
        starsNeeded: band.cols.length * state.starsPerLine - remaining.starsAlreadyInBand,
        alreadyPlaced: remaining.starsAlreadyInBand,
        isRemaining: true,
        note: 'Regions A, B, C, D cover the band',
        regions: allRegions.map((r) => ({
          name: idToLetter(r.id),
          regionId: r.id,
        })),
      },
    },
  ];

  if (fullInside.length > 0) {
    steps.push({
      kind: 'countRegionQuota' as ExplanationStepKind,
      entities: {
        regions: fullInside.map((r) => ({
          name: idToLetter(r.id),
          kind: 'region',
          regionId: r.id,
        })),
        totalStars: fullInside.reduce((sum, r) => sum + (remaining.byRegion.get(r.id) ?? 0), 0),
        isRemaining: true,
        note: 'fully contained regions',
      },
    });
  }

  if (otherPartial.length > 0) {
    steps.push({
      kind: 'countRegionQuota' as ExplanationStepKind,
      entities: {
        regions: otherPartial.map((r) => ({
          name: idToLetter(r.id),
          kind: 'region',
          regionId: r.id,
        })),
        note: 'known band quotas',
      },
    });
  }

  steps.push({
    kind: 'countRemainingStars' as ExplanationStepKind,
    entities: {
      remainingStars: starsRemaining,
      targetRegion: {
        name: idToLetter(target.id),
        kind: 'region',
        regionId: target.id,
      },
      cells: targetCells,
    },
  });

  return {
    schemaId: 'B2_exclusiveRegions_colBand',
    steps,
  };
}

/** One claim per marking, carrying the budget the figure came from. */
function buildClaims(
  budget: BandBudget,
  target: Region,
  cells: CellId[],
  value: 'star' | 'cross',
  placedInBand: number,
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
        kind: 'unitQuota' as const,
        unit: { kind: 'region' as const, index: target.id },
        need: 0,
        cells,
        placed: placedInBand,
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

        const targetCellsInBand = getAllCellsOfRegionInBand(target, band, state);
        const starsInTargetBand = countStarsInUnit(state, targetCellsInBand);

        const explanation = buildB2Explanation(
          band,
          fullInside,
          otherPartial,
          target,
          starsRemainingInC,
          regionsWithCandidates,
          state,
          candInTargetBand,
          { bandStars: colsStarsNeeded, starsAlreadyInBand, byRegion: remainingInBand }
        );

        applications.push({
          claims: buildClaims(budget, target, candInTargetBand, value, starsInTargetBand),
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
          explanation,
        });
      }
    }

    return applications;
  },
};
