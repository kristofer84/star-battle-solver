/**
 * G22 – Kissing Ls
 *
 * Two L-shaped regions that touch ("kiss") still have to spend their own quotas,
 * and a star one of them places can rule cells out in the other. For a cell X of
 * region A, with region B the L it touches:
 *
 *   need(B)     = quota − stars already in B
 *   survivors   = the viable cells of B that no star at X would touch
 *
 * and `survivors < need(B)` means X cannot be a star, so X is a cross. The same
 * count runs the other way for the cells of B, against A. That is the whole rule
 * the deleted `techniques/kissingLs.ts` implemented, in the schema vocabulary:
 * the viability index replaces `isValidStarPlacement` plus a one-cell
 * `canPlaceAllStarsSimultaneously`, which answer the same question (a cell that
 * is unknown, touches no star, and whose row, column and region are all short of
 * quota).
 *
 * Where the arithmetic comes from: `helpers/shapePressure.ts`, shared with G23
 * and G24, because the M and the T run the identical count with the region
 * against itself. The shape source is the same one the technique used,
 * `findLShapes` in `src/logic/helpers.ts` (`tests/testFindLShapesHelper.test.ts`
 * pins it), so the port does not invent a second L detector; it reads
 * `ctx.puzzleState` for it, exactly as G16 reads the propagation helpers.
 *
 * What is not carried over: the `countSolutions`-free `isValidStarPlacement`
 * double-check the old body also ran per cell, because viability is that check.
 * Nothing else in the file decided anything: the technique emitted crosses only
 * (`analyzeKissingLs` never pushed a `place-star`), so `kissing-ls` never placed
 * a star.
 *
 * Overlap with G8, stated rather than hidden: G8_pressuredExclusion tests every
 * unit of the board, including every region, for a hypothetical star that leaves
 * it short of cells. A kissing-L cross is therefore also a G8 cross, and G8 sits
 * in tier 2, so in the pipeline it answers first whenever both apply. This row
 * is the shape-gated statement of the guide's own technique (a tier-3
 * idiosyncrasy), and it is what the guide's Kissing Ls section refers to now; it
 * exists so the rule is not lost when G8's guards (its slack guard, its
 * row-then-column-then-region witness order) decline the cell.
 *
 * Tier 3, priority 22: the shape rules run after every counting and set-logic
 * schema, as the guide's idiosyncrasy section does.
 */

import type {
  Schema,
  SchemaContext,
  SchemaApplication,
  ExplanationStep,
  SchemaDeduction,
} from '../types';
import type { BoardState, CellId } from '../model/types';
import { CellState } from '../model/types';
import type { CellClaim } from '../explanation/claims';
import {
  buildPackingView,
  buildViabilityIndex,
  starCountInRegion,
  type ViabilityIndex,
} from '../helpers/packingCapacity';
import { areAdjacent } from '../helpers/cellHelpers';
import {
  pressuredCrosses,
  shapePressureExplanation,
  shapePressureStep,
  survivorsAfterStar,
} from '../helpers/shapePressure';
import { findLShapes } from '../../helpers';
import type { LShapePattern } from '../../helpers';

/** The board the shape detectors and the catalog are defined on. */
function isSupportedBoard(state: BoardState): boolean {
  return state.size === 10 && state.starsPerLine === 2 && state.starsPerRegion === 2;
}

function cellIdsOf(cells: Array<{ row: number; col: number }>, size: number): CellId[] {
  return cells.map((cell) => cell.row * size + cell.col);
}

function touches(left: CellId[], right: CellId[], size: number): boolean {
  for (const a of left) {
    for (const b of right) {
      if (areAdjacent(a, b, size)) return true;
    }
  }
  return false;
}

interface RegionView {
  regionId: number;
  cells: CellId[];
  empties: CellId[];
  viable: CellId[];
  remaining: number;
}

function regionView(
  state: BoardState,
  shape: LShapePattern,
  viability: ViabilityIndex,
  view: ReturnType<typeof buildPackingView>,
): RegionView {
  const cells = cellIdsOf(shape.cells, state.size);
  const empties = cells.filter((cellId) => state.cellStates[cellId] === CellState.Unknown);
  return {
    regionId: shape.regionId,
    cells,
    empties,
    viable: viability.only(empties),
    remaining: Math.max(0, state.starsPerRegion - starCountInRegion(view, shape.regionId)),
  };
}

/** The crosses one cell pool forces because the other region would come up short. */
function crossesAgainst(
  pool: RegionView,
  target: RegionView,
  size: number,
): CellId[] {
  return pressuredCrosses(pool.viable, target.viable, target.remaining, size);
}

/**
 * The typed reason for one application's crosses, or null when a cell cannot be
 * justified.
 *
 * Each cross exists because a star there would leave the *other* L's region with
 * fewer cells than the stars it still needs, so the reason is `wouldStarve`
 * naming that region, its remaining count and the cells that survive the star.
 * No count is carried in prose: the survivors and the remaining stars are the
 * numbers the footprint count used.
 */
function kissingClaims(
  against: { target: RegionView; partner: RegionView; forced: CellId[] }[],
  size: number,
): CellClaim[] | null {
  const claims: CellClaim[] = [];
  for (const entry of against) {
    for (const cellId of entry.forced) {
      const survivors = survivorsAfterStar(cellId, entry.target.viable, size);
      // The count the schema used: a star here leaves fewer cells than stars.
      if (survivors.length >= entry.target.remaining) return null;
      claims.push({
        cell: cellId,
        value: 'cross',
        reason: {
          kind: 'wouldStarve',
          cell: cellId,
          unit: { kind: 'region', index: entry.target.regionId },
          needed: entry.target.remaining,
          viable: survivors,
        },
      });
    }
  }
  return claims.length > 0 ? claims : null;
}

function buildExplanation(
  against: { target: RegionView; partner: RegionView; forced: CellId[] }[],
  size: number,
): ReturnType<typeof shapePressureExplanation> {
  const steps: ExplanationStep[] = against.map((entry) =>
    shapePressureStep({
      shape: 'L',
      case: 'crosses',
      unit: { kind: 'region', id: `region_${entry.target.regionId}`, areaId: entry.target.regionId },
      regionIds: [entry.target.regionId, entry.partner.regionId],
      remaining: entry.target.remaining,
      candidateCells: entry.target.viable,
      survivors: entry.forced.length === 1
        ? survivorsAfterStar(entry.forced[0], entry.target.viable, size).length
        : undefined,
      forced: entry.forced,
      cells: [...entry.target.cells, ...entry.partner.cells, ...entry.forced],
    }),
  );
  return shapePressureExplanation('G22_kissingLs', steps);
}

export const G22Schema: Schema = {
  id: 'G22_kissingLs',
  kind: 'multiRegion',
  priority: 22,
  tier: 3,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state, puzzleState } = ctx;
    if (!puzzleState) return [];
    if (!isSupportedBoard(state)) return [];

    const shapes = findLShapes(puzzleState);
    if (shapes.length < 2) return [];

    const view = buildPackingView(state);
    const viability = buildViabilityIndex(state, view);
    const regions = new Map<number, RegionView>();
    for (const shape of shapes) regions.set(shape.regionId, regionView(state, shape, viability, view));

    const applications: SchemaApplication[] = [];

    // Pair order as the old body walked it: the first pair that yields a mark is
    // the one the resolver sees first.
    for (let i = 0; i < shapes.length; i += 1) {
      for (let j = i + 1; j < shapes.length; j += 1) {
        const a = regions.get(shapes[i].regionId);
        const b = regions.get(shapes[j].regionId);
        if (!a || !b) continue;
        if (a.remaining <= 0 && b.remaining <= 0) continue;
        if (a.empties.length === 0 || b.empties.length === 0) continue;
        if (!touches(a.cells, b.cells, state.size)) continue;

        // A star in A pressures B, and a star in B pressures A.
        const inA = crossesAgainst(a, b, state.size);
        const inB = crossesAgainst(b, a, state.size);
        if (inA.length === 0 && inB.length === 0) continue;

        const deductions: SchemaDeduction[] = [];
        const steps: { target: RegionView; partner: RegionView; forced: CellId[] }[] = [];

        // A cell of A is forced because B would come up short, so B is the
        // witness, and the other way round.
        if (inA.length > 0) {
          // The premise the count rests on: B's remaining stars are among its
          // viable cells, stated as an area fact so the pool can read it too.
          deductions.push({
            kind: 'area',
            areaType: 'region',
            areaId: b.regionId,
            candidates: b.viable,
            starsRequired: b.remaining,
          });
          steps.push({ target: b, partner: a, forced: inA });
        }
        if (inB.length > 0) {
          deductions.push({
            kind: 'area',
            areaType: 'region',
            areaId: a.regionId,
            candidates: a.viable,
            starsRequired: a.remaining,
          });
          steps.push({ target: a, partner: b, forced: inB });
        }
        for (const cellId of [...inA, ...inB].sort((left, right) => left - right)) {
          deductions.push({ cell: cellId, type: 'forceEmpty' });
        }

        const claims = kissingClaims(steps, state.size);
        applications.push({
          ...(claims ? { claims } : {}),
          schemaId: 'G22_kissingLs',
          params: {
            regions: [a.regionId, b.regionId].sort((left, right) => left - right),
            regionA: a.regionId,
            regionB: b.regionId,
            remainingA: a.remaining,
            remainingB: b.remaining,
            viableA: a.viable,
            viableB: b.viable,
            forcedCrosses: [...inA, ...inB].sort((left, right) => left - right),
            cells: [...a.cells, ...b.cells],
          },
          deductions,
          explanation: buildExplanation(steps, state.size),
        });
      }
    }

    return applications;
  },
};
