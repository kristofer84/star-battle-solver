/**
 * G3 – Locked Line
 *
 * A projection rule between two units. When every cell that can still take a
 * star for region R lies inside one row (or column) L, then:
 *
 *   - the shared cells take the stars: R's remaining stars are inside L, so the
 *     region's candidate set is narrowed to `viable ∩ L` (an area deduction on
 *     the region, `starsRequired` = R's remaining stars);
 *   - the rest of the containing unit cannot: L already has to supply exactly
 *     those stars, so every other cell of L must be a cross.
 *
 * Why "exactly": `viable` keeps a region's placed stars, so a region whose
 * candidates sit in one line has *all* of its stars in that line. That gives
 * `starsInLine ≥ starsInRegion`, i.e. `lineRemaining ≤ regionRemaining`. The
 * equality branch is the consistent one, and it is the only one the rule
 * reasons about: a strict inequality means the line cannot hold what the region
 * still needs, so the board is already broken and G3 stays quiet instead of
 * marking cells on a contradiction.
 *
 * Candidates are the old `techniques/lockedLine.ts` viability set: not a cross,
 * a star always, and an unknown cell only while its row and column are short of
 * their quota and it does not touch a star. That is what makes the projection
 * sound on a partially filled board rather than only on an empty one.
 *
 * Tier 2, priority 5: one pass over the regions, no search. G3 sits with the
 * other projection schemas (D1/D2), after the counting rules that answer first.
 */

import type { Schema, SchemaContext, SchemaApplication, SchemaDeduction } from '../types';
import type { CellClaim } from '../explanation/claims';
import type { BoardState, CellId, Region } from '../model/types';
import { CellState, cellIdToCoord, coordToCellId } from '../model/types';
import { getNeighbors8 } from '../helpers/cellHelpers';
import { countStarsInUnit } from '../helpers/units';
import { remainingStars } from '../../helpers';

interface StarCounts {
  rowStars: number[];
  colStars: number[];
  regionStars: Map<number, number>;
}

function countStars(state: BoardState): StarCounts {
  const { size } = state;
  const rowStars = new Array<number>(size).fill(0);
  const colStars = new Array<number>(size).fill(0);
  const regionStars = new Map<number, number>();

  for (const region of state.regions) {
    for (const cellId of region.cells) {
      if (state.cellStates[cellId] !== CellState.Star) continue;
      const { row, col } = cellIdToCoord(cellId, size);
      rowStars[row] += 1;
      colStars[col] += 1;
      regionStars.set(region.id, (regionStars.get(region.id) ?? 0) + 1);
    }
  }

  return { rowStars, colStars, regionStars };
}

function regionOfCell(state: BoardState): Map<CellId, number> {
  const map = new Map<CellId, number>();
  for (const region of state.regions) {
    for (const cellId of region.cells) map.set(cellId, region.id);
  }
  return map;
}

/** The cells a region can still place a star in; placed stars are included. */
function viableCells(state: BoardState, region: Region, counts: StarCounts): CellId[] {
  const { size } = state;
  const viable: CellId[] = [];

  for (const cellId of region.cells) {
    const cellState = state.cellStates[cellId];

    if (cellState === CellState.Empty) continue;
    if (cellState === CellState.Star) {
      viable.push(cellId);
      continue;
    }

    const { row, col } = cellIdToCoord(cellId, size);
    if (counts.rowStars[row] >= state.starsPerLine) continue;
    if (counts.colStars[col] >= state.starsPerLine) continue;

    const touchesStar = getNeighbors8(cellId, size).some(
      (neighbor) => state.cellStates[coordToCellId(neighbor, size)] === CellState.Star,
    );
    if (touchesStar) continue;

    viable.push(cellId);
  }

  return viable;
}

/**
 * The typed reason for the crosses: the region's remaining stars are all inside
 * the line, so the line's quota is spent on them and nothing else in it can be
 * a star.
 *
 * The deduction the schema also emits (an area fact over the region's viable
 * cells) is not a mark, so it gets no claim; the crosses are the part a hint can
 * act on.
 */
function buildClaims(
  regionId: number,
  line: { kind: 'row' | 'column'; index: number },
  remaining: number,
  forcedEmpty: CellId[],
): CellClaim[] {
  return forcedEmpty.map((cell) => ({
    cell,
    value: 'cross' as const,
    reason: {
      kind: 'lockedLine' as const,
      region: regionId,
      line: { kind: line.kind, index: line.index },
      need: remaining,
      outside: forcedEmpty,
    },
  }));
}

export const G3Schema: Schema = {
  id: 'G3_lockedLine',
  kind: 'multiRegion',
  priority: 5,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state } = ctx;
    const applications: SchemaApplication[] = [];
    const counts = countStars(state);
    const cellRegion = regionOfCell(state);
    const viableSet = new Set<CellId>();

    for (const region of state.regions) {
      const regionStars = counts.regionStars.get(region.id) ?? 0;
      const regionRemaining = remainingStars(region.starsRequired, regionStars);
      if (regionRemaining <= 0) continue;

      const viable = viableCells(state, region, counts);
      if (viable.length < regionRemaining) continue;

      viableSet.clear();
      for (const cellId of viable) viableSet.add(cellId);

      const rows = new Set(viable.map((cellId) => cellIdToCoord(cellId, state.size).row));
      const cols = new Set(viable.map((cellId) => cellIdToCoord(cellId, state.size).col));

      // A region confined to one line: the projection half. When a single
      // candidate is the whole set it is confined to one row and to one column
      // at once; the row branch wins, as it did in the old technique.
      const line: { kind: 'row' | 'column'; index: number; cells: CellId[] } | null =
        rows.size === 1
          ? { kind: 'row', index: Array.from(rows)[0], cells: state.rows[Array.from(rows)[0]].cells }
          : cols.size === 1
            ? { kind: 'column', index: Array.from(cols)[0], cells: state.cols[Array.from(cols)[0]].cells }
            : null;
      if (!line) continue;

      // The rest of the containing unit cannot: the line has to spend exactly
      // its remaining stars on the region, so nothing else in it can be a star.
      const lineRemaining = remainingStars(state.starsPerLine, countStarsInUnit(state, line.cells));
      if (lineRemaining !== regionRemaining) continue;

      const forcedEmpty = line.cells.filter(
        (cellId) =>
          state.cellStates[cellId] === CellState.Unknown &&
          !viableSet.has(cellId) &&
          cellRegion.get(cellId) !== region.id,
      );
      if (forcedEmpty.length === 0) continue;

      const deductions: SchemaDeduction[] = [
        {
          kind: 'area',
          areaType: 'region',
          areaId: region.id,
          candidates: viable,
          starsRequired: regionRemaining,
        },
        ...forcedEmpty.map((cellId): SchemaDeduction => ({ cell: cellId, type: 'forceEmpty' })),
      ];

      applications.push({
        schemaId: 'G3_lockedLine',
        params: {
          case: line.kind === 'row' ? 'regionInRow' : 'regionInColumn',
          regionId: region.id,
          lineKind: line.kind,
          lineIndex: line.index,
          remainingStars: regionRemaining,
          candidates: viable.length,
          forcedEmpty,
        },
        deductions,
        claims: buildClaims(region.id, line, regionRemaining, forcedEmpty),
      });
    }

    return applications;
  },
};
