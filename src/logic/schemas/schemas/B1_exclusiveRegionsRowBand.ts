/**
 * B1 – Exclusive Regions Inside a Row Band
 * 
 * This is essentially a more concrete instantiation of A1,
 * but framed as a schema that emphasizes specific regions in the band.
 * All candidate cells within a row band belong to a small set of regions.
 *
 * The accounting is the same as A1's and so is its rule: every region reaching
 * into the band must contribute an exact number of stars (`exactRegionBandQuota`
 * — counting only, never the search lower bound `getRegionBandQuota` returns),
 * and `buildBandBudget` is what refuses the band when one of them cannot be
 * stated exactly. The band's remaining stars minus the other regions' exact
 * contributions is the target's figure, and the sentence is rendered from that
 * budget rather than restated in prose.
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
import type { CellId, RowBand, Region } from '../model/types';
import { CellState } from '../model/types';
import { countStarsInUnit } from '../helpers/units';
import { enumerateRowBands } from '../helpers/bandHelpers';
import {
  getRegionsIntersectingRows,
  regionFullyInsideRows,
  getCandidatesInRegionAndRows,
  exactRegionBandQuota,
  getAllCellsOfRegionInBand,
} from '../helpers/bandHelpers';
import { buildBandBudget } from '../explanation/claims';
import type { Band, BandBudget, CellClaim } from '../explanation/claims';
import { idToLetter } from '../../helpers';

/**
 * Build B1 explanation with named regions
 */
function buildB1Explanation(
  band: RowBand,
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
          kind: 'rowBand',
          rows: band.rows,
        },
        starsNeeded: band.rows.length * state.starsPerLine - remaining.starsAlreadyInBand,
        alreadyPlaced: remaining.starsAlreadyInBand,
        isRemaining: true,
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
      // The cells the deduction marks, so the sentence can name them.
      cells: targetCells,
    },
  });

  return {
    schemaId: 'B1_exclusiveRegions_rowBand',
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
 * B1 Schema implementation
 * Uses A1 logic but with enhanced explanation emphasizing named regions
 */
export const B1Schema: Schema = {
  id: 'B1_exclusiveRegions_rowBand',
  kind: 'exclusiveArea',
  priority: 3,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const applications: SchemaApplication[] = [];
    const { state } = ctx;
    const { size, starsPerLine } = state;

    const bands = enumerateRowBands(state);

    for (const band of bands) {
      const rows = band.rows;
      const rowsStarsNeeded = rows.length * starsPerLine;
      const regions = getRegionsIntersectingRows(state, rows);

      // Every region that reaches into the band takes part in the accounting,
      // including ones whose cells here are already decided. A region with a star
      // in the band and no empty cell left used to be filtered out, so the star it
      // already placed was never subtracted and the band looked emptier than it
      // is: a row with one star in it was then argued to need two more.
      const regionsInBand = regions;
      const regionsWithCandidates = regionsInBand.filter(
        (r) => getCandidatesInRegionAndRows(r, rows, state).length > 0,
      );
      if (regionsWithCandidates.length > 4) continue;

      // Stars already placed in the band, and the ones still missing there.
      const rowCells = new Set<number>();
      for (const row of rows) {
        for (let col = 0; col < size; col += 1) rowCells.add(row * size + col);
      }
      let starsAlreadyInBand = 0;
      for (const cellId of rowCells) {
        if (state.cellStates[cellId] === CellState.Star) starsAlreadyInBand += 1;
      }
      const starsStillNeededInBand = rowsStarsNeeded - starsAlreadyInBand;
      if (starsStillNeededInBand <= 0) continue;

      // Remaining stars per region, in the band, exact by counting. A region
      // counting does not settle is recorded as null: the budget below fails on
      // exactly those targets that would have had to subtract it.
      const remainingInBand = new Map<number, number>();
      for (const region of regionsInBand) {
        const exact = exactRegionBandQuota(state, region, band);
        if (!exact) continue;
        const cellsInBand = getAllCellsOfRegionInBand(region, band, state);
        const starsInBand = countStarsInUnit(state, cellsInBand);
        remainingInBand.set(region.id, exact.quota - starsInBand);
      }

      const boardBand: Band = { kind: 'rowBand', indices: rows };
      const fullInside = regionsInBand.filter(r => regionFullyInsideRows(r, rows, size));
      const partial = regionsWithCandidates.filter(r => !regionFullyInsideRows(r, rows, size));

      // One budget for the band, from every region that reaches into it. An
      // inexact contribution makes it fail, and a set of contributions that does
      // not account for the band's remaining stars does too: both mean there is
      // no exact figure to subtract.
      const built = buildBandBudget(state, boardBand, regionsInBand, starsPerLine, starsStillNeededInBand);
      if ('error' in built) continue;
      if (built.budget.remainingForTarget !== 0) continue;
      const budget = built.budget;

      for (const target of partial) {
        const otherPartial = partial.filter(r => r !== target);

        const candInTargetBand = getCandidatesInRegionAndRows(target, rows, state);
        if (candInTargetBand.length === 0) continue;

        // What the target must still place here: its own exact contribution,
        // which the sentence lists with the others.
        const contribution = budget.contributions.find((c) => c.region === target.id);
        if (!contribution) continue;
        const starsRemainingInR = contribution.stars;

        let value: 'star' | 'cross';
        if (starsRemainingInR === 0) value = 'cross';
        else if (starsRemainingInR === candInTargetBand.length) value = 'star';
        else continue;

        const targetCellsInBand = getAllCellsOfRegionInBand(target, band, state);
        const starsInTargetBand = countStarsInUnit(state, targetCellsInBand);

        const explanation = buildB1Explanation(
          band,
          fullInside,
          otherPartial,
          target,
          starsRemainingInR,
          regionsWithCandidates,
          state,
          candInTargetBand,
          { bandStars: rowsStarsNeeded, starsAlreadyInBand, byRegion: remainingInBand }
        );

        applications.push({
          claims: buildClaims(budget, target, candInTargetBand, value, starsInTargetBand),
          schemaId: 'B1_exclusiveRegions_rowBand',
          params: {
            rows,
            targetRegionId: target.id,
            starsInBand: starsRemainingInR,
            regionCount: regionsWithCandidates.length,
            starsAlreadyInBand,
            bandStars: rowsStarsNeeded,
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
