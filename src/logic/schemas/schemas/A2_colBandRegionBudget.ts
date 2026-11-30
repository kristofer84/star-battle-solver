/**
 * A2 – Column-Band vs Regions Star-Budget Squeeze
 *
 * Symmetric to A1, with columns: the band's remaining stars minus the exact
 * contributions of the other regions reaching into it is what the target region
 * must place here. Equal to the target's candidate count, every candidate is a
 * star; zero, every candidate is a cross. See A1 for why the quota has to come
 * from `exactRegionBandQuota` through `buildBandBudget` rather than from
 * `getRegionBandQuota`, which returns a lower bound.
 *
 * Priority: 2 (after E1, same as A1)
 */

import type { Schema, SchemaContext, SchemaApplication, ExplanationInstance, ExplanationStepKind, DeductionType } from '../types';
import type { CellId, ColumnBand, Region } from '../model/types';
import { CellState } from '../model/types';
import {
  computeRemainingStarsInBand,
  enumerateColumnBands,
  exactRegionBandQuota,
} from '../helpers/bandHelpers';
import type { BaseRegionBandInfo } from '../helpers/bandBudgetTypes';
import { buildBandBudget } from '../explanation/claims';
import type { Band, BandBudget, CellClaim } from '../explanation/claims';

type QuotaReason = 'allCandidatesInBand' | 'allGlobalCandidatesForced' | 'computed';

interface ColBandRegionInfo extends BaseRegionBandInfo {
  /** Unknown cells of the region inside the band. */
  candidates: CellId[];
  /** The region's in-band quota, or null when counting does not settle it. */
  exact: { quota: number; reason: 'satisfied' | 'confined' | 'allCandidatesForced' } | null;
}

function legacyQuotaReason(info: ColBandRegionInfo): QuotaReason {
  if (info.exact?.reason === 'confined') return 'allCandidatesInBand';
  if (info.exact?.reason === 'allCandidatesForced') return 'allGlobalCandidatesForced';
  return 'computed';
}

/** The legacy step list, kept until every schema is ported to claims. */
function buildA2Explanation(
  band: ColumnBand,
  fullInside: Region[],
  otherPartialInfos: BaseRegionBandInfo[],
  target: Region,
  starsRemaining: number,
  starsPerLine: number,
): ExplanationInstance {
  const steps: ExplanationInstance['steps'] = [
    {
      kind: 'countStarsInBand' as ExplanationStepKind,
      entities: {
        band: { kind: 'colBand', cols: band.cols },
        starsNeeded: band.cols.length * starsPerLine,
      },
    },
  ];

  if (fullInside.length > 0) {
    steps.push({
      kind: 'countRegionQuota' as ExplanationStepKind,
      entities: {
        regions: fullInside.map(r => ({ kind: 'region', regionId: r.id })),
        totalStars: fullInside.reduce((sum, r) => sum + r.starsRequired, 0),
      },
    });
  }

  for (const info of otherPartialInfos) {
    // A region that puts no stars in the band adds nothing to the sum; saying so
    // makes the reader check arithmetic that is not part of the argument.
    if (info.quota === 0 && info.starsInBand === 0) continue;
    steps.push({
      kind: 'partialRegionBandQuota' as ExplanationStepKind,
      entities: {
        regionId: info.region.id,
        quota: info.quota,
        starsInBand: info.starsInBand,
        quotaReason: legacyQuotaReason(info as ColBandRegionInfo),
        // Every quota this schema now uses is exact by counting, so the sentence
        // never has to hedge with "at least".
        quotaIsLowerBound: false,
      },
    });
  }

  steps.push({
    kind: 'countRemainingStars' as ExplanationStepKind,
    entities: {
      remainingStars: starsRemaining,
      targetRegion: { kind: 'region', regionId: target.id },
    },
  });

  return { schemaId: 'A2_colBand_regionBudget', steps };
}

/**
 * One claim per marking, carrying the budget the figure came from.
 */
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
      // See A1: render.ts prints "must all be stars" whenever the cell count
      // equals the band's need, whatever the claim's value is, so a cross that
      // hits that coincidence states the target's own figure instead.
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
 * A2 Schema implementation
 */
export const A2Schema: Schema = {
  id: 'A2_colBand_regionBudget',
  kind: 'bandBudget',
  priority: 2,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const applications: SchemaApplication[] = [];
    const { state } = ctx;
    const { size, starsPerLine } = state;

    for (const band of enumerateColumnBands(state)) {
      const startCol = band.cols[0];
      const endCol = band.cols[band.cols.length - 1];
      const needInBand = computeRemainingStarsInBand(band, state);
      if (needInBand <= 0) continue;
      const boardBand: Band = { kind: 'colBand', indices: band.cols };

      const infos: ColBandRegionInfo[] = [];
      for (const region of state.regions) {
        let anyInBand = false;
        let allInBand = true;
        let starsInBand = 0;
        let starsInRegion = 0;
        let allCandidatesCount = 0;
        const candidates: CellId[] = [];

        for (const cellId of region.cells) {
          const col = cellId % size;
          const inBand = col >= startCol && col <= endCol;
          if (inBand) anyInBand = true;
          else allInBand = false;

          const cellState = state.cellStates[cellId];
          if (cellState === CellState.Star) {
            starsInRegion += 1;
            if (inBand) starsInBand += 1;
          } else if (cellState === CellState.Unknown) {
            allCandidatesCount += 1;
            if (inBand) candidates.push(cellId);
          }
        }

        if (!anyInBand) continue;
        const exact = exactRegionBandQuota(state, region, band);

        infos.push({
          region,
          isFullInside: allInBand,
          starsInBand,
          candidatesInBandCount: candidates.length,
          allCandidatesCount,
          starsInRegion,
          remainingInRegion: region.starsRequired - starsInRegion,
          // The legacy step list reads `quota`; it is only rendered when the
          // budget below succeeded, which means this one is exact.
          quota: exact?.quota ?? starsInBand,
          candidates,
          exact,
        });
      }

      const fullInsideInfos = infos.filter((info) => info.isFullInside);
      const partialInfos = infos.filter((info) => !info.isFullInside);
      if (partialInfos.length === 0) continue;

      // One budget for the band, from every region that reaches into it. An
      // inexact contribution (a search lower bound) makes it fail, and so does a
      // set of contributions that does not account for the band's remaining
      // stars: either way there is no exact figure to state.
      const regionsInBand = infos.map((info) => info.region);
      const built = buildBandBudget(state, boardBand, regionsInBand, starsPerLine, needInBand);
      if ('error' in built) continue;
      if (built.budget.remainingForTarget !== 0) continue;
      const budget = built.budget;

      for (const target of partialInfos) {
        if (target.remainingInRegion <= 0) continue;
        const candInTargetBand = target.candidates;
        if (candInTargetBand.length === 0) continue;

        const contribution = budget.contributions.find((c) => c.region === target.region.id);
        if (!contribution) continue;
        const starsForTarget = contribution.stars;

        let value: 'star' | 'cross';
        if (starsForTarget === 0) value = 'cross';
        else if (starsForTarget === candInTargetBand.length) value = 'star';
        else continue;

        const otherPartialInfos = partialInfos.filter((info) => info.region !== target.region);
        applications.push({
          claims: buildClaims(budget, target.region, candInTargetBand, value, target.starsInBand),
          schemaId: 'A2_colBand_regionBudget',
          params: { cols: band.cols, targetRegionId: target.region.id, starsInBand: starsForTarget },
          deductions: candInTargetBand.map((cell) => ({
            cell,
            type: (value === 'star' ? 'forceStar' : 'forceEmpty') as DeductionType,
          })),
          explanation: buildA2Explanation(
            band,
            fullInsideInfos.map((info) => info.region),
            otherPartialInfos,
            target.region,
            starsForTarget,
            starsPerLine,
          ),
        });
      }
    }

    return applications;
  },
};
