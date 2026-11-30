/**
 * G14 – Composite Shapes
 *
 * A row that meets the union of three regions in a small shape. Write
 *
 *   U  = a row,
 *   S  = U ∩ (A ∪ B ∪ C)        the composite shape,
 *   F  = the future stars of S  (stars not yet placed),
 *   rem(X) = quota − stars already in X.
 *
 * Two readings bound F from below, and both count only stars still to come:
 *
 *   rem(U) − |empty(U \ S)|                  the row's future stars inside S
 *   rem(A)+rem(B)+rem(C) − |empty((A∪B∪C) \ S)|   the union's future stars inside S
 *
 *   low(F)  = max(0, those two)
 *   high(F) = min(rem(U), rem(A)+rem(B)+rem(C), packable(empty(S)))
 *
 * and then
 *
 *   low(F) == |empty(S)|  → every empty cell of S is a star,
 *   high(F) == 0          → no empty cell of S is a star.
 *
 * This is the rule the deleted `techniques/compositeShapes.ts` implemented. Three
 * things change in the port, all of them arithmetic rather than new behaviour:
 *
 *   - The old hint body bounded the union by `max(rem(A), rem(B), rem(C))`, the
 *     old deduction body by their sum. The sum is the union's actual remaining
 *     quota, so the schema uses it; it is never weaker than the maximum, so it
 *     can only find more forced cells, never fewer.
 *   - `minStars` is compared with `empty(S)` only after the stars already in S
 *     are taken out (`low(F)`, not a count that mixed placed stars with future
 *     ones). The old body compared a total-star floor with an empty-cell count,
 *     which is why it needed a per-cell `countSolutions` re-check before it
 *     dared return a star. Here the floor and the cell set are the same thing.
 *   - The old deduction body also pushed `{kind: 'exclusive-set', starsRequired:
 *     starsNeeded}` for the intermediate case, where `starsNeeded` is a lower
 *     bound. The canonical resolver reads `starsRequired` as exact, so that
 *     deduction could turn "at least k of these" into "already has k, the rest
 *     are crosses". The schema states nothing in between: either the shape is
 *     full of stars or it cannot hold one. This is a fix, not a port.
 *
 * The direction is rows only, exactly as the deleted file: its column loop was
 * never written (`patternsChecked.threeRegionCol` stayed 0 and the timing key
 * was always '0.00'). Adding columns is a behaviour change and is left for a
 * separate commit with the states that show it.
 *
 * Tier 3, priority 15: it is the expensive one of the three shape rules and runs
 * only after every tier-1 and tier-2 schema has had its say.
 */

import type {
  Schema,
  SchemaContext,
  SchemaApplication,
  ExplanationInstance,
  SchemaDeduction,
} from '../types';
import type { CellId } from '../model/types';
import { CellState } from '../model/types';
import type { CellClaim } from '../explanation/claims';
import { bandLabel, regionListLabel } from '../explanation/labels';
import {
  buildPackingView,
  buildViabilityIndex,
  canPackTogether,
  starCountInRegion,
} from '../helpers/packingCapacity';

const NO_CELLS: CellId[] = [];

function buildExplanation(
  rowIndex: number,
  regionIds: number[],
  shapeCells: CellId[],
  empties: CellId[],
  shapeStars: number,
  rowRemaining: number,
  totalRemaining: number,
  forced: CellId[],
  kind: 'stars' | 'crosses',
): ExplanationInstance {
  return {
    schemaId: 'G14_compositeShapes',
    steps: [
      {
        kind: 'compositeShape',
        entities: {
          case: kind,
          areaId: rowIndex,
          unit: { kind: 'row', id: `row_${rowIndex}`, areaId: rowIndex },
          regionIds,
          regions: regionIds.map((regionId) => ({ kind: 'region', regionId })),
          shape: shapeCells,
          cells: shapeCells,
          empties,
          shapeStars,
          rowRemaining,
          totalRemaining,
          forced,
        },
      },
    ],
  };
}

/**
 * The typed reasons for one application, or null when the claim model cannot
 * state the argument.
 *
 * Stars: the row term winning the lower bound is exactly a saturated row -
 * `rem(row)` equals the row's empty count - so every empty cell of the row is a
 * star and a `unitQuota` claim names the count it used. When the region-union
 * term wins instead, the saturated set is a union of three regions, which is not
 * a unit, so no claim shape covers it and the application keeps its legacy
 * narrative.
 *
 * Crosses: `futureUpper` is 0, which the schema reads off the union's viable
 * cells. The claim model has no reason for "this cell cannot hold a star at
 * all", so the application states the rule instance as a catalogue `pattern`
 * (the source) and the cells it proved.
 */
function compositeShapeClaims(
  kind: 'stars' | 'crosses',
  rowIndex: number,
  regionIds: number[],
  empties: CellId[],
  rowEmptyCells: CellId[],
  rowRemaining: number,
  rowStars: number,
): CellClaim[] | null {
  if (kind === 'stars') {
    if (rowRemaining <= 0 || rowRemaining !== rowEmptyCells.length) return null;
    return empties.map((cellId) => ({
      cell: cellId,
      value: 'star' as const,
      reason: {
        kind: 'unitQuota' as const,
        unit: { kind: 'row' as const, index: rowIndex },
        need: rowRemaining,
        cells: rowEmptyCells,
        placed: rowStars,
      },
    }));
  }

  const source = `The union of ${regionListLabel(regionIds)} in ${bandLabel([rowIndex], 'row')}`;
  return empties.map((cellId) => ({
    cell: cellId,
    value: 'cross' as const,
    // One claim per cell, and `proved` is that cell: the renderer writes one
    // sentence per claim, so listing the whole sweep in each would repeat it.
    reason: { kind: 'pattern' as const, source: { kind: 'catalogue' as const, label: source }, proved: [cellId] },
  }));
}

export const G14Schema: Schema = {
  id: 'G14_compositeShapes',
  kind: 'multiRegion',
  priority: 15,
  tier: 3,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state } = ctx;
    const view = buildPackingView(state);
    const viability = buildViabilityIndex(state, view);
    const { regionByCell } = view;

    // Empty cells per region, once: every bound below is then a subtraction
    // rather than a scan of the trio's union.
    const regionEmpties = new Map<number, number>();
    for (const region of state.regions) {
      let empties = 0;
      for (const cellId of region.cells) {
        if (state.cellStates[cellId] === CellState.Unknown) empties += 1;
      }
      regionEmpties.set(region.id, empties);
    }

    const remainingById = new Map(
      state.regions.map((region) => [
        region.id,
        Math.max(0, region.starsRequired - starCountInRegion(view, region.id)),
      ]),
    );

    const applications: SchemaApplication[] = [];

    for (const row of state.rows) {
      const rowRemaining = Math.max(0, row.starsRequired - view.rowStars[row.rowIndex]);
      if (rowRemaining <= 0) continue;

      // The row's empty cells, grouped by region, and how many there are in
      // total. A triple's shape is the union of its three groups.
      const emptiesByRegion = new Map<number, CellId[]>();
      const rowEmptyCells: CellId[] = [];
      let rowEmpties = 0;
      for (const cellId of row.cells) {
        if (state.cellStates[cellId] !== CellState.Unknown) continue;
        rowEmpties += 1;
        rowEmptyCells.push(cellId);
        const regionId = regionByCell[cellId];
        const group = emptiesByRegion.get(regionId);
        if (group) group.push(cellId);
        else emptiesByRegion.set(regionId, [cellId]);
      }

      // Every region that still needs stars, whether or not it has an empty
      // cell in this row: a region that spends its stars elsewhere still bounds
      // the trio's union.
      const liveRegionIds = [...remainingById.entries()]
        .filter(([, remaining]) => remaining > 0)
        .map(([regionId]) => regionId);

      for (let ai = 0; ai < liveRegionIds.length; ai += 1) {
        for (let bi = ai + 1; bi < liveRegionIds.length; bi += 1) {
          for (let ci = bi + 1; ci < liveRegionIds.length; ci += 1) {
            const idA = liveRegionIds[ai];
            const idB = liveRegionIds[bi];
            const idC = liveRegionIds[ci];

            const emptiesA = emptiesByRegion.get(idA) ?? NO_CELLS;
            const emptiesB = emptiesByRegion.get(idB) ?? NO_CELLS;
            const emptiesC = emptiesByRegion.get(idC) ?? NO_CELLS;
            const shapeEmpties = emptiesA.length + emptiesB.length + emptiesC.length;
            if (shapeEmpties === 0) continue;

            const totalRemaining = (remainingById.get(idA) ?? 0)
              + (remainingById.get(idB) ?? 0)
              + (remainingById.get(idC) ?? 0);

            const emptyRowOutside = rowEmpties - shapeEmpties;
            const emptyUnionOutside = (regionEmpties.get(idA) ?? 0)
              + (regionEmpties.get(idB) ?? 0)
              + (regionEmpties.get(idC) ?? 0)
              - shapeEmpties;

            const futureLower = Math.max(
              0,
              rowRemaining - emptyRowOutside,
              totalRemaining - emptyUnionOutside,
            );
            // More stars than cells: the board is dead, no hint is owed.
            if (futureLower > shapeEmpties) continue;

            const viableEmpties = viability.count(emptiesA)
              + viability.count(emptiesB)
              + viability.count(emptiesC);
            const futureUpper = Math.min(rowRemaining, totalRemaining, viableEmpties);

            const regionIds = [idA, idB, idC];
            const empties = [...emptiesA, ...emptiesB, ...emptiesC];

            // Every empty cell of the shape is a star, or none of them can be.
            const allStars = futureLower === shapeEmpties && canPackTogether(view, empties);
            const noStars = !allStars && futureUpper === 0;
            if (!allStars && !noStars) continue;

            // Shape = the trio's cells in this row, straight from the row.
            const shapeCells: CellId[] = [];
            let shapeStars = 0;
            for (const cellId of row.cells) {
              if (!regionIds.includes(regionByCell[cellId])) continue;
              shapeCells.push(cellId);
              if (state.cellStates[cellId] === CellState.Star) shapeStars += 1;
            }

            const kind: 'stars' | 'crosses' = allStars ? 'stars' : 'crosses';
            const claims = compositeShapeClaims(
              kind,
              row.rowIndex,
              regionIds,
              empties,
              rowEmptyCells,
              rowRemaining,
              view.rowStars[row.rowIndex],
            );
            applications.push({
              ...(claims ? { claims } : {}),
              schemaId: 'G14_compositeShapes',
              params: {
                case: kind,
                areaId: row.rowIndex,
                regionIds,
                shape: shapeCells,
                empties,
                shapeStars,
                rowRemaining,
                totalRemaining,
                futureLower,
                futureUpper,
                forced: empties,
              },
              deductions: allStars
                ? [
                  { kind: 'exclusive-set', cells: empties, starsRequired: empties.length },
                  ...empties.map((cellId): SchemaDeduction => ({ cell: cellId, type: 'forceStar' })),
                ]
                : [
                  {
                    kind: 'area',
                    areaType: 'row',
                    areaId: row.rowIndex,
                    candidates: empties,
                    maxStars: 0,
                  },
                  ...empties.map((cellId): SchemaDeduction => ({ cell: cellId, type: 'forceEmpty' })),
                ],
              explanation: buildExplanation(
                row.rowIndex,
                regionIds,
                shapeCells,
                empties,
                shapeStars,
                rowRemaining,
                totalRemaining,
                empties,
                kind,
              ),
            });
          }
        }
      }
    }

    return applications;
  },
};
