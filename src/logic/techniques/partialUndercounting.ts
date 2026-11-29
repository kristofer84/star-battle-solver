/**
 * Partial undercounting: the star side of a saturated band.
 *
 * For a band of rows (or columns):
 *
 *   minInBand(R) = max(0, R.remaining − maxPackableOutside(R, band))
 *
 * When the minimums across all regions add up to exactly the band's budget, the
 * band is filled by contributions no region can avoid, and any region whose
 * in-band candidates are exactly its minimum must place all of them.
 *
 * Soundness: `maxPackableStars` never under-estimates what fits outside, so the
 * computed minimum is a lower bound. If the computed minimums sum to the band
 * budget, every computed minimum equals the real one (the real ones sum to at
 * most the budget), so a region with exactly `minIn` candidates inside the band
 * has no other cell to put them in.
 *
 * Extracted from `undercounting.ts` when the undercounting rule itself became
 * the `G5_undercount` schema: the intersection rule moved to the schema, this
 * band rule did not, and one file per rule is the point.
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
  getCell,
  formatRow,
  formatCol,
  formatRegions,
} from '../helpers';
import { canPlaceAllStarsSimultaneously, maxPackableStars } from '../constraints/placement';
import { mustBe } from './explanationText';

let hintCounter = 0;

function nextHintId() {
  hintCounter += 1;
  return `partial-undercounting-${hintCounter}`;
}

function cellKey(c: Coords): string {
  return `${c.row},${c.col}`;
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
  const out: Coords[] = [];
  for (const c of cells) {
    const k = cellKey(c);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(c);
    }
  }
  return out;
}

function formatUnitList(indices: number[], formatter: (n: number) => string): string {
  if (indices.length === 0) return '';
  if (indices.length === 1) return formatter(indices[0]);
  if (indices.length === 2) return `${formatter(indices[0])} and ${formatter(indices[1])}`;
  const last = indices[indices.length - 1];
  const rest = indices.slice(0, -1);
  return `${rest.map(formatter).join(', ')}, and ${formatter(last)}`;
}

export function findPartialUndercountingHint(state: PuzzleState): Hint | null {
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
      getCell(state, cell) === 'empty' &&
      canPlaceAllStarsSimultaneously(state, [cell], starsPerUnit) !== null;
    starCandidateCache.set(k, ok);
    return ok;
  }

  const rowInfos = Array.from({ length: size }, (_, r) => {
    const cells = rowCells(state, r);
    const stars = countStars(state, cells);
    return { remaining: starsPerUnit - stars };
  });

  const colInfos = Array.from({ length: size }, (_, c) => {
    const cells = colCells(state, c);
    const stars = countStars(state, cells);
    return { remaining: starsPerUnit - stars };
  });

  interface RegInfo {
    id: number;
    remaining: number;
    candidateEmpties: Coords[];
  }

  const regionInfoMap = new Map<number, RegInfo>();
  for (const id of regionIds) {
    const cells = regionCells(state, id);
    const stars = countStars(state, cells);
    const remaining = starsPerUnit - stars;
    const candidates = emptyCells(state, cells).filter(isStarCandidate);
    regionInfoMap.set(id, { id, remaining, candidateEmpties: candidates });
  }

  let bestHint: { hint: Hint; score: number } | null = null;

  function tryBand(bandIndices: number[], cap: number, bandSet: Set<number>, isRow: boolean) {
    if (cap <= 0) return;

    let totalMin = 0;
    const minInBandMap = new Map<number, number>();

    for (const id of regionIds) {
      const reg = regionInfoMap.get(id)!;
      if (reg.remaining <= 0) {
        minInBandMap.set(id, 0);
        continue;
      }
      const outsideCandidates = reg.candidateEmpties.filter(
        (c) => !(isRow ? bandSet.has(c.row) : bandSet.has(c.col)),
      );
      const maxOut = maxPackableStars(state, outsideCandidates, reg.remaining, starsPerUnit);
      const minIn = Math.max(0, reg.remaining - maxOut);
      minInBandMap.set(id, minIn);
      totalMin += minIn;
      if (totalMin > cap) return;
    }

    if (totalMin !== cap) return;

    const forcedStars: Coords[] = [];
    const tightRegions: number[] = [];
    const contributingRegions: number[] = [];

    for (const id of regionIds) {
      const minIn = minInBandMap.get(id) ?? 0;
      if (minIn <= 0) continue;
      contributingRegions.push(id);
      const reg = regionInfoMap.get(id)!;
      const insideCandidates = reg.candidateEmpties.filter(
        (c) => isRow ? bandSet.has(c.row) : bandSet.has(c.col),
      );
      if (insideCandidates.length !== minIn) continue;
      // Feasibility: all inside candidates must be placeable simultaneously
      if (canPlaceAllStarsSimultaneously(state, insideCandidates, starsPerUnit) === null) continue;
      for (const c of insideCandidates) forcedStars.push(c);
      tightRegions.push(id);
    }

    if (forcedStars.length === 0) return;

    const bandLabel = isRow
      ? formatUnitList(bandIndices, formatRow)
      : formatUnitList(bandIndices, formatCol);

    const partialNotes = contributingRegions
      .map((id) => {
        const reg = regionInfoMap.get(id)!;
        const minIn = minInBandMap.get(id) ?? 0;
        const maxOut = reg.remaining - minIn;
        if (minIn === reg.remaining) {
          return `${formatRegions([id])} is fully confined to ${bandLabel} (${reg.remaining} star(s))`;
        }
        return (
          `${formatRegions([id])} needs ${reg.remaining} star(s) but can place at most ${maxOut} ` +
          `outside ${bandLabel}, so at least ${minIn} must be inside`
        );
      })
      .join('; ');

    const explanation =
      `${bandLabel} need${bandIndices.length > 1 ? '' : 's'} ${cap} star(s). ` +
      (partialNotes ? `${partialNotes}. ` : '') +
      `Mandatory contributions sum to exactly ${cap}, leaving no slack, and ` +
      `${formatRegions(tightRegions)} ${tightRegions.length > 1 ? 'have' : 'has'} exactly as many ` +
      `inside candidates as required, so ${mustBe(uniqueCells(forcedStars), 'star')}.`;

    const hint: Hint = {
      id: nextHintId(),
      kind: 'place-star',
      technique: 'partial-undercounting',
      resultCells: uniqueCells(forcedStars),
      explanation,
      highlights: {
        ...(isRow ? { rows: bandIndices } : { cols: bandIndices }),
        regions: contributingRegions,
        cells: uniqueCells(forcedStars),
      },
    };

    const score = forcedStars.length * 1000 - bandIndices.length;
    if (!bestHint || score > bestHint.score) {
      bestHint = { hint, score };
    }
  }

  const maxBandSize = Math.min(4, size);
  const rowIndices = Array.from({ length: size }, (_, i) => i);
  const colIndices = Array.from({ length: size }, (_, i) => i);

  for (let bandSize = 1; bandSize <= maxBandSize; bandSize += 1) {
    for (const combo of combinations(rowIndices, bandSize)) {
      const cap = combo.reduce((s, r) => s + Math.max(0, rowInfos[r].remaining), 0);
      tryBand(combo, cap, new Set(combo), true);
    }
    for (const combo of combinations(colIndices, bandSize)) {
      const cap = combo.reduce((s, c) => s + Math.max(0, colInfos[c].remaining), 0);
      tryBand(combo, cap, new Set(combo), false);
    }
  }

  return (bestHint as { hint: Hint; score: number } | null)?.hint ?? null;
}

export function findPartialUndercountingResult(state: PuzzleState): TechniqueResult {
  const hint = findPartialUndercountingHint(state);
  if (hint) return { type: 'hint', hint };
  return { type: 'none' };
}
