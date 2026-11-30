/**
 * A1 – Row-Band vs Regions Star-Budget Squeeze
 *
 * Given a band of rows, every region that reaches into it must place a fixed
 * number of its stars there. When those numbers are settled by counting
 * (`exactRegionBandQuota`), the band's remaining stars minus the exact
 * contributions of the other regions leaves exactly what the target region must
 * place here. If that figure equals the target's candidate count, every
 * candidate is a star; if it is zero, every candidate is a cross.
 *
 * The subtraction is only sound on exact figures. `getRegionBandQuota` answers
 * with a *lower bound* from a placement search, and subtracting a lower bound
 * leaves an upper bound, so the old body had to classify quotas as "known" or
 * "computed" and refuse the computed ones. `buildBandBudget` states the rule
 * instead: it is built from exact contributions, returns an error when one of
 * them is not exact, and carries the numbers the sentence prints (see
 * `explanation/claims.ts`). A band whose other regions cannot be counted
 * exactly is therefore refused, not explained with a guess.
 *
 * Priority: 2 (after E1)
 */

import type { Schema, SchemaContext, SchemaApplication, ExplanationInstance, ExplanationStepKind, DeductionType } from '../types';
import type { CellId, Region, RowBand } from '../model/types';
import { CellState } from '../model/types';
import {
  computeRemainingStarsInBand,
  enumerateRowBands,
  exactRegionBandQuota,
} from '../helpers/bandHelpers';
import type { BaseRegionBandInfo } from '../helpers/bandBudgetTypes';
import { buildBandBudget } from '../explanation/claims';
import type { Band, BandBudget, CellClaim } from '../explanation/claims';

type QuotaReason = 'allCandidatesInBand' | 'allGlobalCandidatesForced' | 'computed';

interface RowBandRegionInfo extends BaseRegionBandInfo {
  /** Unknown cells of the region inside the band. */
  candidates: CellId[];
  /** The region's in-band quota, or null when counting does not settle it. */
  exact: { quota: number; reason: 'satisfied' | 'confined' | 'allCandidatesForced' } | null;
}

function legacyQuotaReason(info: RowBandRegionInfo): QuotaReason {
  if (info.exact?.reason === 'confined') return 'allCandidatesInBand';
  if (info.exact?.reason === 'allCandidatesForced') return 'allGlobalCandidatesForced';
  return 'computed';
}

/** The legacy step list, kept until every schema is ported to claims. */
function buildA1Explanation(
  band: RowBand,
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
        band: { kind: 'rowBand', rows: band.rows },
        starsNeeded: band.rows.length * starsPerLine,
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
        quotaReason: legacyQuotaReason(info as RowBandRegionInfo),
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

  return { schemaId: 'A1_rowBand_regionBudget', steps };
}

/**
 * One claim per marking. The reason carries the budget the figure came from, so
 * the sentence is rendered from those numbers rather than restated from prose.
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
      // render.ts prints "must all be stars" whenever the cell count equals the
      // band's need, whatever the claim's value is. A cross whose candidate
      // count hits that coincidence therefore states the target's own figure
      // instead of printing the opposite conclusion.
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
 * A1 Schema implementation
 */
export const A1Schema: Schema = {
  id: 'A1_rowBand_regionBudget',
  kind: 'bandBudget',
  priority: 2,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const applications: SchemaApplication[] = [];
    const { state } = ctx;
    const { size, starsPerLine } = state;

    for (const band of enumerateRowBands(state)) {
      const startRow = band.rows[0];
      const endRow = band.rows[band.rows.length - 1];
      const needInBand = computeRemainingStarsInBand(band, state);
      if (needInBand <= 0) continue;
      const boardBand: Band = { kind: 'rowBand', indices: band.rows };

      // One pass over the regions that reach into the band. A region whose
      // in-band quota counting cannot settle is kept with `exact: null`, because
      // it still has to appear in the budget, and the budget is what refuses the
      // band.
      const infos: RowBandRegionInfo[] = [];
      for (const region of state.regions) {
        let anyInBand = false;
        let allInBand = true;
        let starsInBand = 0;
        let starsInRegion = 0;
        let allCandidatesCount = 0;
        const candidates: CellId[] = [];

        for (const cellId of region.cells) {
          const row = Math.floor(cellId / size);
          const inBand = row >= startRow && row <= endRow;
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

      // One budget for the band, built from every region that reaches into it.
      // `buildBandBudget` returns an error when any of those contributions is not
      // exact by counting: that region's figure could only be a lower bound, and
      // subtracting a lower bound leaves an upper bound. `remainingForTarget`
      // must be zero as well - the contributions have to account for the band's
      // remaining stars exactly, or the figure the target gets is not a total.
      const regionsInBand = infos.map((info) => info.region);
      const built = buildBandBudget(state, boardBand, regionsInBand, starsPerLine, needInBand);
      if ('error' in built) continue;
      if (built.budget.remainingForTarget !== 0) continue;
      const budget = built.budget;

      for (const target of partialInfos) {
        if (target.remainingInRegion <= 0) continue;
        const candInTargetBand = target.candidates;
        if (candInTargetBand.length === 0) continue;

        // What the target must still place here: its own exact contribution. The
        // sentence lists it with the others, so the reader can add the band up.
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
          schemaId: 'A1_rowBand_regionBudget',
          params: { rows: band.rows, targetRegionId: target.region.id, starsInBand: starsForTarget },
          deductions: candInTargetBand.map((cell) => ({
            cell,
            type: (value === 'star' ? 'forceStar' : 'forceEmpty') as DeductionType,
          })),
          explanation: buildA1Explanation(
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
