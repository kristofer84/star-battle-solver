/**
 * G12 – Square Counting
 *
 * A band of two adjacent rows (or columns) needs `remaining` more stars. Stars
 * are never adjacent, so inside such a band a star can only stand in a 2×2
 * window, and two stars can only share the band when their windows do not
 * overlap: along the band the windows start at positions p and p+2 (or further
 * apart). Enumerating every such packing tells three things:
 *
 *   - a cell that appears in every packing is a star;
 *   - when every packing uses the same set of window positions, each of those
 *     windows holds exactly one star;
 *   - when no packing exists, the band says nothing (the board is dead and a
 *     hint is not owed).
 *
 * This is the rule the deleted `techniques/squareCounting.ts` implemented with a
 * bitmask DFS. The arithmetic is unchanged; the port changes what it states and
 * how it stops:
 *
 *   - Viability is the schema helper's (`isViableStarCandidate`), so a cell that
 *     touches a star, or whose row, column or region is already full, is never a
 *     candidate. The window that already holds a star therefore falls out for
 *     free: every other cell of that window is an 8-neighbour of it.
 *   - A partial packing is accepted or rejected with `canPackTogether`, the same
 *     row/column/region/adjacency test the other packing schemas use. It is
 *     monotone, so pruning a partial packing that already fails cannot drop an
 *     arrangement.
 *   - The block fact is stated as an `exclusive-set` over the window's four
 *     cells (`starsRequired: 1`), not as a `block` deduction. The canonical block
 *     deduction addresses windows aligned on even coordinates (`2 * bRow`), and
 *     square counting's windows start at any position, so the bridge's
 *     block-index conversion would silently move an odd window by one row or
 *     column. The exclusive set says the same thing in cell space and needs no
 *     convention: these four cells hold exactly one star.
 *
 * Tier 2, priority 14: after G11_setDifferentials, last of the counting rules
 * that were still technique files.
 */

import type {
  Schema,
  SchemaContext,
  SchemaApplication,
  ExplanationInstance,
  SchemaDeduction,
} from '../types';
import type { BoardState, CellId } from '../model/types';
import type { CellClaim } from '../explanation/claims';
import { bandLabel, cellLabel } from '../explanation/labels';
import {
  buildPackingView,
  buildViabilityIndex,
  canPackTogether,
  starCountInLine,
  type PackingView,
  type ViabilityIndex,
} from '../helpers/packingCapacity';

type BandKind = 'row' | 'column';

interface BandView {
  kind: BandKind;
  /** The two row or column indices, ascending. */
  units: [number, number];
  /** Stars the two units still need together. */
  remaining: number;
}

interface Window {
  /** Position of the window's top-left cell along the band. */
  position: number;
  topLeft: CellId;
  cells: CellId[];
  /** Cells of the window that could still take a star. */
  placeable: CellId[];
}

interface BandResult {
  band: BandView;
  /** Number of non-overlapping window packings that survive every constraint. */
  arrangements: number;
  /** Cells of the band that appear in every packing. */
  forcedStars: CellId[];
  /** The window positions every packing uses, when they all use the same set. */
  uniqueWindows: Window[];
}

function collectBands(state: BoardState, view: PackingView): BandView[] {
  const bands: BandView[] = [];

  for (let start = 0; start + 1 < state.size; start += 1) {
    const rowsRemaining = Math.max(
      0,
      2 * view.starsPerLine
        - starCountInLine(view, 'row', start)
        - starCountInLine(view, 'row', start + 1),
    );
    bands.push({ kind: 'row', units: [start, start + 1], remaining: rowsRemaining });

    const colsRemaining = Math.max(
      0,
      2 * view.starsPerLine
        - starCountInLine(view, 'column', start)
        - starCountInLine(view, 'column', start + 1),
    );
    bands.push({ kind: 'column', units: [start, start + 1], remaining: colsRemaining });
  }

  return bands.filter((band) => band.remaining > 0);
}

function buildWindows(
  state: BoardState,
  viability: ViabilityIndex,
  band: BandView,
): Window[] {
  const { size } = state;
  const width = size - 1;
  const windows: Window[] = [];

  for (let position = 0; position < width; position += 1) {
    const topLeftRow = band.kind === 'row' ? band.units[0] : position;
    const topLeftCol = band.kind === 'row' ? position : band.units[0];
    const topLeft = topLeftRow * size + topLeftCol;
    const cells = [topLeft, topLeft + 1, topLeft + size, topLeft + size + 1];
    windows.push({
      position,
      topLeft,
      cells,
      placeable: cells.filter((cellId) => viability.viable[cellId] === 1),
    });
  }

  return windows;
}

/**
 * Enumerate the non-overlapping window packings of one band and read the forced
 * cells and the repeated window set off them.
 */
function evaluateBand(
  state: BoardState,
  view: PackingView,
  viability: ViabilityIndex,
  band: BandView,
): BandResult | null {
  const { size } = state;
  const width = size - 1;
  const { remaining } = band;

  // Only every other window can be taken, so this many blocks never fit.
  if (((width + 1) >> 1) < remaining) return null;

  const windows = buildWindows(state, viability, band);

  const byCell = new Map<CellId, number>();
  let arrangements = 0;
  /** One key per surviving arrangement: the window positions it uses. */
  const windowKeys: string[] = [];

  const chosen: CellId[] = [];
  const chosenPositions: number[] = [];

  const recordArrangement = (): void => {
    if (!canPackTogether(view, chosen)) return;
    arrangements += 1;
    for (const cellId of chosen) byCell.set(cellId, (byCell.get(cellId) ?? 0) + 1);
    windowKeys.push(chosenPositions.join(','));
  };

  const search = (position: number, starsLeft: number): void => {
    if (starsLeft === 0) {
      recordArrangement();
      return;
    }
    if (position >= width) return;
    // Not enough windows left even when every second one is taken.
    if ((((width - position) + 1) >> 1) < starsLeft) return;

    // Skip this window.
    search(position + 1, starsLeft);

    // Take it, then jump past its neighbour: windows at p and p+1 overlap.
    for (const cellId of windows[position].placeable) {
      chosen.push(cellId);
      chosenPositions.push(position);
      if (canPackTogether(view, chosen)) search(position + 2, starsLeft - 1);
      chosenPositions.pop();
      chosen.pop();
    }
  };

  search(0, remaining);

  if (arrangements === 0) return null;

  const forcedStars: CellId[] = [];
  for (const [cellId, count] of byCell) {
    if (count === arrangements) forcedStars.push(cellId);
  }
  forcedStars.sort((a, b) => a - b);

  // The window set is a fact only when every arrangement used the same one.
  const uniqueWindows: Window[] = [];
  const firstKey = windowKeys[0];
  if (firstKey !== undefined && firstKey !== '' && windowKeys.every((key) => key === firstKey)) {
    const positions = firstKey.split(',').map(Number);
    if (positions.length === remaining) {
      for (const position of positions) uniqueWindows.push(windows[position]);
    }
  }

  return { band, arrangements, forcedStars, uniqueWindows };
}

/**
 * The star claims: a cell every window packing uses.
 *
 * There is no unit whose quota states this (the argument is a band of two units
 * and a packing of 2×2 windows, not a row, column or region quota), and a
 * `pattern` claim reads as "rules out", which is the wrong direction for a star.
 * So the claim is the case split the rule actually ran: assume the cell is a
 * cross and the band can no longer place its remaining stars in non-overlapping
 * windows.
 */
function starClaims(result: BandResult, size: number): CellClaim[] {
  const { band } = result;
  const rowsOrCols = band.kind === 'row'
    ? bandLabel(band.units, 'row')
    : bandLabel(band.units, 'column');
  return result.forcedStars.map((cellId) => ({
    cell: cellId,
    value: 'star',
    reason: {
      kind: 'exhaustedCase',
      assumption: { cell: cellId, value: 'cross' },
      contradiction:
        `${rowsOrCols} place their remaining stars in non-overlapping 2×2 windows, ` +
        `and every such packing uses ${cellLabel(cellId, size)}.`,
    },
  }));
}

function buildStarsExplanation(result: BandResult): ExplanationInstance {
  const { band } = result;
  return {
    schemaId: 'G12_squareCounting',
    steps: [
      {
        kind: 'squareCountingBand',
        entities: {
          case: 'stars',
          unitKind: band.kind,
          units: band.units,
          band: band.kind === 'row'
            ? { kind: 'rowBand', rows: band.units }
            : { kind: 'colBand', cols: band.units },
          remaining: band.remaining,
          arrangements: result.arrangements,
          forced: result.forcedStars,
          cells: result.forcedStars,
        },
      },
    ],
  };
}

function buildBlocksExplanation(result: BandResult): ExplanationInstance {
  const { band, uniqueWindows } = result;
  return {
    schemaId: 'G12_squareCounting',
    steps: [
      {
        kind: 'squareCountingBand',
        entities: {
          case: 'blocks',
          unitKind: band.kind,
          units: band.units,
          band: band.kind === 'row'
            ? { kind: 'rowBand', rows: band.units }
            : { kind: 'colBand', cols: band.units },
          remaining: band.remaining,
          arrangements: result.arrangements,
          blocks: uniqueWindows.map((window) => window.topLeft),
          blockCells: uniqueWindows.flatMap((window) => window.cells),
          cells: uniqueWindows.flatMap((window) => window.cells),
        },
      },
    ],
  };
}

export const G12Schema: Schema = {
  id: 'G12_squareCounting',
  kind: 'bandBudget',
  priority: 14,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state } = ctx;
    const view = buildPackingView(state);
    const viability = buildViabilityIndex(state, view);

    const applications: SchemaApplication[] = [];

    for (const band of collectBands(state, view)) {
      const result = evaluateBand(state, view, viability, band);
      if (!result) continue;

      if (result.forcedStars.length > 0) {
        applications.push({
          schemaId: 'G12_squareCounting',
          claims: starClaims(result, state.size),
          params: {
            case: 'stars',
            unitKind: band.kind,
            units: band.units,
            remaining: band.remaining,
            arrangements: result.arrangements,
            forced: result.forcedStars,
          },
          deductions: result.forcedStars.map(
            (cellId): SchemaDeduction => ({ cell: cellId, type: 'forceStar' }),
          ),
          explanation: buildStarsExplanation(result),
        });
      }

      if (result.uniqueWindows.length > 0) {
        // No claims: this application states a set fact ("these four cells hold
        // exactly one star") and marks no cell, so there is no `CellClaim` to
        // make. `buildSchemaNarrative` falls back to the explanation instance,
        // which is why it is still here.
        applications.push({
          schemaId: 'G12_squareCounting',
          params: {
            case: 'blocks',
            unitKind: band.kind,
            units: band.units,
            remaining: band.remaining,
            arrangements: result.arrangements,
            blocks: result.uniqueWindows.map((window) => window.topLeft),
          },
          deductions: result.uniqueWindows.map((window): SchemaDeduction => ({
            kind: 'exclusive-set',
            cells: window.cells,
            starsRequired: 1,
          })),
          explanation: buildBlocksExplanation(result),
        });
      }
    }

    return applications;
  },
};
