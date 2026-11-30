/**
 * G19 – Region Candidates
 *
 * A region's stars have few places to go, so the places they all share — and the
 * places none of them uses — are decided. For a region R that still needs
 * `remaining` stars:
 *
 *   candidates(R) = unknown cells of R whose row and column are still short,
 *                   and which no placed star touches
 *   placements(R) = every way to choose `remaining` non-adjacent cells of
 *                   candidates(R) without overfilling a row or a column
 *
 * and then, over the placements:
 *
 *   a candidate in every placement is a star,
 *   a candidate in no placement is a cross.
 *
 * Soundness runs one way only, which is the direction the rule needs: every
 * completion's stars in R are one of these placements (the constraints a
 * placement respects are the constraints the board imposes), so "in every
 * placement" is a subset of "in every completion", and "in no placement" is a
 * subset of "in no completion".
 *
 * This is `techniques/regionCandidates.ts` as it stood, including its bounds —
 * 22 candidates at most, and `remaining` at most the region's quota — and its
 * one-pass enumeration. It is the region-centred counterpart of the line
 * case-split: the enumeration is a listing of the region's own placements, not a
 * search for solutions, so it belongs in a schema (see
 * `helpers/packingCapacity.ts` for where counting is allowed).
 *
 * Relation to the schemas that already enumerate a region:
 *
 *   - G13_simpleShapes enumerates a region's shapes for the small-shape case
 *     (at most eight empties) and reads the placements it needs from the shape
 *     catalog. It also marks cells outside the region that every placement
 *     eliminates. This schema is the general case: it goes up to 22 candidates,
 *     and it filters candidates by the row and column quotas, which the shape
 *     catalog does not. Where both fire they agree on the region's cells, and
 *     G13 runs first (tier 1), so this one adds the larger regions.
 *   - G1_blockSingleStar asks whether a 2×2 window must hold one of the region's
 *     stars (`subsetContainsStar`), which is a different question over the same
 *     enumeration.
 *
 * Tier 2, priority 19: after G18. A region enumeration is more work than the
 * counting schemas and it states every mark it can at once, so it runs below
 * them.
 */

import type {
  Schema,
  SchemaContext,
  SchemaApplication,
  ExplanationInstance,
  SchemaDeduction,
} from '../types';
import type { BoardState, CellId } from '../model/types';
import { CellState } from '../model/types';
import type { CellClaim } from '../explanation/claims';
import { regionListLabel } from '../explanation/labels';
import { buildPackingView, starCountInRegion, type PackingView } from '../helpers/packingCapacity';

/** Largest candidate set this rule enumerates; the deleted body's bound. */
const MAX_CANDIDATES = 22;

interface RegionEnumeration {
  regionId: number;
  need: number;
  /** Candidate cells, in board order. */
  candidates: CellId[];
  /** How many valid placements use each candidate, same order as `candidates`. */
  inclusion: number[];
  total: number;
}

/**
 * Every way to place `need` non-adjacent stars among `candidates` without
 * overfilling a row or a column, counted per candidate.
 *
 * The old body checked the row and column quotas at the leaf; here they are
 * checked on the way down, which visits the same leaves and prunes the branches
 * that cannot reach one.
 */
function enumeratePlacements(
  view: PackingView,
  candidates: CellId[],
  need: number,
): { inclusion: number[]; total: number } {
  const { size, starsPerLine } = view;
  const inclusion = new Array<number>(candidates.length).fill(0);
  const chosen: number[] = [];
  let total = 0;

  function visit(start: number): void {
    if (chosen.length === need) {
      total += 1;
      for (const index of chosen) inclusion[index] += 1;
      return;
    }

    const stillNeeded = need - chosen.length;
    for (let index = start; index <= candidates.length - stillNeeded; index += 1) {
      const cellId = candidates[index];
      const row = Math.floor(cellId / size);
      const col = cellId % size;

      let usedRow = 0;
      let usedCol = 0;
      let adjacent = false;
      for (const other of chosen) {
        const otherCell = candidates[other];
        const otherRow = Math.floor(otherCell / size);
        const otherCol = otherCell % size;
        if (Math.abs(otherRow - row) <= 1 && Math.abs(otherCol - col) <= 1) {
          adjacent = true;
          break;
        }
        if (otherRow === row) usedRow += 1;
        if (otherCol === col) usedCol += 1;
      }
      if (adjacent) continue;
      if (view.rowStars[row] + usedRow + 1 > starsPerLine) continue;
      if (view.colStars[col] + usedCol + 1 > starsPerLine) continue;

      chosen.push(index);
      visit(index + 1);
      chosen.pop();
    }
  }

  visit(0);
  return { inclusion, total };
}

/** Candidate cells of a region: unknown, inside every quota, clear of a star. */
function candidatesOf(state: BoardState, view: PackingView, cells: CellId[]): CellId[] {
  const { size, starsPerLine } = view;
  const candidates: CellId[] = [];

  for (const cellId of cells) {
    if (state.cellStates[cellId] !== CellState.Unknown) continue;
    const row = Math.floor(cellId / size);
    const col = cellId % size;
    if (view.rowStars[row] >= starsPerLine) continue;
    if (view.colStars[col] >= starsPerLine) continue;

    let touchesStar = false;
    for (let dr = -1; dr <= 1 && !touchesStar; dr += 1) {
      for (let dc = -1; dc <= 1; dc += 1) {
        const r = row + dr;
        const c = col + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        if (state.cellStates[r * size + c] === CellState.Star) {
          touchesStar = true;
          break;
        }
      }
    }
    if (touchesStar) continue;

    candidates.push(cellId);
  }

  return candidates;
}

/**
 * Typed reasons for one region's marks.
 *
 * A star is a quota claim: the region still needs `need` stars, it has exactly
 * these `candidates` to spend them on, and this cell is in every placement. A
 * cross is a `pattern` claim: the enumeration proved the cell is in no
 * placement, and the source string names the enumeration and its two counts.
 */
function buildClaims(
  enumeration: RegionEnumeration,
  stars: CellId[],
  crosses: CellId[],
  placed: number,
): CellClaim[] {
  const claims: CellClaim[] = [];

  for (const cellId of stars) {
    claims.push({
      cell: cellId,
      value: 'star',
      reason: {
        kind: 'unitQuota',
        unit: { kind: 'region', index: enumeration.regionId },
        need: enumeration.need,
        cells: enumeration.candidates,
        placed,
      },
    });
  }

  if (crosses.length > 0) {
    const source =
      `${regionListLabel([enumeration.regionId])} still needs ${enumeration.need} ` +
      `${enumeration.need === 1 ? 'star' : 'stars'}, has ${enumeration.candidates.length} ` +
      `${enumeration.candidates.length === 1 ? 'candidate' : 'candidates'}, and every ` +
      `valid placement of them`;
    for (const cellId of crosses) {
      claims.push({
        cell: cellId,
        value: 'cross',
        reason: { kind: 'pattern' as const, source: { kind: 'catalogue' as const, label: source }, proved: crosses },
      });
    }
  }

  return claims;
}

function buildExplanation(enumeration: RegionEnumeration, stars: CellId[], crosses: CellId[]): ExplanationInstance {
  return {
    schemaId: 'G19_regionCandidates',
    steps: [
      {
        kind: 'regionPlacements',
        entities: {
          region: { kind: 'region', regionId: enumeration.regionId },
          need: enumeration.need,
          placementCount: enumeration.total,
          stars,
          crosses,
          cells: [...enumeration.candidates],
        },
      },
    ],
  };
}

export const G19Schema: Schema = {
  id: 'G19_regionCandidates',
  kind: 'core',
  priority: 19,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state } = ctx;
    const view = buildPackingView(state);
    const applications: SchemaApplication[] = [];

    for (const region of state.regions) {
      const need = region.starsRequired - starCountInRegion(view, region.id);
      if (need <= 0) continue;

      const candidates = candidatesOf(state, view, region.cells);
      if (candidates.length < need) continue;
      if (candidates.length > MAX_CANDIDATES) continue;

      const { inclusion, total } = enumeratePlacements(view, candidates, need);
      // A region with no placement at all is a broken board, not a deduction.
      if (total === 0) continue;

      const enumeration: RegionEnumeration = {
        regionId: region.id,
        need,
        candidates,
        inclusion,
        total,
      };

      const stars: CellId[] = [];
      const crosses: CellId[] = [];
      const deductions: SchemaDeduction[] = [];
      for (let index = 0; index < candidates.length; index += 1) {
        const count = inclusion[index];
        if (count === 0) {
          crosses.push(candidates[index]);
          deductions.push({ cell: candidates[index], type: 'forceEmpty' });
        } else if (count === total) {
          stars.push(candidates[index]);
          deductions.push({ cell: candidates[index], type: 'forceStar' });
        }
      }
      if (deductions.length === 0) continue;

      applications.push({
        schemaId: 'G19_regionCandidates',
        claims: buildClaims(enumeration, stars, crosses, starCountInRegion(view, region.id)),
        params: {
          regionId: region.id,
          need,
          placementCount: total,
          candidateCount: candidates.length,
          forcedStars: stars,
          forcedEmpty: crosses,
        },
        deductions,
        explanation: buildExplanation(enumeration, stars, crosses),
      });
    }

    return applications;
  },
};
