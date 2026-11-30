/**
 * G6 – Overcount
 *
 * The counting rule that turns a band's budget into crosses. For a band B of one
 * to four rows (or columns) and every region R:
 *
 *   minInBand(R) = max(0, R.remaining − maxPackableOutside(R, B))
 *
 * is the number of stars R has no choice but to place inside B: whatever R does
 * with its stars, at most `maxPackableOutside` of them fit outside the band.
 * Those minimums cannot add up to more than the band can hold:
 *
 *   Σ minInBand(R) ≤ cap(B) = Σ (starsPerLine − stars already in B)
 *
 * When the two are equal the band is saturated by contributions it cannot avoid,
 * so a region that can place all of its stars outside must do so: its cells
 * inside the band are crosses.
 *
 * This is the same rule as the deleted `techniques/overcounting.ts`, which held
 * both bodies: the strict case (perfect confinement, so `minInBand(R)` is the
 * whole remaining quota) and the partial case (the same minimum computed with a
 * capacity bound). They are one rule with the full case as the degenerate
 * partial case. Here it is once, in the general form: full confinement is what
 * `maxPackableOutside = 0` means, and the strict body's extra guard (a region
 * that still needs stars but has no candidate left kills the band) is kept,
 * because a band whose minimums look saturated only because a region is empty is
 * a broken board, not a deduction.
 *
 * What is not ported: nothing in either body counts solutions; both already ran
 * on capacity and confinement alone. The cross set is the cross side of the
 * rule; its star side is G20_partialUndercount, the same arithmetic read the
 * other way (a region whose in-band candidates exactly equal its minimum must
 * place all of them). They are two schemas because they emit different marks
 * from the same enumeration, not two implementations of one rule.
 *
 * Tier 2, priority 8: the counting family, after G5.
 */

import type { Schema, SchemaContext, SchemaApplication, SchemaDeduction } from '../types';
import type { CellClaim } from '../explanation/claims';
import type { BoardState, CellId } from '../model/types';
import { CellState } from '../model/types';
import {
  buildPackingView,
  isViableStarCandidate,
  maxPackableStars,
  starCountInLine,
} from '../helpers/packingCapacity';

/** Largest band this rule enumerates; the old bodies used the same bound. */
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
  zeroRegions: number[];
  forcedEmpty: CellId[];
}

function combinations<T>(items: T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (k > items.length) return [];
  const [first, ...rest] = items;
  const withFirst = combinations(rest, k - 1).map((combo) => [first, ...combo]);
  const withoutFirst = combinations(rest, k);
  return [...withFirst, ...withoutFirst];
}

function unitCells(state: BoardState, kind: 'row' | 'column', index: number): CellId[] {
  return kind === 'row' ? state.rows[index].cells : state.cols[index].cells;
}

/** A cell is inside the band when its row (or column) is one of the indices. */
function inBand(
  state: BoardState,
  kind: 'row' | 'column',
  indexSet: Set<number>,
  cellId: CellId,
): boolean {
  const position = kind === 'row' ? Math.floor(cellId / state.size) : cellId % state.size;
  return indexSet.has(position);
}

/**
 * The typed reason for the crosses: the band's mandatory regional contributions
 * already fill it, so a region with nothing mandatory there must spend its stars
 * outside.
 *
 * `minIn`/`maxOut` are lower/upper bounds, not exact quotas, so this is not a
 * `BandBudget` and not a `saturation`: the renderer says "at least", which is
 * what the packing capacity proved.
 */
function buildClaims(candidate: BandCandidate): CellClaim[] {
  const band = candidate.kind === 'row'
    ? { kind: 'rowBand' as const, indices: candidate.indices }
    : { kind: 'colBand' as const, indices: candidate.indices };
  return candidate.forcedEmpty.map((cell) => ({
    cell,
    value: 'cross' as const,
    reason: {
      kind: 'bandFill' as const,
      band,
      needInBand: candidate.bandStars,
      contributions: candidate.contributions.map((entry) => ({
        region: entry.regionId,
        need: entry.remaining,
        minIn: entry.minIn,
        maxOut: entry.maxOut,
      })),
      zeroRegions: candidate.zeroRegions,
      cells: candidate.forcedEmpty,
    },
  }));
}

export const G6Schema: Schema = {
  id: 'G6_overcount',
  kind: 'bandBudget',
  priority: 8,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state } = ctx;
    const view = buildPackingView(state);

    const regionQuotas: RegionQuota[] = state.regions.map((region) => ({
      regionId: region.id,
      remaining: Math.max(0, region.starsRequired - (view.regionStars.get(region.id) ?? 0)),
      candidates: region.cells.filter((cellId) => isViableStarCandidate(state, view, cellId)),
    }));

    const candidates: BandCandidate[] = [];
    const seen = new Set<string>();
    // Many bands give a region the same outside cell set (bands that differ only
    // in rows the region does not reach). The capacity is a pure function of
    // that set and the region quota, so it is computed once per distinct set.
    const maxOutCache = new Map<string, number>();

    for (const kind of ['row', 'column'] as const) {
      const count = state.size;
      const indices = Array.from({ length: count }, (_, index) => index);
      const maxBandSize = Math.min(MAX_BAND_SIZE, count);

      for (let bandSize = 1; bandSize <= maxBandSize; bandSize += 1) {
        for (const band of combinations(indices, bandSize)) {
          const indexSet = new Set(band);
          const bandStars = band.reduce(
            (sum, index) =>
              sum + Math.max(0, state.starsPerLine - starCountInLine(view, kind, index)),
            0,
          );
          if (bandStars <= 0) continue;

          // Mandatory in-band contribution of every region; bail as soon as the
          // minimums overrun the band, they can never come back down.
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
              (cellId) => !inBand(state, kind, indexSet, cellId),
            );
            const key = `${quota.regionId}:${outside.join(',')}`;
            const cached = maxOutCache.get(key);
            const maxOut = cached !== undefined
              ? cached
              : maxPackableStars(view, outside, quota.remaining);
            if (cached === undefined) maxOutCache.set(key, maxOut);
            const minIn = Math.max(0, quota.remaining - maxOut);
            if (minIn === 0) continue;
            contributions.push({
              regionId: quota.regionId,
              remaining: quota.remaining,
              minIn,
              maxOut,
            });
            totalMin += minIn;
            if (totalMin > bandStars) {
              usable = false;
              break;
            }
          }
          if (!usable || totalMin !== bandStars) continue;

          const minInByRegion = new Map(
            contributions.map((entry) => [entry.regionId, entry.minIn] as const),
          );

          // Regions that still need stars but can place every one of them
          // outside the band: their cells here cannot be stars.
          const zeroRegions: number[] = [];
          for (const quota of regionQuotas) {
            if (quota.remaining <= 0) continue;
            if ((minInByRegion.get(quota.regionId) ?? 0) > 0) continue;
            zeroRegions.push(quota.regionId);
          }

          const forcedEmpty: CellId[] = [];
          for (const index of band) {
            for (const cellId of unitCells(state, kind, index)) {
              if (state.cellStates[cellId] !== CellState.Unknown) continue;
              if ((minInByRegion.get(view.regionByCell[cellId]) ?? 0) > 0) continue;
              forcedEmpty.push(cellId);
            }
          }
          if (forcedEmpty.length === 0) continue;

          const key = `${kind}:${band.join(',')}:${[...forcedEmpty].sort((a, b) => a - b).join(',')}`;
          if (seen.has(key)) continue;
          seen.add(key);

          candidates.push({
            kind,
            indices: band,
            bandStars,
            contributions,
            zeroRegions,
            forcedEmpty,
          });
        }
      }
    }

    // The old bodies preferred the largest cross set, then the narrowest band.
    candidates.sort((a, b) => {
      if (b.forcedEmpty.length !== a.forcedEmpty.length) {
        return b.forcedEmpty.length - a.forcedEmpty.length;
      }
      if (a.indices.length !== b.indices.length) return a.indices.length - b.indices.length;
      if (a.kind !== b.kind) return a.kind === 'row' ? -1 : 1;
      return a.indices[0] - b.indices[0];
    });

    return candidates.map((candidate): SchemaApplication => {
      const deductions: SchemaDeduction[] = candidate.forcedEmpty.map(
        (cellId): SchemaDeduction => ({ cell: cellId, type: 'forceEmpty' }),
      );

      return {
        schemaId: 'G6_overcount',
        params: {
          bandKind: candidate.kind,
          bandIndices: candidate.indices,
          bandStars: candidate.bandStars,
          contributions: candidate.contributions,
          zeroRegions: candidate.zeroRegions,
          forcedEmpty: candidate.forcedEmpty,
        },
        deductions,
        claims: buildClaims(candidate),
      };
    });
  },
};
