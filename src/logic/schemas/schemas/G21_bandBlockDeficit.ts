/**
 * G21 – Band Block Deficit
 *
 * A strip of two adjacent rows (or columns) must hold `2 × starsPerLine` stars.
 * A 2×2 window inside the strip holds at most one star, so a collection of `k`
 * disjoint star-free windows inside the strip can absorb at most `k` of the
 * stars still to come. Write
 *
 *   D   = 2 × starsPerLine − stars already in the strip
 *   eF  = empty cells of the strip that a candidate cell C does not touch
 *   eR  = empty cells of the strip that C does touch
 *
 * and suppose `k` disjoint star-free windows cover all of eF. Every star that
 * lands in eF lands in one of those windows (the windows cover the cells, and a
 * star in a covered cell uses that window's one star), so at most `k` stars can
 * go to eF, and at least `D − k` must go to eR. When `k ≤ D − 1` that is at
 * least one star, every cell of eR touches C, and C cannot be a star.
 *
 * Both halves are sound on their own terms: the windows are star-free in the
 * current position and inside the strip, so "at most one star per window" is the
 * board's own 2×2 rule, and the strip's quota is exact. The cross is the only
 * mark this rule states: the surplus `D − k` is a lower bound, and the pool reads
 * a stated count as exact (see `G14_compositeShapes` for the same restraint).
 *
 * This is `techniques/bandBlockDeficit.ts` as it stood, with its two bounds
 * (`n = 2` and windows up to `D − 1 ≤ 3`) unchanged. The old body returned the
 * first cross of the first strip that yielded one; the schema states every cross
 * that strip yields, so the mark the old body reported is always among them, and
 * the strip scan stops where it used to.
 *
 * The cover search is a small exact search instead of the old 2^n mask loop over
 * up to sixteen windows: a two-wide strip holds `size − 1` windows at most, and a
 * cover of at most three of them is found by enumerating subsets of that size,
 * which is 84 combinations in the worst case against 512 masks — and it stops at
 * the smallest cover, which is what `k ≤ D − 1` asks for.
 *
 * Tier 2, priority 21: the last of the projection schemas. It is a feasibility
 * search per strip and per cell, so it runs after everything that reads quotas
 * directly.
 *
 * Explanations: the cross is stated as an `exhaustedCase` claim (see
 * `buildClaims`). The strip's own star count is exact by counting here, so no
 * band budget is needed or built: `buildBandBudget` on the strip refuses this
 * board - five of the six regions reaching into columns 3–4 do not have a quota
 * that counting settles - and gating the rule on it would delete the only
 * application it has on the fixture board, for a sum the argument never uses.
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
import { bandLabel, cellLabel, starWord } from '../explanation/labels';

/** Strip width. `n = 1` reduces this rule to adjacent exclusion, G17's job. */
const STRIP_WIDTH = 2;

type Orientation = 'col' | 'row';

interface StripView {
  orientation: Orientation;
  start: number;
  indices: number[];
  cells: CellId[];
  stars: number;
  /** Stars the strip still has to take. */
  needed: number;
  empties: CellId[];
  /** 2×2 windows inside the strip that hold no star. */
  windows: CellId[][];
}

interface Candidate {
  strip: StripView;
  target: CellId;
  nearCells: CellId[];
  farCells: CellId[];
  /** Cells of the disjoint windows that cover `farCells`. */
  blockCells: CellId[];
}

function touches(size: number, a: CellId, b: CellId): boolean {
  const aCoord = cellIdToCoord(a, size);
  const bCoord = cellIdToCoord(b, size);
  return Math.abs(aCoord.row - bCoord.row) <= 1 && Math.abs(aCoord.col - bCoord.col) <= 1;
}

function inStrip(orientation: Orientation, start: number, cellId: CellId, size: number): boolean {
  const coord = cellIdToCoord(cellId, size);
  const position = orientation === 'col' ? coord.col : coord.row;
  return position >= start && position < start + STRIP_WIDTH;
}

function buildStrip(state: BoardState, orientation: Orientation, start: number): StripView {
  const { size, starsPerLine } = state;
  const indices = Array.from({ length: STRIP_WIDTH }, (_, offset) => start + offset);

  const cells: CellId[] = [];
  for (let line = 0; line < size; line += 1) {
    for (const index of indices) {
      cells.push(orientation === 'col' ? line * size + index : index * size + line);
    }
  }

  let stars = 0;
  const empties: CellId[] = [];
  for (const cellId of cells) {
    const cellState = state.cellStates[cellId];
    if (cellState === CellState.Star) stars += 1;
    else if (cellState === CellState.Unknown) empties.push(cellId);
  }

  const windows: CellId[][] = [];
  for (let line = 0; line < size - 1; line += 1) {
    const window: CellId[] = [];
    for (const rowOffset of [0, 1]) {
      for (const index of indices) {
        const row = orientation === 'col' ? line + rowOffset : indices[rowOffset];
        const col = orientation === 'col' ? index : line + rowOffset;
        window.push(row * size + col);
      }
    }
    let hasStar = false;
    let hasEmpty = false;
    for (const cellId of window) {
      if (state.cellStates[cellId] === CellState.Star) hasStar = true;
      else if (state.cellStates[cellId] === CellState.Unknown) hasEmpty = true;
    }
    if (hasStar || !hasEmpty) continue;
    windows.push(window);
  }

  return {
    orientation,
    start,
    indices,
    cells,
    stars,
    needed: STRIP_WIDTH * starsPerLine - stars,
    empties,
    windows,
  };
}

/**
 * Smallest set of pairwise disjoint windows whose cells include every cell of
 * `targets`, or null when there is none within `maxSize` windows.
 *
 * Sizes are tried in order, so the first cover found is a cover of the smallest
 * size — that is the `k` the surplus `D − k` is computed from, and a non-minimal
 * cover would only state a weaker bound.
 */
function findCover(targets: CellId[], windows: CellId[][], maxSize: number): CellId[] | null {
  if (targets.length === 0) return [];
  if (maxSize < 1) return null;

  const targetSet = new Set(targets);
  const useful = windows.filter((window) => window.some((cellId) => targetSet.has(cellId)));
  if (useful.length === 0) return null;

  const chosen: CellId[][] = [];
  const used = new Set<CellId>();

  function coversEverything(): boolean {
    for (const cellId of targetSet) {
      if (!used.has(cellId)) return false;
    }
    return true;
  }

  function visit(start: number, size: number): boolean {
    if (chosen.length === size) return coversEverything();
    if (useful.length - start < size - chosen.length) return false;

    for (let index = start; index < useful.length; index += 1) {
      const window = useful[index];
      if (window.some((cellId) => used.has(cellId))) continue;
      for (const cellId of window) used.add(cellId);
      chosen.push(window);
      if (visit(index + 1, size)) return true;
      chosen.pop();
      for (const cellId of window) used.delete(cellId);
    }

    return false;
  }

  for (let size = 1; size <= Math.min(maxSize, useful.length); size += 1) {
    if (visit(0, size)) return chosen.flat();
  }

  return null;
}

function buildExplanation(state: BoardState, candidate: Candidate): ExplanationInstance {
  const { strip } = candidate;
  return {
    schemaId: 'G21_bandBlockDeficit',
    steps: [
      {
        kind: 'bandBlockDeficit',
        entities: {
          band:
            strip.orientation === 'col'
              ? { kind: 'colBand', cols: strip.indices }
              : { kind: 'rowBand', rows: strip.indices },
          bandStars: STRIP_WIDTH * state.starsPerLine,
          starsInBand: strip.stars,
          neededStars: strip.needed,
          blocks: candidate.blockCells,
          farCells: candidate.farCells,
          nearCells: candidate.nearCells,
          cell: candidate.target,
          // Highlighted by runtime.ts: every cell the rule reads.
          cells: [...new Set([candidate.target, ...candidate.nearCells, ...candidate.farCells, ...candidate.blockCells])],
        },
      },
    ],
  };
}

/**
 * The claim behind the cross: assume the opposite and it cannot hold.
 *
 * This is the one rule in the band family whose reason is not a sum over
 * regions' quotas but a capacity bound (k disjoint star-free 2×2 windows hold at
 * most k stars), so `saturation`/`confinement` do not describe it: they speak
 * about a band budget built from regions, and two of the parents of that budget
 * do not even exist here. `wouldStarve` speaks about a unit running out of
 * *cells*, which is not the argument either (the far cells are there, they are
 * just capped at k). `exhaustedCase` is the shape that fits: the star at the
 * target is assumed and dies, and the numbers the contradiction uses are the
 * ones the search already decided with.
 */
function buildClaims(state: BoardState, candidate: Candidate): CellClaim[] {
  const { strip, target, farCells, blockCells } = candidate;
  const label = cellLabel(target, state.size);
  const band = strip.orientation === 'col'
    ? bandLabel(strip.indices, 'column')
    : bandLabel(strip.indices, 'row');
  const blockCount = blockCells.length / 4;
  const contradiction =
    `${band} would then have to place the ${strip.needed} ${starWord(strip.needed)} it still needs ` +
    `in the ${farCells.length} cells that do not touch ${label}, and the ${blockCount} disjoint ` +
    `2×2 block${blockCount === 1 ? '' : 's'} that cover those cells and hold no star can take ` +
    `at most ${blockCount} of them.`;

  return [{
    cell: target,
    value: 'cross',
    reason: {
      kind: 'exhaustedCase',
      assumption: { cell: target, value: 'star' },
      contradiction,
    },
  }];
}

export const G21Schema: Schema = {
  id: 'G21_bandBlockDeficit',
  kind: 'bandBudget',
  priority: 21,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state } = ctx;
    const { size } = state;

    // Columns first, then rows, each from the top: the order the old body
    // scanned strips in, and the order the runtime sees the marks in.
    for (const orientation of ['col', 'row'] as Orientation[]) {
      for (let start = 0; start + STRIP_WIDTH <= size; start += 1) {
        const strip = buildStrip(state, orientation, start);
        if (strip.needed <= 0 || strip.empties.length === 0) continue;

        const applications: SchemaApplication[] = [];

        for (let target = 0; target < size * size; target += 1) {
          if (state.cellStates[target] !== CellState.Unknown) continue;
          if (inStrip(orientation, start, target, size)) continue;

          const nearCells: CellId[] = [];
          const farCells: CellId[] = [];
          for (const cellId of strip.empties) {
            if (touches(size, cellId, target)) nearCells.push(cellId);
            else farCells.push(cellId);
          }
          if (nearCells.length === 0) continue;

          const blockCells = findCover(farCells, strip.windows, strip.needed - 1);
          if (blockCells === null) continue;

          const candidate: Candidate = { strip, target, nearCells, farCells, blockCells };
          const deductions: SchemaDeduction[] = [{ cell: target, type: 'forceEmpty' }];

          applications.push({
            claims: buildClaims(state, candidate),
            schemaId: 'G21_bandBlockDeficit',
            params: {
              bandKind: orientation === 'col' ? 'column' : 'row',
              bandIndices: strip.indices,
              bandStars: STRIP_WIDTH * state.starsPerLine,
              starsInBand: strip.stars,
              neededStars: strip.needed,
              blockCount: blockCells.length / 4,
              target,
              farCells,
              nearCells,
            },
            deductions,
            explanation: buildExplanation(state, candidate),
          });
        }

        // The old body returned the first cross of the first strip that yielded
        // one; that strip is done once it has stated all of its crosses.
        if (applications.length > 0) return applications;
      }
    }

    return [];
  },
};
