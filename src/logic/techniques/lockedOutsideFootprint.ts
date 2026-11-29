/**
 * Locked outside footprint: what follows from a saturated band.
 *
 * Once a band B is saturated (its mandatory region contributions fill it), every
 * region contributes exactly minInBand stars inside and exactly
 * (remaining − minInBand) outside. Those outside stars must land in the region's
 * outside candidates S, so a cell outside S is a forced cross when fewer than
 * that many members of S are non-adjacent to it.
 *
 * Extracted from `overcounting.ts` when overcounting and partial overcounting
 * became the `G6_overcount` schema. This rule is tier 3 in
 * `specs/schema-engine.md` and was not part of that port; it keeps its body and
 * its technique row unchanged.
 */

import type { PuzzleState, Coords } from '../../types/puzzle';
import type { Hint } from '../../types/hints';
import type { TechniqueResult } from '../../types/deductions';
import {
  rowCells,
  colCells,
  regionCells,
  countStars,
  emptyCells,
  formatRow,
  formatCol,
  formatRegions,
} from '../helpers';
import { canPlaceAllStarsSimultaneously, maxPackableStars } from '../constraints/placement';
import { mustBe } from './explanationText';

let hintCounter = 0;

function nextHintId() {
  hintCounter += 1;
  return `locked-outside-footprint-${hintCounter}`;
}

function cellKey(c: Coords): string {
  return `${c.row},${c.col}`;
}

function formatUnitList(indices: number[], formatter: (n: number) => string): string {
  if (indices.length === 0) return '';
  if (indices.length === 1) return formatter(indices[0]);
  if (indices.length === 2) return `${formatter(indices[0])} and ${formatter(indices[1])}`;
  const last = indices[indices.length - 1];
  const rest = indices.slice(0, -1);
  return `${rest.map(formatter).join(', ')}, and ${formatter(last)}`;
}

function combinations<T>(items: T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (k > items.length) return [];
  const [first, ...rest] = items;
  const withFirst = combinations(rest, k - 1).map((combo) => [first, ...combo]);
  const withoutFirst = combinations(rest, k);
  return [...withFirst, ...withoutFirst];
}

function uniqueCells(cells: Coords[]): Coords[] {
  const seen = new Set<string>();
  const result: Coords[] = [];
  for (const cell of cells) {
    const k = cellKey(cell);
    if (!seen.has(k)) {
      seen.add(k);
      result.push(cell);
    }
  }
  return result;
}

type UnitInfo = {
  cells: Coords[];
  remaining: number;
};

type RegionInfo = {
  id: number;
  cells: Coords[];
  remaining: number;
  // Empty cells that are globally viable star candidates (stronger than just empty)
  candidateEmpties: Coords[];
};

/**
 * LOCKED OUTSIDE FOOTPRINT
 *
 * The symmetric companion to partial overcounting. Once a band B is saturated
 * (Σ minInBand = cap), each region contributes exactly minInBand stars inside
 * and exactly (remaining − minInBand) = k stars outside. Those k outside stars
 * must land in the region's outside candidates S.
 *
 * A cell C outside S is a forced cross when |S \ N₈(C)| < k:
 *   fewer than k members of S are non-adjacent to C, so no matter which k cells
 *   of S hold the stars, at least one is adjacent to C.
 *
 * For k = 1 this reduces to: C is adjacent to every member of S.
 * For k = 2 with |S| = 2: C is adjacent to at least one member (standard pair exclusion).
 */
export function findLockedOutsideFootprintHint(state: PuzzleState): Hint | null {
  const { size, starsPerUnit } = state.def;

  const regionIdSet = new Set<number>();
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      regionIdSet.add(state.def.regions[r][c]);
    }
  }
  const regionIds = Array.from(regionIdSet).sort((a, b) => a - b);

  const starCandidateCache = new Map<string, boolean>();
  function isStarCandidate(cell: Coords): boolean {
    const k = cellKey(cell);
    const cached = starCandidateCache.get(k);
    if (cached !== undefined) return cached;
    const ok =
      emptyCells(state, [cell]).length === 1 &&
      canPlaceAllStarsSimultaneously(state, [cell], starsPerUnit) !== null;
    starCandidateCache.set(k, ok);
    return ok;
  }

  const rowInfos: UnitInfo[] = Array.from({ length: size }, (_, r) => {
    const cells = rowCells(state, r);
    return { cells, remaining: starsPerUnit - countStars(state, cells) };
  });
  const colInfos: UnitInfo[] = Array.from({ length: size }, (_, c) => {
    const cells = colCells(state, c);
    return { cells, remaining: starsPerUnit - countStars(state, cells) };
  });

  const regionInfoMap = new Map<number, RegionInfo>();
  for (const id of regionIds) {
    const cells = regionCells(state, id);
    const remaining = starsPerUnit - countStars(state, cells);
    const candidateEmpties = emptyCells(state, cells).filter(isStarCandidate);
    regionInfoMap.set(id, { id, cells, remaining, candidateEmpties });
  }

  let bestHint: { hint: Hint; score: number } | null = null;

  function tryBand(bandIndices: number[], cap: number, bandSet: Set<number>, isRow: boolean) {
    if (cap <= 0) return;

    // Check band saturation: Σ minInBand must equal cap
    let totalMin = 0;
    const minInBandMap = new Map<number, number>();
    const outsideCandMap = new Map<number, Coords[]>();

    for (const id of regionIds) {
      const reg = regionInfoMap.get(id)!;
      if (reg.remaining <= 0) { minInBandMap.set(id, 0); outsideCandMap.set(id, []); continue; }
      const outside = reg.candidateEmpties.filter(
        (c) => !(isRow ? bandSet.has(c.row) : bandSet.has(c.col)),
      );
      const maxOut = maxPackableStars(state, outside, reg.remaining, starsPerUnit);
      const minIn = Math.max(0, reg.remaining - maxOut);
      minInBandMap.set(id, minIn);
      outsideCandMap.set(id, outside);
      totalMin += minIn;
      if (totalMin > cap) return;
    }
    if (totalMin !== cap) return;

    // Forced stars: when a region's outside candidates exactly equal its outside star quota,
    // all of them must be stars (no other option).
    const forcedStars: Coords[] = [];
    const starRegions: number[] = [];
    for (const id of regionIds) {
      const reg = regionInfoMap.get(id)!;
      if (reg.remaining <= 0) continue;
      const minIn = minInBandMap.get(id) ?? 0;
      const kOutside = reg.remaining - minIn;
      if (kOutside <= 0) continue;
      const S = outsideCandMap.get(id) ?? [];
      if (S.length !== kOutside) continue;
      for (const cell of S) forcedStars.push(cell);
      starRegions.push(id);
    }

    if (forcedStars.length > 0) {
      const bandLabel = isRow
        ? formatUnitList(bandIndices, formatRow)
        : formatUnitList(bandIndices, formatCol);
      const regionNotes = starRegions.map((id) => {
        const S = outsideCandMap.get(id) ?? [];
        const kOut = (regionInfoMap.get(id)!.remaining) - (minInBandMap.get(id) ?? 0);
        return (
          `${formatRegions([id])} must place exactly ${kOut} star(s) among its ` +
          `${S.length} outside candidate(s) — all are forced stars`
        );
      });
      const explanation =
        `${bandLabel} is saturated (mandatory contributions fill its budget). ` +
        `${regionNotes.join('; ')}.`;
      const hint: Hint = {
        id: nextHintId(),
        kind: 'place-star',
        technique: 'locked-outside-footprint',
        resultCells: uniqueCells(forcedStars),
        explanation,
        highlights: {
          ...(isRow ? { rows: bandIndices } : { cols: bandIndices }),
          regions: starRegions,
          cells: uniqueCells(forcedStars),
        },
      };
      const score = forcedStars.length * 2000 - bandIndices.length;
      if (!bestHint || score > bestHint.score) bestHint = { hint, score };
      return;
    }

    // For each region with k_outside > 0, apply the locked-footprint adjacency argument
    const forcedCrosses: Coords[] = [];
    const lockedRegions: number[] = [];

    for (const id of regionIds) {
      const reg = regionInfoMap.get(id)!;
      if (reg.remaining <= 0) continue;
      const minIn = minInBandMap.get(id) ?? 0;
      const kOutside = reg.remaining - minIn;
      if (kOutside <= 0) continue;

      const S = outsideCandMap.get(id) ?? [];
      if (S.length === 0 || S.length < kOutside) continue;

      const sKeys = new Set(S.map(cellKey));

      // For each empty cell not in S, check if |S \ N₈(cell)| < kOutside
      for (let r = 0; r < size; r += 1) {
        for (let c = 0; c < size; c += 1) {
          const cell = { row: r, col: c };
          if (sKeys.has(cellKey(cell))) continue;
          if (emptyCells(state, [cell]).length === 0) continue;

          // Count members of S that are NOT 8-adjacent to this cell
          let nonAdj = 0;
          for (const s of S) {
            if (Math.abs(r - s.row) > 1 || Math.abs(c - s.col) > 1) {
              nonAdj += 1;
              if (nonAdj >= kOutside) break; // early exit: can't be forced cross
            }
          }
          if (nonAdj < kOutside) {
            forcedCrosses.push(cell);
          }
        }
      }

      if (S.length > 0 && forcedCrosses.length > 0) lockedRegions.push(id);
    }

    if (forcedCrosses.length === 0) return;

    const bandLabel = isRow
      ? formatUnitList(bandIndices, formatRow)
      : formatUnitList(bandIndices, formatCol);

    const regionNotes = lockedRegions.map((id) => {
      const reg = regionInfoMap.get(id)!;
      const minIn = minInBandMap.get(id) ?? 0;
      const kOut = reg.remaining - minIn;
      const S = outsideCandMap.get(id) ?? [];
      return (
        `${formatRegions([id])} must place exactly ${kOut} star(s) among its ` +
        `${S.length} outside candidate(s) — cells adjacent to all of them are blocked`
      );
    });

    const explanation =
      `${bandLabel} is saturated (mandatory contributions fill its budget). ` +
      `${regionNotes.join('; ')}. ` +
      `That rules out the cells adjacent to every member of a locked outside set: ${mustBe(uniqueCells(forcedCrosses), 'cross')}.`;

    const hint: Hint = {
      id: nextHintId(),
      kind: 'place-cross',
      technique: 'locked-outside-footprint',
      resultCells: uniqueCells(forcedCrosses),
      explanation,
      highlights: {
        ...(isRow ? { rows: bandIndices } : { cols: bandIndices }),
        regions: lockedRegions,
        cells: uniqueCells(forcedCrosses),
      },
    };

    const score = forcedCrosses.length * 1000 - bandIndices.length;
    if (!bestHint || score > bestHint.score) {
      bestHint = { hint, score };
    }
  }

  const maxBandSize = Math.min(4, size);
  const rowIndices = Array.from({ length: size }, (_, i) => i);
  const colIndices = Array.from({ length: size }, (_, i) => i);

  for (let bandSize = 1; bandSize <= maxBandSize; bandSize += 1) {
    for (const rows of combinations(rowIndices, bandSize)) {
      const cap = rows.reduce((s, r) => s + Math.max(0, rowInfos[r].remaining), 0);
      tryBand(rows, cap, new Set(rows), true);
    }
    for (const cols of combinations(colIndices, bandSize)) {
      const cap = cols.reduce((s, c) => s + Math.max(0, colInfos[c].remaining), 0);
      tryBand(cols, cap, new Set(cols), false);
    }
  }

  return (bestHint as { hint: Hint; score: number } | null)?.hint ?? null;
}

export function findLockedOutsideFootprintResult(state: PuzzleState): TechniqueResult {
  const hint = findLockedOutsideFootprintHint(state);
  if (hint) return { type: 'hint', hint };
  return { type: 'none' };
}
