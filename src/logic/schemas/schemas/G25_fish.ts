/**
 * G25 – Fish (X-Wing, Swordfish, Jellyfish)
 *
 * If N base units (rows or columns) can only spend their remaining stars inside
 * the same N cover units (columns or rows), and the base units' remaining stars
 * equal the cover units' remaining stars, then the cover units take every one of
 * their stars from the base units. Any cell of a cover unit outside the base
 * units is therefore a cross.
 *
 * The equality is not a refinement, it is what makes the rule sound when
 * `starsPerLine > 1`: without it the cover units could take stars from units
 * outside the base set, and the eliminations would not hold. This is the rule the
 * deleted `techniques/fish.ts` implemented, including its two notions of
 * "possible" (empty, and not adjacent to a placed star) rather than the schema's
 * stronger viability test. That is deliberate: a tighter candidate set cannot
 * turn a hit into a miss here — the cover set is a union over candidates, so
 * dropping a cell can only shrink it — but it can change which hits exist, and a
 * port may not change behaviour. If a cell that a quota has already ruled out
 * happens to be the only thing keeping a cover unit in the pattern, the weaker
 * test is the one the port keeps.
 *
 * Enumeration budget, measured rather than assumed. The scan is
 *
 *   baseType (2) × fish size (2..4) × C(units that still need stars, size)
 *
 * which on a 10×10 board is at most 2 × (45 + 120 + 210) = 750 subsets, each
 * costing one pass over at most four base units and their cells. That is bounded
 * by the board, not by the position, so it fits `apply()` with no budget of its
 * own: the timed cost is in the port report, and it is two orders of magnitude
 * under the 500 ms plain-pass budget even when every unit is still open. (The
 * deleted body scanned the same space with the same bound; nothing here is
 * slower than what it replaced.)
 *
 * What is not carried over: the `nextHintId` counter and the `Hint` assembly,
 * which the runtime does for every schema from the deductions and the
 * explanation instance.
 *
 * Tier 3, priority 25: with the other pattern rules, after the counting schemas.
 */

import type {
  Schema,
  SchemaContext,
  SchemaApplication,
  ExplanationInstance,
  SchemaDeduction,
} from '../types';
import type { BoardState, CellId } from '../model/types';
import { CellState, cellIdToCoord, coordToCellId } from '../model/types';
import { getNeighbors8 } from '../helpers/cellHelpers';
import type { CellClaim } from '../explanation/claims';
import { bandLabel, starWord } from '../explanation/labels';

/** Largest fish the guide has a name for; the old body capped at 4 as well. */
const MAX_FISH_SIZE = 4;

type UnitType = 'row' | 'column';

interface FishHit {
  baseType: UnitType;
  baseUnits: number[];
  coverUnits: number[];
  fishSize: number;
  remaining: number;
  possibleCells: CellId[];
  eliminations: CellId[];
}

function isPossible(state: BoardState, cellId: CellId): boolean {
  if (state.cellStates[cellId] !== CellState.Unknown) return false;
  for (const neighbour of getNeighbors8(cellId, state.size)) {
    if (state.cellStates[coordToCellId(neighbour, state.size)] === CellState.Star) return false;
  }
  return true;
}

function unitCells(state: BoardState, type: UnitType, index: number): CellId[] {
  return type === 'row' ? state.rows[index].cells : state.cols[index].cells;
}

function starsIn(state: BoardState, cells: CellId[]): number {
  let stars = 0;
  for (const cellId of cells) if (state.cellStates[cellId] === CellState.Star) stars += 1;
  return stars;
}

/** Cover index of a cell: the column for row-fish, the row for column-fish. */
function coverOf(cellId: CellId, size: number, baseType: UnitType): number {
  const { row, col } = cellIdToCoord(cellId, size);
  return baseType === 'row' ? col : row;
}

function* combinations(items: number[], k: number): Generator<number[]> {
  const current: number[] = [];
  function* walk(start: number): Generator<number[]> {
    if (current.length === k) {
      yield [...current];
      return;
    }
    const last = items.length - (k - current.length);
    for (let i = start; i <= last; i += 1) {
      current.push(items[i]);
      yield* walk(i + 1);
      current.pop();
    }
  }
  if (k <= 0 || k > items.length) return;
  yield* walk(0);
}

interface UnitScan {
  /** Units that still need at least one star. */
  open: number[];
  remaining: Map<number, number>;
  possible: Map<number, CellId[]>;
}

function scanUnits(state: BoardState, baseType: UnitType): UnitScan {
  const open: number[] = [];
  const remaining = new Map<number, number>();
  const possible = new Map<number, CellId[]>();

  const count = baseType === 'row' ? state.rows.length : state.cols.length;
  for (let index = 0; index < count; index += 1) {
    const cells = unitCells(state, baseType, index);
    const need = state.starsPerLine - starsIn(state, cells);
    if (need <= 0) continue;
    open.push(index);
    remaining.set(index, need);
    possible.set(index, cells.filter((cellId) => isPossible(state, cellId)));
  }

  return { open, remaining, possible };
}

function fishNameFor(fishSize: number): string {
  if (fishSize === 2) return 'X-Wing';
  if (fishSize === 3) return 'Swordfish';
  return `${fishSize}-Fish`;
}

/** Every fish on the board, in the order the old body tried them. */
function findFish(state: BoardState): FishHit[] {
  const hits: FishHit[] = [];
  const { size, starsPerLine } = state;

  for (const baseType of ['row', 'column'] as const) {
    const coverType: UnitType = baseType === 'row' ? 'column' : 'row';
    const scan = scanUnits(state, baseType);

    for (let fishSize = 2; fishSize <= Math.min(MAX_FISH_SIZE, size - 1); fishSize += 1) {
      for (const baseUnits of combinations(scan.open, fishSize)) {
        const coverSet = new Set<number>();
        const possibleCells: CellId[] = [];
        let baseRemaining = 0;

        for (const unit of baseUnits) {
          baseRemaining += scan.remaining.get(unit) ?? 0;
          for (const cellId of scan.possible.get(unit) ?? []) {
            coverSet.add(coverOf(cellId, size, baseType));
            possibleCells.push(cellId);
          }
        }

        // The base units must confine themselves to exactly fishSize covers.
        if (coverSet.size !== fishSize) continue;
        if (baseRemaining === 0) continue;

        const coverUnits = [...coverSet].sort((left, right) => left - right);
        let coverRemaining = 0;
        for (const cover of coverUnits) {
          coverRemaining += starsPerLine - starsIn(state, unitCells(state, coverType, cover));
        }

        // The equality that lets the cover units take all their stars from the
        // base units and nothing from outside them.
        if (baseRemaining !== coverRemaining) continue;

        const baseOf = new Set(baseUnits);
        const eliminations: CellId[] = [];
        for (const cover of coverUnits) {
          for (const cellId of unitCells(state, coverType, cover)) {
            if (state.cellStates[cellId] !== CellState.Unknown) continue;
            const baseIndex = coverOf(cellId, size, coverType);
            if (baseOf.has(baseIndex)) continue;
            eliminations.push(cellId);
          }
        }
        if (eliminations.length === 0) continue;

        hits.push({
          baseType,
          baseUnits,
          coverUnits,
          fishSize,
          remaining: baseRemaining,
          possibleCells,
          eliminations: eliminations.sort((left, right) => left - right),
        });
      }
    }
  }

  return hits;
}

/**
 * The typed reason for one fish, or null when there is nothing to eliminate.
 *
 * A fish is a named catalogue pattern, not an arithmetic derivation, so the
 * reason is `pattern`: the source names the fish, its base units and the cover
 * units that claim its remaining stars - built from the same fields the
 * deduction used, so the count cannot drift - and `proved` is the cell list the
 * eliminations are.
 */
function fishClaims(hit: FishHit): CellClaim[] | null {
  if (hit.eliminations.length === 0) return null;
  const coverType = hit.baseType === 'row' ? 'column' : 'row';
  const source =
    `${fishNameFor(hit.fishSize)} on ${bandLabel(hit.baseUnits, hit.baseType)} `
    + `(${hit.remaining} ${starWord(hit.remaining)} confined to ${bandLabel(hit.coverUnits, coverType)})`;
  const proved = [...hit.eliminations].sort((left, right) => left - right);
  return proved.map((cellId) => ({
    cell: cellId,
    value: 'cross' as const,
    // One claim per eliminated cell, and `proved` is that cell: the renderer
    // writes one sentence per claim, so listing the whole sweep in each would
    // repeat the list once per elimination.
    reason: { kind: 'pattern' as const, source: { kind: 'catalogue' as const, label: source }, proved: [cellId] },
  }));
}

function buildExplanation(hit: FishHit): ExplanationInstance {
  return {
    schemaId: 'G25_fish',
    steps: [
      {
        kind: 'fishPattern',
        entities: {
          fishName: fishNameFor(hit.fishSize),
          baseType: hit.baseType,
          coverType: hit.baseType === 'row' ? 'column' : 'row',
          baseUnits: hit.baseUnits,
          coverUnits: hit.coverUnits,
          fishSize: hit.fishSize,
          remaining: hit.remaining,
          possibleCells: hit.possibleCells,
          forcedEmpty: hit.eliminations,
          cells: [...hit.possibleCells, ...hit.eliminations],
        },
      },
    ],
  };
}

export const G25Schema: Schema = {
  id: 'G25_fish',
  kind: 'mixed',
  priority: 25,
  tier: 3,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state } = ctx;
    if (state.starsPerLine < 1) return [];

    const hits = findFish(state);
    const applications: SchemaApplication[] = [];

    for (const hit of hits) {
      const deductions: SchemaDeduction[] = [
        // The pattern itself: every remaining base star lives in these cells.
        {
          kind: 'exclusive-set',
          cells: [...hit.possibleCells].sort((left, right) => left - right),
          starsRequired: hit.remaining,
        },
        ...hit.eliminations.map((cellId): SchemaDeduction => ({ cell: cellId, type: 'forceEmpty' })),
      ];

      const claims = fishClaims(hit);
      applications.push({
        ...(claims ? { claims } : {}),
        schemaId: 'G25_fish',
        params: {
          fishName: fishNameFor(hit.fishSize),
          baseType: hit.baseType,
          baseUnits: hit.baseUnits,
          coverUnits: hit.coverUnits,
          fishSize: hit.fishSize,
          remaining: hit.remaining,
          possibleCells: hit.possibleCells,
          forcedEmpty: hit.eliminations,
        },
        deductions,
        explanation: buildExplanation(hit),
      });
    }

    return applications;
  },
};
