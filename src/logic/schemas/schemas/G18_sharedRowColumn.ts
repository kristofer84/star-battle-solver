/**
 * G18 – Shared Row/Column
 *
 * A unit's remaining stars are pinned when some regions cannot spend theirs
 * anywhere else. For a row or column U with `remaining(U)` stars still to place,
 * a region R is *confined* to U when its remaining stars do not fit outside U:
 *
 *   remaining(R) > 0, R can place its stars at all,
 *   and its viable cells outside U cannot pack remaining(R) stars
 *
 * Every solution then puts at least one of R's stars in U. Take the first
 * `remaining(U)` confined regions: each contributes at least one star to U and
 * together they account for `remaining(U)` stars, which is the whole quota, so
 * no other cell of U can hold a star. Those cells are crosses.
 *
 * With two stars per unit that is the rule `techniques/sharedRowColumn.ts` had,
 * one case per shape of the old body: `remaining(U) = 1` (the unit already holds
 * a star) keeps one confined region, `remaining(U) = 2` (no star yet) keeps two.
 * The general form needs no special case for either, and it is sound for any
 * quota, which the old body's two branches were not: with three stars per unit
 * and one place filled it still crossed the unit's other cells on the strength of
 * one confined region.
 *
 * What is not carried over: the 100-placement enumeration. The old body listed
 * the region's placements to answer "is one star of this region in the row", and
 * the answer is the packing question above, which `packsAtLeast` decides without
 * materialising anything. Its `candidateCells.length > 20` bail-out goes with it.
 * Two readings the old body had and this does not:
 *
 *   - A unit that is already full (`remaining(U) = 0`): the old case-1 branch
 *     still crossed the unit's other cells. That is G2_unitExactFill's rule and
 *     runs a tier earlier, so this schema declines instead of restating it.
 *   - Fewer confined regions than the unit's remaining stars: nothing is forced,
 *     which is what the old `confinedRegions.length >= 2` test meant.
 *
 * Tier 2, priority 18: after G17, which is the same packing question asked about
 * one cell instead of about a whole unit's quota.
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
import type { Band, BandBudget, CellClaim } from '../explanation/claims';
import {
  buildPackingView,
  buildViabilityIndex,
  packsAtLeast,
  starCountInLine,
  starCountInRegion,
  type PackingView,
  type ViabilityIndex,
} from '../helpers/packingCapacity';

interface RegionView {
  regionId: number;
  /** Every cell of the region, placed stars included: the budget counts them. */
  cells: CellId[];
  remaining: number;
  /** Viable cells of the region, in board order. */
  candidates: CellId[];
  /** True when the region can place its remaining stars at all. */
  placeable: boolean;
}

interface Confinement {
  unitKind: 'row' | 'column';
  unitIndex: number;
  /** `row_3` / `col_3`, the group id shape the phrasing helpers read. */
  groupId: string;
  /** Stars the unit still needs; also the number of confined regions used. */
  remaining: number;
  regionIds: number[];
  /** Cells of the confined regions inside the unit: the ones the stars fall in. */
  confinedCells: CellId[];
  crosses: CellId[];
}

function isInUnit(kind: 'row' | 'column', index: number, cellId: CellId, size: number): boolean {
  return kind === 'row' ? Math.floor(cellId / size) === index : cellId % size === index;
}

/** Regions that cannot place all their remaining stars outside `unit`. */
function confinedRegions(
  view: PackingView,
  regions: RegionView[],
  kind: 'row' | 'column',
  index: number,
): RegionView[] {
  const confined: RegionView[] = [];
  for (const region of regions) {
    if (region.remaining <= 0 || !region.placeable) continue;
    const outside = region.candidates.filter((cellId) => !isInUnit(kind, index, cellId, view.size));
    if (packsAtLeast(view, outside, region.remaining)) continue;
    confined.push(region);
  }
  return confined;
}

/**
 * The band budget behind one confinement, in the currency the claim model closes.
 *
 * Each selected region still has to place at least one star in the unit - that
 * is what "confined" proved - and the selected regions together account for the
 * unit's whole remaining quota, so each one places exactly one. That is why the
 * contributions are `exact: true` with `stars: 1`: the lower bound is not spent
 * as a total, it is pinned to it by the sum closing on `needInBand`.
 */
function buildBudget(
  state: BoardState,
  confinement: Confinement,
  selected: RegionView[],
): BandBudget {
  const { size } = state;
  const band: Band = confinement.unitKind === 'row'
    ? { kind: 'rowBand', indices: [confinement.unitIndex] }
    : { kind: 'colBand', indices: [confinement.unitIndex] };

  const inUnit = (cellId: CellId): boolean =>
    isInUnit(confinement.unitKind, confinement.unitIndex, cellId, size);

  const unitCells = confinement.unitKind === 'row'
    ? state.rows[confinement.unitIndex].cells
    : state.cols[confinement.unitIndex].cells;
  const placedInBand = unitCells.filter(
    (cellId) => state.cellStates[cellId] === CellState.Star,
  ).length;

  const contributions = selected.map((region) => ({
    region: region.regionId,
    stars: 1,
    placed: region.cells.filter(
      (cellId) => inUnit(cellId) && state.cellStates[cellId] === CellState.Star,
    ).length,
    exact: true,
  }));

  return {
    band,
    needInBand: confinement.remaining,
    placedInBand,
    contributions,
    remainingForTarget: confinement.remaining - contributions.reduce((sum, c) => sum + c.stars, 0),
  };
}

function buildExplanation(confinement: Confinement): ExplanationInstance {
  return {
    schemaId: 'G18_sharedRowColumn',
    steps: [
      {
        kind: 'sharedUnitConfined',
        entities: {
          unit: {
            kind: confinement.unitKind,
            id: confinement.groupId,
            areaId: confinement.unitIndex,
          },
          regions: confinement.regionIds.map((regionId) => ({ kind: 'region', regionId })),
          remainingStars: confinement.remaining,
          confinedCells: confinement.confinedCells,
          forcedEmpty: confinement.crosses,
          // Highlighted by runtime.ts: the cells the rule reads and the marks.
          cells: [...confinement.confinedCells, ...confinement.crosses],
        },
      },
    ],
  };
}

export const G18Schema: Schema = {
  id: 'G18_sharedRowColumn',
  kind: 'exclusiveArea',
  priority: 18,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state } = ctx;
    const view = buildPackingView(state);
    const viability = buildViabilityIndex(state, view);

    const regions: RegionView[] = state.regions.map((region) => {
      const candidates = viability.only(region.cells);
      const remaining = Math.max(0, region.starsRequired - starCountInRegion(view, region.id));
      return {
        regionId: region.id,
        cells: region.cells,
        remaining,
        candidates,
        // A region that still needs stars but cannot place them is a broken
        // board: "it must spend one here" would be true of every unit then.
        placeable: remaining <= 0 || packsAtLeast(view, candidates, remaining),
      };
    });

    const applications: SchemaApplication[] = [];

    // Rows first, then columns, as the old body scanned them. Within a kind the
    // index order is the old order too, and the runtime reads the first
    // application, so this order is part of the rule.
    for (const kind of ['row', 'column'] as const) {
      const unitCount = kind === 'row' ? state.rows.length : state.cols.length;
      const unitCells = (index: number) =>
        kind === 'row' ? state.rows[index].cells : state.cols[index].cells;

      for (let index = 0; index < unitCount; index += 1) {
        const remaining = Math.max(0, state.starsPerLine - starCountInLine(view, kind, index));
        if (remaining <= 0) continue;

        const confined = confinedRegions(view, regions, kind, index);
        if (confined.length < remaining) continue;

        const selected = confined.slice(0, remaining);
        const selectedIds = new Set(selected.map((region) => region.regionId));
        const cells = unitCells(index);

        const crosses = cells.filter(
          (cellId) =>
            state.cellStates[cellId] === CellState.Unknown &&
            !selectedIds.has(view.regionByCell[cellId]),
        );
        if (crosses.length === 0) continue;

        const confinedCells = cells.filter(
          (cellId) =>
            state.cellStates[cellId] === CellState.Unknown &&
            selectedIds.has(view.regionByCell[cellId]),
        );

        const confinement: Confinement = {
          unitKind: kind,
          unitIndex: index,
          groupId: `${kind === 'row' ? 'row' : 'col'}_${index}`,
          remaining,
          regionIds: selected.map((region) => region.regionId),
          confinedCells,
          crosses,
        };

        const deductions: SchemaDeduction[] = crosses.map(
          (cellId): SchemaDeduction => ({ cell: cellId, type: 'forceEmpty' }),
        );

        // Saturating the unit's quota with the confined regions is what rules
        // the other cells out, so the claim is a band budget: the unit's
        // remaining stars, and the one star each selected region has to spend
        // there.
        const budget = buildBudget(state, confinement, selected);
        applications.push({
          schemaId: 'G18_sharedRowColumn',
          claims: crosses.map((cellId): CellClaim => ({
            cell: cellId,
            value: 'cross',
            reason: { kind: 'saturation', budget, cells: crosses },
          })),
          params: {
            unitKind: kind,
            areaId: index,
            remainingStars: remaining,
            regionIds: confinement.regionIds,
            confinedCells,
            forcedEmpty: crosses,
          },
          deductions,
          explanation: buildExplanation(confinement),
        });
      }
    }

    return applications;
  },
};
