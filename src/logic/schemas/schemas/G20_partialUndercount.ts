/**
 * G20 – Partial Undercount (the star side of a saturated band)
 *
 * G6 states the cross side of the band-saturation rule. This is the other side
 * of the same arithmetic, and it was the half of the deleted
 * `techniques/partialUndercounting.ts` that G6's port left in a technique file.
 *
 * For a band B of one to four rows (or columns) and every region R:
 *
 *   minInBand(R) = max(0, R.remaining − maxPackableOutside(R, B))
 *
 * is the number of stars R has no choice but to place inside B, and
 *
 *   Σ minInBand(R) ≤ cap(B) = Σ (starsPerLine − stars already in B)
 *
 * always holds. When the two are equal, every minimum is exact: no region can
 * place fewer stars in B than its minimum, and the minimums already use up the
 * band. A region whose in-band candidates are exactly its minimum therefore has
 * no other cell for them, so all of those candidates are stars.
 *
 * Soundness: `maxPackableStars` never over-estimates what a set can hold, so each
 * minimum is a lower bound; the realised in-band counts are at least the
 * minimums and at most the band's quota, so a tight sum pins every one of them at
 * its computed value. `canPackTogether` is the guard the old body had: if the
 * in-band candidates cannot be stars at the same time the board is broken and the
 * batch is not reported.
 *
 * It is not G5_undercount. G5 intersects one row or column with a group of one to
 * three regions, and both of its caps come from that intersection; it needs no
 * band quota and it fires where the band arithmetic has nothing to say. This rule
 * ranges over bands of up to four units and over the *sum* of the per-region
 * minima, which is what makes "the minimum is exact" available. Where a band of
 * one unit and a single region both apply they agree, and G5 runs first (priority
 * 7 against 20), so this schema adds the wider bands and the multi-region sums.
 *
 * What is not carried over: nothing. The old body had no search in it — it ran on
 * capacity bounds and confinement alone — so the port keeps every case and adds
 * no solution count.
 *
 * Tier 2, priority 20: the counting family, beside G6 at priority 8. It is the
 * same loop over the same 385 bands, so it states what it finds rather than
 * stopping at the first hit, and the runtime takes the largest forced-star set
 * first, as the old body did.
 */

import type { Schema, SchemaContext, SchemaApplication, ExplanationInstance, SchemaDeduction } from '../types';
import type { BoardState, CellId } from '../model/types';
import { CellState } from '../model/types';
import type { Band, BandBudget, CellClaim } from '../explanation/claims';
import {
  buildPackingView,
  canPackTogether,
  isViableStarCandidate,
  maxPackableStars,
  starCountInLine,
  starCountInRegion,
  type PackingView,
} from '../helpers/packingCapacity';

/** Largest band this rule enumerates; the old body used the same bound. */
const MAX_BAND_SIZE = 4;

interface RegionQuota {
  regionId: number;
  remaining: number;
  candidates: CellId[];
}

interface Contribution {
  regionId: number;
  remaining: number;
  minIn: number;
  maxOut: number;
}

interface BandCandidate {
  kind: 'row' | 'column';
  indices: number[];
  bandStars: number;
  contributions: Contribution[];
  /** Regions whose in-band candidates are exactly their minimum. */
  tightRegions: number[];
  forcedStars: CellId[];
}

function combinations<T>(items: T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (k > items.length) return [];
  const [first, ...rest] = items;
  const withFirst = combinations(rest, k - 1).map((combo) => [first, ...combo]);
  const withoutFirst = combinations(rest, k);
  return [...withFirst, ...withoutFirst];
}

/** A cell is inside the band when its row (or column) is one of the indices. */
function inBand(
  kind: 'row' | 'column',
  indexSet: Set<number>,
  cellId: CellId,
  size: number,
): boolean {
  return indexSet.has(kind === 'row' ? Math.floor(cellId / size) : cellId % size);
}

/**
 * The band budget the saturated band states, in the claim model's currency.
 *
 * `stars` is the region's minimum in the band (`minIn`), and it is `exact` only
 * because the minima sum to the band's whole quota - the check the rule already
 * made before it emitted anything. That is the one place a lower bound may be
 * spent as a total: when the sum closes on `needInBand`.
 */
function buildBudget(state: BoardState, candidate: BandCandidate): BandBudget {
  const indexSet = new Set(candidate.indices);
  const inBandCell = (cellId: CellId): boolean =>
    inBand(candidate.kind, indexSet, cellId, state.size);

  let placedInBand = 0;
  for (let cellId = 0; cellId < state.size * state.size; cellId += 1) {
    if (inBandCell(cellId) && state.cellStates[cellId] === CellState.Star) placedInBand += 1;
  }

  const contributions = candidate.contributions.map((contribution) => {
    const region = state.regions.find((entry) => entry.id === contribution.regionId);
    const placed = region
      ? region.cells.filter(
          (cellId) => inBandCell(cellId) && state.cellStates[cellId] === CellState.Star,
        ).length
      : 0;
    return { region: contribution.regionId, stars: contribution.minIn, placed, exact: true };
  });

  const committed = contributions.reduce((sum, contribution) => sum + contribution.stars, 0);
  return {
    band: candidate.kind === 'row'
      ? { kind: 'rowBand', indices: candidate.indices } as Band
      : { kind: 'colBand', indices: candidate.indices } as Band,
    needInBand: candidate.bandStars,
    placedInBand,
    contributions,
    remainingForTarget: candidate.bandStars - committed,
  };
}

function buildExplanation(candidate: BandCandidate): ExplanationInstance {
  return {
    schemaId: 'G20_partialUndercount',
    steps: [
      {
        kind: 'saturateBand',
        entities: {
          band:
            candidate.kind === 'row'
              ? { kind: 'rowBand', rows: candidate.indices }
              : { kind: 'colBand', cols: candidate.indices },
          bandStars: candidate.bandStars,
          contributions: candidate.contributions,
          regions: candidate.contributions.map((entry) => ({ kind: 'region', regionId: entry.regionId })),
          starRegions: candidate.tightRegions,
          forcedStars: candidate.forcedStars,
          // Highlighted by runtime.ts: the cells the rule reads.
          cells: candidate.forcedStars,
        },
      },
    ],
  };
}

export const G20Schema: Schema = {
  id: 'G20_partialUndercount',
  kind: 'bandBudget',
  priority: 20,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state } = ctx;
    const view: PackingView = buildPackingView(state);

    const regionQuotas: RegionQuota[] = state.regions.map((region) => ({
      regionId: region.id,
      remaining: Math.max(0, region.starsRequired - starCountInRegion(view, region.id)),
      candidates: region.cells.filter((cellId) => isViableStarCandidate(state, view, cellId)),
    }));

    const candidates: BandCandidate[] = [];
    const seen = new Set<string>();

    for (const kind of ['row', 'column'] as const) {
      const count = state.size;
      const indices = Array.from({ length: count }, (_, index) => index);
      const maxBandSize = Math.min(MAX_BAND_SIZE, count);

      for (let bandSize = 1; bandSize <= maxBandSize; bandSize += 1) {
        for (const band of combinations(indices, bandSize)) {
          const indexSet = new Set(band);
          const bandStars = band.reduce(
            (sum, index) => sum + Math.max(0, state.starsPerLine - starCountInLine(view, kind, index)),
            0,
          );
          if (bandStars <= 0) continue;

          let totalMin = 0;
          let usable = true;
          const contributions: Contribution[] = [];

          for (const quota of regionQuotas) {
            if (quota.remaining <= 0) continue;
            // A region that still needs stars but has no candidate left is a
            // broken board: its "minimum" is an artefact of the emptiness.
            if (quota.candidates.length === 0) {
              usable = false;
              break;
            }
            const outside = quota.candidates.filter(
              (cellId) => !inBand(kind, indexSet, cellId, state.size),
            );
            const maxOut = maxPackableStars(view, outside, quota.remaining);
            const minIn = Math.max(0, quota.remaining - maxOut);
            if (minIn === 0) continue;
            contributions.push({
              regionId: quota.regionId,
              remaining: quota.remaining,
              minIn,
              maxOut,
            });
            totalMin += minIn;
            // The minimums can only grow, so an overrun is final.
            if (totalMin > bandStars) {
              usable = false;
              break;
            }
          }
          if (!usable || totalMin !== bandStars) continue;

          const forcedStars: CellId[] = [];
          const tightRegions: number[] = [];

          for (const contribution of contributions) {
            if (contribution.minIn <= 0) continue;
            const quota = regionQuotas.find((entry) => entry.regionId === contribution.regionId);
            if (!quota) continue;
            const inside = quota.candidates.filter((cellId) =>
              inBand(kind, indexSet, cellId, state.size),
            );
            if (inside.length !== contribution.minIn) continue;
            if (!canPackTogether(view, inside)) continue;
            forcedStars.push(...inside);
            tightRegions.push(contribution.regionId);
          }
          if (forcedStars.length === 0) continue;

          const key = `${kind}:${band.join(',')}:${[...forcedStars].sort((a, b) => a - b).join(',')}`;
          if (seen.has(key)) continue;
          seen.add(key);

          candidates.push({
            kind,
            indices: band,
            bandStars,
            contributions,
            tightRegions,
            forcedStars,
          });
        }
      }
    }

    // The old body kept the hint with the largest star set, then the narrowest
    // band. The runtime reads the first application, so sort.
    candidates.sort((a, b) => {
      if (b.forcedStars.length !== a.forcedStars.length) {
        return b.forcedStars.length - a.forcedStars.length;
      }
      if (a.indices.length !== b.indices.length) return a.indices.length - b.indices.length;
      if (a.kind !== b.kind) return a.kind === 'row' ? -1 : 1;
      return a.indices[0] - b.indices[0];
    });

    return candidates.map((candidate): SchemaApplication => {
      const byRegion = new Map<number, CellId[]>();
      for (const cellId of candidate.forcedStars) {
        const regionId = view.regionByCell[cellId];
        const list = byRegion.get(regionId);
        if (list) list.push(cellId);
        else byRegion.set(regionId, [cellId]);
      }

      const deductions: SchemaDeduction[] = [
        // One set fact per tight region: exactly its in-band candidates are stars.
        ...[...byRegion.entries()].map(
          ([, cells]): SchemaDeduction => ({
            kind: 'exclusive-set',
            cells,
            starsRequired: cells.length,
          }),
        ),
        ...candidate.forcedStars.map((cellId): SchemaDeduction => ({ cell: cellId, type: 'forceStar' })),
      ];

      // Every forced star is a saturation claim over the band: the band needs
      // these stars, and the per-region minima already fill that need.
      const budget = buildBudget(state, candidate);
      const claims: CellClaim[] = candidate.forcedStars.map((cellId) => ({
        cell: cellId,
        value: 'star',
        reason: { kind: 'saturation', budget, cells: candidate.forcedStars },
      }));

      return {
        schemaId: 'G20_partialUndercount',
        claims,
        params: {
          bandKind: candidate.kind,
          bandIndices: candidate.indices,
          bandStars: candidate.bandStars,
          contributions: candidate.contributions,
          tightRegions: candidate.tightRegions,
          forcedStars: candidate.forcedStars,
        },
        deductions,
        explanation: buildExplanation(candidate),
      };
    });
  },
};
