/**
 * G15 – Locked Outside Footprint
 *
 * The companion of G6_overcount on the other side of a saturated band. Once a
 * band B of one to four rows (or columns) is saturated by the mandatory
 * contributions of its regions,
 *
 *   Σ minInBand(R) = cap(B)   with   minInBand(R) = max(0, R.remaining − maxPackableOutside(R, B))
 *
 * every region contributes exactly `minInBand(R)` stars inside B and exactly
 * `outside(R) = R.remaining − minInBand(R)` outside it. Those outside stars must
 * land in S, the region's still-viable cells outside the band.
 *
 * Two conclusions follow, and the first one is checked first, as the deleted
 * `techniques/lockedOutsideFootprint.ts` did:
 *
 *   - `|S| = outside(R)` — the region has no slack, so every cell of S is a star.
 *   - `|S| > outside(R)` — a cell C outside S is a cross when fewer than
 *     `outside(R)` members of S are non-adjacent to it: a star at C blocks the
 *     ones it touches, leaving too few cells for the stars the region must place
 *     outside. For `outside(R) = 1` that reads "C touches every member of S",
 *     for `outside(R) = 2` with `|S| = 2` it is the standard pair exclusion.
 *
 * Soundness: `maxPackableStars` never under-estimates what a set can hold (see
 * `helpers/packingCapacity.ts`), so `minInBand(R)` is a lower bound on the stars
 * R must place in B. The band's budget is the sum of those lower bounds, so none
 * of them can be exceeded by another region, which is what makes each
 * contribution exactly its minimum and each outside quota exact. The footprint
 * argument then only uses adjacency, which is a real constraint on every
 * solution. As with every schema, nothing here claims forcedness on its own:
 * `verifyAndBuildSchemaHint` runs `countSolutions` before a hint is shown.
 *
 * Deduction shape: the cell marks, plus the fact that justifies a cross — the
 * locked region's "exactly `outside(R)` of these cells are stars" as an
 * `exclusive-set`. Callers that only read cell marks ignore it; it is what the
 * deduction pool in `specs/schema-engine.md` tier 4 will consume. The star side
 * emits cell marks only, since there the wide fact would restate them.
 *
 * Tier 3, priority 15: the counting family, after the tier-2 projection and set
 * rules, which is where `specs/schema-engine.md` §3 places this rule.
 */

import type {
  Schema,
  SchemaContext,
  SchemaApplication,
  ExplanationInstance,
  SchemaDeduction,
} from '../types';
import type { BoardState, CellId } from '../model/types';
import { CellState, cellIdToCoord } from '../model/types';
import type { CellClaim } from '../explanation/claims';
import {
  buildPackingView,
  isViableStarCandidate,
  maxPackableStars,
  starCountInLine,
} from '../helpers/packingCapacity';
import { areAdjacent } from '../helpers/cellHelpers';

/** Largest band this rule enumerates; the deleted technique used the same bound. */
const MAX_BAND_SIZE = 4;

interface RegionQuota {
  regionId: number;
  remaining: number;
  candidates: CellId[];
}

/** One region's share of a saturated band: how many of its stars must fall outside. */
interface OutsideContribution {
  regionId: number;
  remaining: number;
  minIn: number;
  /** `remaining − minIn`: the stars this region must place outside the band. */
  outsideRequired: number;
  /** The viable cells outside the band those stars can occupy. */
  outsideCandidates: CellId[];
}

interface BandCandidate {
  kind: 'row' | 'column';
  indices: number[];
  bandStars: number;
  contributions: OutsideContribution[];
  /** Regions whose outside candidates are exactly their outside quota. */
  starRegions: number[];
  forcedStars: CellId[];
  /** Regions whose locked outside set rules cells out. */
  lockedRegions: number[];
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

/** A cell is inside the band when its row (or column) is one of the indices. */
function inBand(
  state: BoardState,
  kind: 'row' | 'column',
  indexSet: Set<number>,
  cellId: CellId,
): boolean {
  const { row, col } = cellIdToCoord(cellId, state.size);
  return indexSet.has(kind === 'row' ? row : col);
}

/**
 * Cells outside a locked set that fewer than `required` of its members can
 * escape: a star there blocks enough of the set to starve the region.
 */
function lockedFootprintCrosses(
  state: BoardState,
  outsideCandidates: CellId[],
  required: number,
): CellId[] {
  const inSet = new Set(outsideCandidates);
  const crosses: CellId[] = [];

  for (let cellId = 0; cellId < state.size * state.size; cellId += 1) {
    if (state.cellStates[cellId] !== CellState.Unknown) continue;
    if (inSet.has(cellId)) continue;

    let reachable = 0;
    for (const candidate of outsideCandidates) {
      if (!areAdjacent(cellId, candidate, state.size)) {
        reachable += 1;
        if (reachable >= required) break; // enough room left, nothing is forced
      }
    }
    if (reachable < required) crosses.push(cellId);
  }

  return crosses;
}

function buildExplanation(candidate: BandCandidate): ExplanationInstance {
  const relevant =
    candidate.forcedStars.length > 0 ? candidate.starRegions : candidate.lockedRegions;
  const leads: Array<{ regionId: number; required: number; candidates: CellId[] }> =
    candidate.contributions
      .filter((entry) => relevant.includes(entry.regionId))
      .map((entry) => ({
        regionId: entry.regionId,
        required: entry.outsideRequired,
        candidates: entry.outsideCandidates,
      }));

  return {
    schemaId: 'G15_lockedOutsideFootprint',
    steps: [
      {
        kind: 'lockedFootprint',
        entities: {
          band:
            candidate.kind === 'row'
              ? { kind: 'rowBand', rows: candidate.indices }
              : { kind: 'colBand', cols: candidate.indices },
          bandStars: candidate.bandStars,
          contributions: candidate.contributions,
          outside: leads,
          starRegions: candidate.starRegions,
          lockedRegions: candidate.lockedRegions,
          forcedStars: candidate.forcedStars,
          forcedEmpty: candidate.forcedEmpty,
          case: candidate.forcedStars.length > 0 ? 'stars' : 'crosses',
          // Carried for the highlight builder in runtime.ts.
          regions: candidate.contributions.map((entry) => ({
            kind: 'region',
            regionId: entry.regionId,
          })),
        },
      },
    ],
  };
}

function buildDeductions(candidate: BandCandidate): SchemaDeduction[] {
  const deductions: SchemaDeduction[] = [];

  if (candidate.forcedStars.length > 0) {
    for (const cellId of candidate.forcedStars) {
      deductions.push({ cell: cellId, type: 'forceStar' });
    }
    return deductions;
  }

  for (const entry of candidate.contributions) {
    if (!candidate.lockedRegions.includes(entry.regionId)) continue;
    // "Exactly `outsideRequired` of these cells are stars" is what rules the
    // crosses out; callers that only read cell marks ignore it.
    deductions.push({
      kind: 'exclusive-set',
      cells: entry.outsideCandidates,
      starsRequired: entry.outsideRequired,
    });
  }

  for (const cellId of candidate.forcedEmpty) {
    deductions.push({ cell: cellId, type: 'forceEmpty' });
  }
  return deductions;
}

/**
 * The typed reasons for one band, or null when a cross cannot be justified.
 *
 * The band's star budget is not stated as a `BandBudget`: every contribution
 * here is `minIn(R) = rem(R) - maxPackableOutside(R, B)`, a lower bound that the
 * schema proves exact only because the minima sum to the band's need.
 * `buildBandBudget` certifies exactness from three closed cases (region
 * satisfied, confined to the band, all candidates forced) and refuses both
 * published positions of this rule - probing them returns
 * `{kind:'inexact', region}` for the above-minimum regions - so a budget claim
 * would either have to hand-certify the contributions or the rule would have to
 * stop firing. Neither is done here: the single-region consequences are stated
 * instead.
 *
 * Stars: no claim. The star consequence is "region R must place exactly its
 * outside quota outside the band, and its outside candidates are exactly that
 * many cells". The count that makes a cell a star is R's *outside* quota, not
 * R's remaining stars, and `unitQuota` states the latter; writing the outside
 * quota there would say "region D still needs 1 star and has only 1 cell left"
 * about a region that needs two. So the star applications keep the legacy
 * narrative rather than a sentence whose count is off.
 *
 * Crosses: a star at C leaves R fewer non-adjacent members of its outside set
 * than it must place there, which is `wouldStarve` with the survivor list the
 * footprint count computed.
 */
function footprintClaims(candidate: BandCandidate, state: BoardState): CellClaim[] | null {
  // The star side names the region's outside quota, which `unitQuota` cannot
  // state without misreporting the region's remaining stars; see the note above.
  if (candidate.forcedStars.length > 0) return null;

  const claims: CellClaim[] = [];
  for (const cellId of candidate.forcedEmpty) {
    let justified: CellClaim | null = null;
    for (const entry of candidate.contributions) {
      if (!candidate.lockedRegions.includes(entry.regionId)) continue;
      const survivors = entry.outsideCandidates.filter(
        (candidateCell) => !areAdjacent(cellId, candidateCell, state.size),
      );
      if (survivors.length >= entry.outsideRequired) continue;
      justified = {
        cell: cellId,
        value: 'cross',
        reason: {
          kind: 'wouldStarve',
          cell: cellId,
          unit: { kind: 'region', index: entry.regionId },
          needed: entry.outsideRequired,
          viable: survivors,
        },
      };
      break;
    }
    // A cross no single region's count explains is not stated; the application
    // keeps its legacy narrative rather than a claim that does not hold.
    if (!justified) return null;
    claims.push(justified);
  }
  return claims.length > 0 ? claims : null;
}

export const G15Schema: Schema = {
  id: 'G15_lockedOutsideFootprint',
  kind: 'bandBudget',
  priority: 15,
  tier: 3,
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
    // Bands that differ only in rows a region does not reach give it the same
    // outside set, so the capacity of that set is computed once per set.
    const maxOutCache = new Map<string, number>();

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

          // The mandatory in-band contribution of every region; bail as soon as
          // the minimums overrun the band, they can never come back down.
          //
          // Cheap prune first: `maxOut ≤ min(remaining, |outside|)`, so
          // `minIn ≥ max(0, remaining − |outside|)`, and those lower bounds
          // already overrunning the band means no capacity computation can save
          // it. Enumerating packings for 770 bands is what this rule costs, so
          // the bands that fail on cell counts alone pay for the cell counts.
          const outsideByRegion = new Map<number, CellId[]>();
          let lowerSum = 0;
          let usable = true;
          for (const quota of regionQuotas) {
            if (quota.remaining <= 0) continue;
            // A region that still needs stars but has no candidate left is a
            // broken board; its "minimum" is an artefact of the emptiness.
            if (quota.candidates.length === 0) {
              usable = false;
              break;
            }
            const outside = quota.candidates.filter(
              (cellId) => !inBand(state, kind, indexSet, cellId),
            );
            outsideByRegion.set(quota.regionId, outside);
            lowerSum += Math.max(0, quota.remaining - outside.length);
            if (lowerSum > bandStars) {
              usable = false;
              break;
            }
          }
          if (!usable) continue;

          let totalMin = 0;
          const contributions: OutsideContribution[] = [];
          for (const quota of regionQuotas) {
            if (quota.remaining <= 0) continue;
            const outside = outsideByRegion.get(quota.regionId) ?? [];
            const key = `${quota.regionId}:${outside.join(',')}`;
            const cached = maxOutCache.get(key);
            const maxOut = cached !== undefined
              ? cached
              : maxPackableStars(view, outside, quota.remaining);
            if (cached === undefined) maxOutCache.set(key, maxOut);
            const minIn = Math.max(0, quota.remaining - maxOut);
            // Every region is kept, including the ones that must place all of
            // their stars outside the band (`minIn === 0`): their outside set is
            // exactly as large as the quota they spend there, which is what the
            // footprint argument reads. Only `minIn` counts toward the band.
            const outsideRequired = quota.remaining - minIn;
            contributions.push({
              regionId: quota.regionId,
              remaining: quota.remaining,
              minIn,
              outsideRequired,
              outsideCandidates: outside,
            });
            totalMin += minIn;
            if (totalMin > bandStars) {
              usable = false;
              break;
            }
          }
          if (!usable || totalMin !== bandStars) continue;

          // Star side first: a region whose outside candidates exactly fill its
          // outside quota has nowhere else to put them.
          const starRegions: number[] = [];
          const forcedStars: CellId[] = [];
          for (const entry of contributions) {
            if (entry.outsideRequired <= 0) continue;
            if (entry.outsideCandidates.length !== entry.outsideRequired) continue;
            starRegions.push(entry.regionId);
            forcedStars.push(...entry.outsideCandidates);
          }

          if (forcedStars.length > 0) {
            const key = `${kind}:${band.join(',')}:stars:${[...forcedStars].sort((a, b) => a - b).join(',')}`;
            if (seen.has(key)) continue;
            seen.add(key);
            candidates.push({
              kind,
              indices: band,
              bandStars,
              contributions,
              starRegions,
              forcedStars,
              lockedRegions: [],
              forcedEmpty: [],
            });
            continue;
          }

          // Cross side: the locked footprint of each region's outside set.
          const lockedRegions: number[] = [];
          const forcedEmpty: CellId[] = [];
          for (const entry of contributions) {
            if (entry.outsideRequired <= 0) continue;
            // Fewer candidates than the region needs is a broken board, not a
            // footprint; the old body skipped it for the same reason.
            if (entry.outsideCandidates.length < entry.outsideRequired) continue;
            const crosses = lockedFootprintCrosses(
              state,
              entry.outsideCandidates,
              entry.outsideRequired,
            );
            if (crosses.length === 0) continue;
            lockedRegions.push(entry.regionId);
            forcedEmpty.push(...crosses);
          }

          if (forcedEmpty.length === 0) continue;
          const key = `${kind}:${band.join(',')}:crosses:${[...forcedEmpty].sort((a, b) => a - b).join(',')}`;
          if (seen.has(key)) continue;
          seen.add(key);
          candidates.push({
            kind,
            indices: band,
            bandStars,
            contributions,
            starRegions: [],
            forcedStars: [],
            lockedRegions,
            forcedEmpty,
          });
        }
      }
    }

    // The deleted technique kept the highest-scoring band (stars weigh more than
    // crosses, then the narrowest band); the schema emits every candidate and
    // lets the caller pick, so both orders are represented.
    candidates.sort((a, b) => {
      const aMarks = a.forcedStars.length * 2 + a.forcedEmpty.length;
      const bMarks = b.forcedStars.length * 2 + b.forcedEmpty.length;
      if (bMarks !== aMarks) return bMarks - aMarks;
      if (a.indices.length !== b.indices.length) return a.indices.length - b.indices.length;
      if (a.kind !== b.kind) return a.kind === 'row' ? -1 : 1;
      return a.indices[0] - b.indices[0];
    });

    return candidates.map((candidate): SchemaApplication => {
      const claims = footprintClaims(candidate, state);
      return {
        ...(claims ? { claims } : {}),
        schemaId: 'G15_lockedOutsideFootprint',
        params: {
          bandKind: candidate.kind,
          bandIndices: candidate.indices,
          bandStars: candidate.bandStars,
          contributions: candidate.contributions,
          starRegions: candidate.starRegions,
          lockedRegions: candidate.lockedRegions,
          forcedStars: candidate.forcedStars,
          forcedEmpty: candidate.forcedEmpty,
        },
        deductions: buildDeductions(candidate),
        explanation: buildExplanation(candidate),
      };
    });
  },
};
