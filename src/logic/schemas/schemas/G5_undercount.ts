/**
 * G5 – Undercount
 *
 * The counting rule that turns a quota into a placement. For a unit U (a row or
 * a column) and a group G of one to three regions:
 *
 *   - U still needs `unitRemaining` stars, and only `unitOutsideCap` of them can
 *     fit outside the cells U shares with G;
 *   - G still needs `regionsRemaining` stars in total, and only
 *     `regionsOutsideCap` of them can fit outside those shared cells.
 *
 * So at least
 *
 *   minStarsInIntersection = max(0, unitRemaining − unitOutsideCap,
 *                                   regionsRemaining − regionsOutsideCap)
 *
 * stars have to sit in the shared cells. When that number equals the number of
 * shared cells, every one of them is a star.
 *
 * Soundness: `maxPackableStars` never under-estimates what a set can hold (see
 * `helpers/packingCapacity.ts`), so both caps are upper bounds, the computed
 * minimum is a lower bound, and a lower bound that meets the cell count pins
 * every cell. Regions are disjoint, so the group's remaining stars are the sum
 * of the members' and the second cap is not an estimate of the group's quota.
 *
 * What is not ported from `techniques/undercounting.ts`: its per-cell
 * `isForcedStarBySearch` guard, which ran `countSolutions` with the cell set to
 * a cross and dropped the candidate when a completion still existed. That is a
 * solution-counting rule, and it belongs behind the verifier: every schema hint
 * already goes through `verifyAndBuildSchemaHint`, which does exactly this check
 * (and one more, that no completion exists either way) before a hint is shown.
 * Keeping the guard here would put a search in a schema and count the same
 * question twice.
 *
 * Tier 2, priority 7: the counting family, after the projection schemas G3/G4.
 * Pattern order follows the old technique: single region first, then unions of
 * two and three regions, biggest forced set first.
 */

import type { Schema, SchemaContext, SchemaApplication, SchemaDeduction } from '../types';
import type { CellClaim } from '../explanation/claims';
import type { BoardState, CellId } from '../model/types';
import {
  buildPackingView,
  canPackTogether,
  isViableStarCandidate,
  maxPackableStars,
  starCountInLine,
  starCountInRegion,
} from '../helpers/packingCapacity';

/** Largest shared cell set this rule will state at once, as the old technique did. */
const MAX_FORCED_CELLS = 6;

/** Largest region group a unit may be intersected with. */
const MAX_REGION_GROUP = 3;

interface UnitView {
  kind: 'row' | 'column';
  /** Row index or column index, as the board stores it. */
  index: number;
  /** `row_3` / `col_3`, the group id shape the board model uses. */
  groupId: string;
  cells: CellId[];
  starsRequired: number;
}

interface Candidate {
  unit: UnitView;
  regionIds: number[];
  shared: CellId[];
  unitRemaining: number;
  regionsRemaining: number;
  unitOutsideCap: number;
  regionsOutsideCap: number;
}

function collectUnits(state: BoardState): UnitView[] {
  const rows: UnitView[] = state.rows.map((row) => ({
    kind: 'row',
    index: row.rowIndex,
    groupId: `row_${row.rowIndex}`,
    cells: row.cells,
    starsRequired: row.starsRequired,
  }));
  const cols: UnitView[] = state.cols.map((col) => ({
    kind: 'column',
    index: col.colIndex,
    groupId: `col_${col.colIndex}`,
    cells: col.cells,
    starsRequired: col.starsRequired,
  }));
  return [...rows, ...cols];
}

function combinations<T>(items: T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (k > items.length) return [];
  const [first, ...rest] = items;
  const withFirst = combinations(rest, k - 1).map((combo) => [first, ...combo]);
  const withoutFirst = combinations(rest, k);
  return [...withFirst, ...withoutFirst];
}

/**
 * The typed reason for one candidate: the two caps that pin the shared cells.
 *
 * Both numbers are the bounds the gate compared (`unitRemaining - unitOutsideCap`
 * and `regionsRemaining - regionsOutsideCap`, whose maximum is the shared cell
 * count), so the sentence cannot state a cap the rule did not use.
 */
function buildClaims(candidate: Candidate): CellClaim[] {
  return candidate.shared.map((cell) => ({
    cell,
    value: 'star' as const,
    reason: {
      kind: 'intersectionCap' as const,
      unit: candidate.unit,
      unitNeed: candidate.unitRemaining,
      regions: candidate.regionIds,
      regionsNeed: candidate.regionsRemaining,
      unitOutsideCap: candidate.unitOutsideCap,
      regionsOutsideCap: candidate.regionsOutsideCap,
      cells: candidate.shared,
    },
  }));
}

export const G5Schema: Schema = {
  id: 'G5_undercount',
  kind: 'multiRegion',
  priority: 7,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state } = ctx;
    const view = buildPackingView(state);

    const regionRemaining = new Map<number, number>();
    const regionCandidates = new Map<number, CellId[]>();
    for (const region of state.regions) {
      regionRemaining.set(
        region.id,
        Math.max(0, region.starsRequired - starCountInRegion(view, region.id)),
      );
      regionCandidates.set(
        region.id,
        region.cells.filter((cellId) => isViableStarCandidate(state, view, cellId)),
      );
    }

    const candidates: Candidate[] = [];
    const seen = new Set<string>();

    for (const unit of collectUnits(state)) {
      const unitRemaining = unit.starsRequired - starCountInLine(view, unit.kind, unit.index);
      if (unitRemaining <= 0) continue;

      const unitCandidates = unit.cells.filter((cellId) => isViableStarCandidate(state, view, cellId));
      if (unitCandidates.length === 0) continue;

      // The unit's candidates grouped by region. A region with no candidate here
      // is never part of a group: its stars cannot fall in the shared cells, so
      // adding it to a group only raises the union's requirement and can never
      // complete a deduction the smaller group does not already give.
      const unitCandidatesByRegion = new Map<number, CellId[]>();
      for (const cellId of unitCandidates) {
        const regionId = view.regionByCell[cellId];
        const list = unitCandidatesByRegion.get(regionId);
        if (list) list.push(cellId);
        else unitCandidatesByRegion.set(regionId, [cellId]);
      }
      const presentRegions = Array.from(unitCandidatesByRegion.keys()).sort((a, b) => a - b);

      const maxGroup = Math.min(MAX_REGION_GROUP, presentRegions.length);
      for (let groupSize = 1; groupSize <= maxGroup; groupSize += 1) {
        for (const regionGroup of combinations(presentRegions, groupSize)) {
          const groupSet = new Set(regionGroup);
          const shared: CellId[] = [];
          for (const regionId of regionGroup) {
            shared.push(...(unitCandidatesByRegion.get(regionId) ?? []));
          }
          if (shared.length > MAX_FORCED_CELLS) continue;
          const sharedSet = new Set(shared);

          // The group's own quota, and the candidates it has outside the unit.
          let regionsRemaining = 0;
          let usable = true;
          const unionOutsideUnit: CellId[] = [];

          for (const regionId of regionGroup) {
            const remaining = regionRemaining.get(regionId) ?? 0;
            if (remaining <= 0) {
              usable = false;
              break;
            }
            regionsRemaining += remaining;
            for (const cellId of regionCandidates.get(regionId) ?? []) {
              if (!sharedSet.has(cellId)) unionOutsideUnit.push(cellId);
            }
          }
          if (!usable) continue;

          const unitOutside = unitCandidates.filter(
            (cellId) => !groupSet.has(view.regionByCell[cellId]),
          );

          // Both are upper bounds on what can be placed outside the shared cells.
          // A bound above the shared cell count already rules the group out.
          const unitOutsideCap = maxPackableStars(view, unitOutside, unitRemaining);
          if (unitOutsideCap + shared.length < unitRemaining) continue;
          const regionsOutsideCap = maxPackableStars(view, unionOutsideUnit, regionsRemaining);
          if (regionsOutsideCap + shared.length < regionsRemaining) continue;

          const minStarsInIntersection = Math.max(
            0,
            unitRemaining - unitOutsideCap,
            regionsRemaining - regionsOutsideCap,
          );
          if (minStarsInIntersection !== shared.length) continue;

          // Every shared cell is a star only if they can be stars together: the
          // guard the old technique had, kept so a broken board does not produce
          // a self-contradictory batch.
          if (!canPackTogether(view, shared)) continue;

          const key = `${unit.kind}:${unit.index}:${[...shared].sort((a, b) => a - b).join(',')}`;
          if (seen.has(key)) continue;
          seen.add(key);

          candidates.push({
            unit,
            regionIds: regionGroup,
            shared,
            unitRemaining,
            regionsRemaining,
            unitOutsideCap,
            regionsOutsideCap,
          });
        }
      }
    }

    // The old technique returned the candidate with the most forced stars, then
    // the fewest regions. The runtime reads the first application, so sort.
    candidates.sort((a, b) => {
      if (b.shared.length !== a.shared.length) return b.shared.length - a.shared.length;
      if (a.regionIds.length !== b.regionIds.length) return a.regionIds.length - b.regionIds.length;
      if (a.unit.kind !== b.unit.kind) return a.unit.kind === 'row' ? -1 : 1;
      return a.unit.index - b.unit.index;
    });

    return candidates.map((candidate): SchemaApplication => {
      const deductions: SchemaDeduction[] = [
        { kind: 'exclusive-set', cells: candidate.shared, starsRequired: candidate.shared.length },
        ...candidate.shared.map(
          (cellId): SchemaDeduction => ({ cell: cellId, type: 'forceStar' }),
        ),
      ];

      return {
        schemaId: 'G5_undercount',
        params: {
          unitKind: candidate.unit.kind,
          areaId: candidate.unit.index,
          regionIds: candidate.regionIds,
          unitRemaining: candidate.unitRemaining,
          regionsRemaining: candidate.regionsRemaining,
          unitOutsideCap: candidate.unitOutsideCap,
          regionsOutsideCap: candidate.regionsOutsideCap,
          candidates: candidate.shared,
          forced: candidate.shared,
        },
        deductions,
        claims: buildClaims(candidate),
      };
    });
  },
};
