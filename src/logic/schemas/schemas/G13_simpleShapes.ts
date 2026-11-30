/**
 * G13 – Simple Shapes
 *
 * Small live shapes of a region force marks. In a 10×10 2★ puzzle a region
 * still needing `need` stars with only a handful of empty cells left has few
 * ways to spend them, and what every way has in common is forced:
 *
 *   1. Placement enumeration. Enumerate the ways to put `need` non-adjacent
 *      stars in the region's still viable empty cells.
 *        - a cell in every way is a star;
 *        - an empty cell that every way either touches or leaves in a row or
 *          column that the way fills is a cross.
 *      The enumeration is a superset of the real placements: it ignores what
 *      is already on the rest of the board, which can only remove ways, so
 *      "in every way" here implies "in every solution". That direction is the
 *      only one the rule uses.
 *   2. The shape catalog (`techniques/shapePatternCatalog.ts`) answers case 1
 *      for 2–6 cell shapes in O(1), from the same enumeration pre-computed
 *      per free polyomino. It is reused, not reimplemented.
 *   3. A four-cell region that forms a 1×4 or 4×1 strip spends that unit's
 *      whole quota there (region and line quotas are both 2), so the rest of
 *      the unit is empty. The old body also marked the cells touching the strip
 *      as crosses; that is not a separate rule, because every placement of two
 *      stars in four consecutive cells touches those cells, so case 1 reports
 *      them (and does so for every shape, not only the strip).
 *
 * What is not carried over: the old body's ordered scan of shapes (catalog,
 * then strips, then L, then T, then S, then "other") returned the first hit, and
 * its L-shape arm rule returned a star before the enumeration that implies it
 * ran. A schema states facts, not a scan order: every region that yields
 * something emits one application, and the resolver decides which one to show.
 * The L-shape arm star is a cell in every placement, so case 1 covers it.
 *
 * Tier 1, priority 5: cheap per region, no search outside the region, runs
 * right after the unit-quota schemas G1/G2.
 */

import type {
  Schema,
  SchemaContext,
  SchemaApplication,
  ExplanationInstance,
  ExplanationStep,
  SchemaDeduction,
} from '../types';
import type { BoardState, CellId } from '../model/types';
import { CellState, cellIdToCoord } from '../model/types';
import type { CellClaim } from '../explanation/claims';
import { bandLabel, regionListLabel } from '../explanation/labels';
import {
  buildPackingView,
  buildViabilityIndex,
  starCountInRegion,
} from '../helpers/packingCapacity';
import { lookupPattern } from '../../techniques/shapePatternCatalog';

/** Regions this rule reads: 2–8 live empty cells are tractable to enumerate. */
const MAX_ENUMERATED_EMPTIES = 8;
/** Above this the catalog cannot answer; the enumeration below still can. */
const MAX_CATALOG_EMPTIES = 6;

/** All ways to put `count` mutually non-adjacent stars among `cells`. */
function enumeratePlacements(cells: CellId[], count: number, size: number): CellId[][] {
  if (count === 0) return [[]];
  if (cells.length < count) return [];
  const placements: CellId[][] = [];

  for (let i = 0; i < cells.length; i += 1) {
    const cell = cells[i];
    const row = Math.floor(cell / size);
    const col = cell % size;
    const rest = cells.slice(i + 1).filter((other) => {
      const otherRow = Math.floor(other / size);
      const otherCol = other % size;
      return Math.abs(otherRow - row) > 1 || Math.abs(otherCol - col) > 1;
    });
    for (const tail of enumeratePlacements(rest, count - 1, size)) {
      placements.push([cell, ...tail]);
    }
  }

  return placements;
}

/** True when `cellId` is an 8-neighbour of one of `stars` (self does not count). */
function touchesAny(cellId: CellId, stars: CellId[], size: number): boolean {
  const row = Math.floor(cellId / size);
  const col = cellId % size;
  return stars.some((star) => {
    if (star === cellId) return false;
    const starRow = Math.floor(star / size);
    const starCol = star % size;
    return Math.abs(starRow - row) <= 1 && Math.abs(starCol - col) <= 1;
  });
}

interface ShapeMarks {
  stars: CellId[];
  /** Crosses the shape enumeration forces. */
  crosses: CellId[];
  /** Crosses the strip rule forces, when case 3 applies. */
  lineCrosses: CellId[];
  /** The line the region sits in, when case 3 applies. */
  unit?: { kind: 'row' | 'column'; index: number };
  emptyCount: number;
}

function regionMarks(
  state: BoardState,
  viability: Uint8Array,
  rowStars: number[],
  colStars: number[],
  starsPerLine: number,
  regionCells: CellId[],
  empties: CellId[],
  need: number,
  starsPerRegion: number,
): ShapeMarks {
  const { size } = state;
  const stars = new Set<CellId>();
  const crosses = new Set<CellId>();
  const lineCrosses = new Set<CellId>();

  // Case 2: catalog for the small shapes it knows.
  if (empties.length <= MAX_CATALOG_EMPTIES) {
    const coords = empties.map((cellId) => {
      const { row, col } = cellIdToCoord(cellId, size);
      return [row, col] as [number, number];
    });
    const pattern = lookupPattern(coords, need);
    if (pattern) {
      for (const [row, col] of pattern.forcedStars) {
        const cellId = row * size + col;
        if (state.cellStates[cellId] === CellState.Unknown) stars.add(cellId);
      }
      for (const [row, col] of pattern.forcedCrosses) {
        if (row < 0 || row >= size || col < 0 || col >= size) continue;
        const cellId = row * size + col;
        if (state.cellStates[cellId] === CellState.Unknown) crosses.add(cellId);
      }
    }
  }

  // Case 1: enumeration over the viable empties.
  const eligible = empties.filter((cellId) => viability[cellId] === 1);
  const placements = enumeratePlacements(eligible, need, size);

  if (placements.length > 0) {
    for (const cellId of eligible) {
      if (placements.every((placement) => placement.includes(cellId))) stars.add(cellId);
    }

    const inShape = new Set(empties);
    for (let cellId = 0; cellId < size * size; cellId += 1) {
      if (state.cellStates[cellId] !== CellState.Unknown) continue;
      if (stars.has(cellId)) continue;

      // A cell of the region that no placement uses cannot be a star.
      if (inShape.has(cellId)) {
        if (!placements.some((placement) => placement.includes(cellId))) crosses.add(cellId);
        continue;
      }

      const row = Math.floor(cellId / size);
      const col = cellId % size;
      const eliminatedByAll = placements.every((placement) => {
        if (touchesAny(cellId, placement, size)) return true;
        const starsInRow = placement.filter((star) => Math.floor(star / size) === row).length;
        if (rowStars[row] + starsInRow >= starsPerLine) return true;
        const starsInCol = placement.filter((star) => star % size === col).length;
        if (colStars[col] + starsInCol >= starsPerLine) return true;
        return false;
      });
      if (eliminatedByAll) crosses.add(cellId);
    }
  }

  // Case 3: a four-cell strip spends its line's whole quota there.
  const rows = new Set(regionCells.map((cellId) => Math.floor(cellId / size)));
  const cols = new Set(regionCells.map((cellId) => cellId % size));
  let unit: ShapeMarks['unit'];
  const isStrip = regionCells.length === 4 && starsPerRegion === starsPerLine;

  if (isStrip && rows.size === 1) {
    const row = Math.floor(regionCells[0] / size);
    const stripCols = regionCells.map((cellId) => cellId % size).sort((a, b) => a - b);
    if (stripCols[3] - stripCols[0] === 3) {
      unit = { kind: 'row', index: row };
      for (const rowCell of state.rows[row].cells) {
        if (regionCells.includes(rowCell)) continue;
        if (state.cellStates[rowCell] !== CellState.Unknown) continue;
        if (stars.has(rowCell)) continue;
        lineCrosses.add(rowCell);
      }
    }
  } else if (isStrip && cols.size === 1) {
    const col = regionCells[0] % size;
    const stripRows = regionCells.map((cellId) => Math.floor(cellId / size)).sort((a, b) => a - b);
    if (stripRows[3] - stripRows[0] === 3) {
      unit = { kind: 'column', index: col };
      for (const colCell of state.cols[col].cells) {
        if (regionCells.includes(colCell)) continue;
        if (state.cellStates[colCell] !== CellState.Unknown) continue;
        if (stars.has(colCell)) continue;
        lineCrosses.add(colCell);
      }
    }
  }

  for (const cellId of stars) {
    crosses.delete(cellId);
    lineCrosses.delete(cellId);
  }
  // The two cross sets are reported by two sentences, so keep them apart.
  for (const cellId of lineCrosses) crosses.delete(cellId);

  return {
    stars: [...stars].sort((a, b) => a - b),
    crosses: [...crosses].sort((a, b) => a - b),
    lineCrosses: [...lineCrosses].sort((a, b) => a - b),
    unit,
    emptyCount: empties.length,
  };
}

/**
 * Typed reasons for one region's marks.
 *
 * - a star is a region-quota claim: the region still needs `need` stars and they
 *   sit among its `empties`, which is the shape case 1 enumerates over;
 * - a cross is a pattern claim: the enumeration (or the strip rule) rules the
 *   cell out, and the source string is the clause that says which rule ran.
 *
 * Cases 1 and 3 are different rules, so their crosses get different sources even
 * when they land in the same application.
 */
function buildClaims(
  regionId: number,
  need: number,
  placed: number,
  empties: CellId[],
  marks: ShapeMarks,
): CellClaim[] {
  const claims: CellClaim[] = [];

  if (marks.lineCrosses.length > 0) {
    const unitText = marks.unit
      ? bandLabel([marks.unit.index], marks.unit.kind === 'row' ? 'row' : 'column')
      : 'one line';
    claims.push(...marks.lineCrosses.map((cellId): CellClaim => ({
      cell: cellId,
      value: 'cross',
      reason: {
        kind: 'pattern',
        source: { kind: 'stripInLine', region: regionId, line: marks.unit ?? { kind: 'row', index: 0 } },
        proved: marks.lineCrosses,
      },
    })));
  }

  for (const cellId of marks.stars) {
    claims.push({
      cell: cellId,
      value: 'star',
      reason: {
        kind: 'unitQuota',
        unit: { kind: 'region', index: regionId },
        need,
        cells: empties,
        placed,
      },
    });
  }

  if (marks.crosses.length > 0) {
    claims.push(...marks.crosses.map((cellId): CellClaim => ({
      cell: cellId,
      value: 'cross',
      reason: {
        kind: 'pattern',
        source: { kind: 'placements', region: regionId, need, cells: empties },
        proved: marks.crosses,
      },
    })));
  }

  return claims;
}

function buildExplanation(
  regionId: number,
  regionCells: CellId[],
  need: number,
  marks: ShapeMarks,
): ExplanationInstance {
  const shared = {
    regionId,
    region: { kind: 'region', regionId },
    need,
    emptyCells: marks.emptyCount,
    cells: regionCells,
  };
  const steps: ExplanationStep[] = [];

  if (marks.unit && marks.lineCrosses.length > 0) {
    steps.push({
      kind: 'smallShape',
      entities: {
        ...shared,
        case: 'unit',
        stars: [] as CellId[],
        crosses: [] as CellId[],
        lineCrosses: marks.lineCrosses,
        unit: marks.unit,
        cells: [...regionCells, ...marks.lineCrosses],
      },
    });
  }

  if (marks.stars.length > 0) {
    steps.push({
      kind: 'smallShape',
      entities: {
        ...shared,
        case: 'stars',
        stars: marks.stars,
        crosses: [] as CellId[],
        lineCrosses: [] as CellId[],
        cells: [...regionCells, ...marks.stars],
      },
    });
  }

  if (marks.crosses.length > 0) {
    steps.push({
      kind: 'smallShape',
      entities: {
        ...shared,
        case: 'crosses',
        stars: [] as CellId[],
        crosses: marks.crosses,
        lineCrosses: [] as CellId[],
        cells: [...regionCells, ...marks.crosses],
      },
    });
  }

  return { schemaId: 'G13_simpleShapes', steps };
}

export const G13Schema: Schema = {
  id: 'G13_simpleShapes',
  kind: 'core',
  priority: 5,
  tier: 1,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state } = ctx;
    // The rule is the 10×10 2★ one: the catalog is built for two stars per unit
    // and the unit rule needs region quota == line quota.
    if (state.size !== 10 || state.starsPerLine !== 2 || state.starsPerRegion !== 2) {
      return [];
    }

    const view = buildPackingView(state);
    const viability = buildViabilityIndex(state, view).viable;
    const applications: SchemaApplication[] = [];

    for (const region of state.regions) {
      const need = region.starsRequired - starCountInRegion(view, region.id);
      if (need <= 0) continue;

      const empties = region.cells.filter(
        (cellId) => state.cellStates[cellId] === CellState.Unknown,
      );
      if (empties.length < 2 || empties.length > MAX_ENUMERATED_EMPTIES) continue;

      const marks = regionMarks(
        state,
        viability,
        view.rowStars,
        view.colStars,
        view.starsPerLine,
        region.cells,
        empties,
        need,
        state.starsPerRegion,
      );
      if (marks.stars.length === 0 && marks.crosses.length === 0 && marks.lineCrosses.length === 0) continue;

      // Premise the whole rule rests on: the region's remaining stars are among
      // its empty cells. Stated as an area fact so the pool can use it too.
      const deductions: SchemaDeduction[] = [
        {
          kind: 'area',
          areaType: 'region',
          areaId: region.id,
          candidates: empties,
          starsRequired: need,
        },
        ...marks.stars.map((cellId): SchemaDeduction => ({ cell: cellId, type: 'forceStar' })),
        ...marks.crosses.map((cellId): SchemaDeduction => ({ cell: cellId, type: 'forceEmpty' })),
        ...marks.lineCrosses.map((cellId): SchemaDeduction => ({ cell: cellId, type: 'forceEmpty' })),
      ];

      applications.push({
        schemaId: 'G13_simpleShapes',
        claims: buildClaims(
          region.id,
          need,
          starCountInRegion(view, region.id),
          empties,
          marks,
        ),
        params: {
          regionId: region.id,
          need,
          emptyCells: empties.length,
          forcedStars: marks.stars,
          forcedCrosses: [...marks.crosses, ...marks.lineCrosses].sort((a, b) => a - b),
          unit: marks.unit,
          cells: region.cells,
        },
        deductions,
        explanation: buildExplanation(region.id, region.cells, need, marks),
      });
    }

    return applications;
  },
};
