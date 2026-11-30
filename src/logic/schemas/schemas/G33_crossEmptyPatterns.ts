/**
 * G33 – Cross-Empty Patterns
 *
 * A line that is nearly decided pins where its last stars can sit, and that
 * decides the cells beside those positions. Every case below is the same
 * observation: the crosses in a row or column leave a small number of
 * contiguous empty groups, the line's quota forces a star into a named position
 * of one group, and stars cannot touch — so the 8-neighbours of that position
 * outside the line are crosses.
 *
 *   crosses = 5, 5 adjacent empties   -> stars at the 2nd and 4th empty
 *   crosses = 5, empties split 2 + 3  -> a star at the middle of the 3
 *   crosses = 6, empties split 2 + 2  -> one star in each pair
 *   crosses = 7, empties split 1 + 2  -> the lone empty is a star, and the pair
 *                                       holds the other one
 *   1 star, crosses = 6, 3 adjacent    -> the last star is the middle cell
 *
 * This is `techniques/crossEmptyPatterns.ts` as it stood: same five cases, same
 * order (rows first, then columns), same `areCellsAdjacent*`, `findGroupOfThree`,
 * `findGroupsOfTwo` and `findOneThenTwoEmpty` guards, same "star only when it
 * cannot be blocked" check on the 1 + 2 case. The hint returned the first case
 * that matched; the schema returns every matching case as its own application,
 * in the same order, so the first application is the hint the technique would
 * have returned and the deduction pass sees the rest as well.
 *
 * The star case is the one place the two halves of the old rule differed: the
 * hint preferred the star and fell back to the pair's neighbours when the star
 * was impossible (quota full, or adjacent to a star), while the deduction list
 * always carried the neighbours. Both applications are emitted here, star first,
 * so the hint keeps that preference and the deduction list keeps that fact.
 *
 * Orientation: rows project vertically (the neighbours of a cell in a row are
 * above and below it), columns project horizontally.
 *
 * Tier 2, priority 33: a projection rule, after the counting and exclusion
 * schemas of the tier and before the branch pass.
 */

import type {
  Schema,
  SchemaApplication,
  SchemaContext,
} from '../types';
import type { CellClaim } from '../explanation/claims';
import type { Coords, PuzzleState } from '../../../types/puzzle';
import { coordToCellId } from '../model/types';
import type { CellId } from '../model/types';
import {
  rowCells,
  colCells,
  regionCells,
  emptyCells,
  countCrosses,
  countStars,
  getCell,
  neighbors8,
} from '../../helpers';

const SCHEMA_ID = 'G33_crossEmptyPatterns';

/** The cases, named by the pattern they read; the name picks the sentence. */
type PatternCase =
  | 'fiveAdjacent'
  | 'fiveSplit'
  | 'fourPairs'
  | 'oneThenTwoStar'
  | 'oneThenTwoCross'
  | 'threeWithStar';

/** Cells in a row are contiguous horizontally. */
function areCellsAdjacentInRow(cells: Coords[]): boolean {
  if (cells.length === 0) return false;
  const row = cells[0].row;
  if (!cells.every((cell) => cell.row === row)) return false;
  const sorted = [...cells].sort((a, b) => a.col - b.col);
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].col !== sorted[i - 1].col + 1) return false;
  }
  return true;
}

/** Cells in a column are contiguous vertically. */
function areCellsAdjacentInCol(cells: Coords[]): boolean {
  if (cells.length === 0) return false;
  const col = cells[0].col;
  if (!cells.every((cell) => cell.col === col)) return false;
  const sorted = [...cells].sort((a, b) => a.row - b.row);
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].row !== sorted[i - 1].row + 1) return false;
  }
  return true;
}

function areCellsAdjacent(cells: Coords[], isRow: boolean): boolean {
  return isRow ? areCellsAdjacentInRow(cells) : areCellsAdjacentInCol(cells);
}

/** Empty cells left and right of the given cells, deduplicated, in scan order. */
function findHorizontalAdjacentCells(state: PuzzleState, cells: Coords[]): Coords[] {
  const { size } = state.def;
  const adjacent: Coords[] = [];
  const seen = new Set<string>();

  for (const cell of cells) {
    for (const col of [cell.col - 1, cell.col + 1]) {
      if (col < 0 || col >= size) continue;
      const neighbour = { row: cell.row, col };
      const key = `${neighbour.row},${neighbour.col}`;
      if (seen.has(key)) continue;
      if (getCell(state, neighbour) !== 'empty') continue;
      seen.add(key);
      adjacent.push(neighbour);
    }
  }

  return adjacent;
}

/** Empty cells above and below the given cells, deduplicated, in scan order. */
function findVerticalAdjacentCells(state: PuzzleState, cells: Coords[]): Coords[] {
  const { size } = state.def;
  const adjacent: Coords[] = [];
  const seen = new Set<string>();

  for (const cell of cells) {
    for (const row of [cell.row - 1, cell.row + 1]) {
      if (row < 0 || row >= size) continue;
      const neighbour = { row, col: cell.col };
      const key = `${neighbour.row},${neighbour.col}`;
      if (seen.has(key)) continue;
      if (getCell(state, neighbour) !== 'empty') continue;
      seen.add(key);
      adjacent.push(neighbour);
    }
  }

  return adjacent;
}

/**
 * The group of three in a 2 + 3 split of five empties, or null. Both groups must
 * be contiguous, which rejects 4 + 1, 1 + 4 and 1 + 1 + 3.
 */
function findGroupOfThree(empties: Coords[], isRow: boolean): Coords[] | null {
  if (empties.length !== 5) return null;

  const sorted = [...empties].sort((a, b) => (isRow ? a.col - b.col : a.row - b.row));

  for (let i = 0; i <= 2; i += 1) {
    const groupOfThree = sorted.slice(i, i + 3);
    const groupOfTwo = [...sorted.slice(0, i), ...sorted.slice(i + 3)];
    if (groupOfTwo.length !== 2) continue;
    if (areCellsAdjacent(groupOfThree, isRow) && areCellsAdjacent(groupOfTwo, isRow)) {
      return groupOfThree;
    }
  }

  return null;
}

/** The two pairs of a 2 + 2 split of four empties, or null. */
function findGroupsOfTwo(
  empties: Coords[],
  isRow: boolean,
): { group1: Coords[]; group2: Coords[] } | null {
  if (empties.length !== 4) return null;

  const sorted = [...empties].sort((a, b) => (isRow ? a.col - b.col : a.row - b.row));

  for (let i = 1; i <= 2; i += 1) {
    const group1 = sorted.slice(0, i);
    const group2 = sorted.slice(i);
    if (group1.length !== 2 || group2.length !== 2) continue;
    if (areCellsAdjacent(group1, isRow) && areCellsAdjacent(group2, isRow)) {
      return { group1, group2 };
    }
  }

  return null;
}

/**
 * The lone empty followed by a contiguous pair in a 1 + 2 split of three
 * empties, or null.
 */
function findOneThenTwoEmpty(
  empties: Coords[],
  isRow: boolean,
): { single: Coords; pair: Coords[] } | null {
  if (empties.length !== 3) return null;

  const sorted = [...empties].sort((a, b) => (isRow ? a.col - b.col : a.row - b.row));
  const pair = [sorted[1], sorted[2]];
  if (!areCellsAdjacent(pair, isRow)) return null;

  return { single: sorted[0], pair };
}

/**
 * Whether the lone empty of a 1 + 2 split can actually hold the line's other
 * star: it must clear every existing star and every quota it sits in.
 */
function canPlaceStar(state: PuzzleState, cell: Coords): boolean {
  const { size, starsPerUnit } = state.def;
  if (neighbors8(cell, size).some((nb) => getCell(state, nb) === 'star')) return false;

  const rowStars = countStars(state, rowCells(state, cell.row));
  const colStars = countStars(state, colCells(state, cell.col));
  const regionId = state.def.regions[cell.row][cell.col];
  const regionStars = countStars(state, regionCells(state, regionId));

  return rowStars < starsPerUnit && colStars < starsPerUnit && regionStars < starsPerUnit;
}

/**
 * The typed reason for the marks: the line's crosses pin where its stars go, and
 * the cells beside those positions are decided.
 *
 * `crosses`/`stars` are the counts the case gate compared (`countCrosses` and
 * `countStars` for the line), so the sentence repeats the numbers the rule read
 * rather than the literal names of the pattern.
 */
function buildClaims(
  state: PuzzleState,
  lineKind: 'row' | 'column',
  lineIndex: number,
  pattern: PatternCase,
  empties: Coords[],
  focus: Coords[],
  verdict: Coords[],
  crosses: number,
  stars: number,
  placedStars: number,
  verdictType: 'forceStar' | 'forceEmpty',
): CellClaim[] {
  const size = state.def.size;
  const toCellId = (cell: Coords): CellId => coordToCellId(cell, size);
  return verdict.map((cell) => ({
    cell: toCellId(cell),
    value: verdictType === 'forceStar' ? 'star' as const : 'cross' as const,
    reason: {
      kind: 'linePattern' as const,
      unit: { kind: lineKind, index: lineIndex },
      pattern,
      emptyCells: empties.map(toCellId),
      focus: focus.map(toCellId),
      verdict: verdict.map(toCellId),
      crosses,
      stars,
      placedStars,
    },
  }));
}

function application(
  state: PuzzleState,
  lineKind: 'row' | 'column',
  lineIndex: number,
  pattern: PatternCase,
  empties: Coords[],
  focus: Coords[],
  verdict: Coords[],
  verdictType: 'forceStar' | 'forceEmpty',
  crosses: number,
  stars: number,
  placedStars: number,
): SchemaApplication {
  const size = state.def.size;

  return {
    schemaId: SCHEMA_ID,
    params: {
      case: pattern,
      unitKind: lineKind,
      areaId: lineIndex,
      emptyCells: empties.map((cell) => coordToCellId(cell, size)),
      focusCells: focus.map((cell) => coordToCellId(cell, size)),
      cellCount: verdict.length,
    },
    deductions: verdict.map((cell): { cell: CellId; type: 'forceStar' | 'forceEmpty' } => ({
      cell: coordToCellId(cell, size),
      type: verdictType,
    })),
    claims: buildClaims(
      state, lineKind, lineIndex, pattern, empties, focus, verdict,
      crosses, stars, placedStars, verdictType,
    ),
  };
}

/**
 * Every case that applies to one line, in the deleted hint's order. The
 * adjacent-5 case excludes the 2 + 3 case, as it did there.
 */
function lineApplications(
  state: PuzzleState,
  lineKind: 'row' | 'column',
  lineIndex: number,
): SchemaApplication[] {
  const isRow = lineKind === 'row';
  const cells = isRow ? rowCells(state, lineIndex) : colCells(state, lineIndex);
  const empties = emptyCells(state, cells);
  const crosses = countCrosses(state, cells);
  const stars = countStars(state, cells);
  const applications: SchemaApplication[] = [];

  /** The cells outside the line that this line's pinned positions block. */
  const beside = (focus: Coords[]): Coords[] =>
    isRow ? findVerticalAdjacentCells(state, focus) : findHorizontalAdjacentCells(state, focus);

  if (crosses === 5 && empties.length === 5) {
    if (areCellsAdjacent(empties, isRow)) {
      const sorted = [...empties].sort((a, b) => (isRow ? a.col - b.col : a.row - b.row));
      const focus = [sorted[1], sorted[3]];
      const verdict = beside(focus);
      if (verdict.length > 0) {
        applications.push(
          application(state, lineKind, lineIndex, 'fiveAdjacent', empties, focus, verdict, 'forceEmpty', crosses, state.def.starsPerUnit, stars),
        );
      }
    } else {
      const groupOfThree = findGroupOfThree(empties, isRow);
      if (groupOfThree) {
        const sorted = [...groupOfThree].sort((a, b) => (isRow ? a.col - b.col : a.row - b.row));
        const focus = [sorted[1]];
        const verdict = beside(focus);
        if (verdict.length > 0) {
          applications.push(
            application(state, lineKind, lineIndex, 'fiveSplit', empties, focus, verdict, 'forceEmpty', crosses, state.def.starsPerUnit, stars),
          );
        }
      }
    }
  }

  if (crosses === 6 && empties.length === 4) {
    const groups = findGroupsOfTwo(empties, isRow);
    if (groups) {
      const verdict = beside([...groups.group1, ...groups.group2]);
      if (verdict.length > 0) {
        applications.push(
          application(state, lineKind, lineIndex, 'fourPairs', empties, [], verdict, 'forceEmpty', crosses, state.def.starsPerUnit, stars),
        );
      }
    }
  }

  if (crosses === 7 && empties.length === 3) {
    const oneThenTwo = findOneThenTwoEmpty(empties, isRow);
    if (oneThenTwo) {
      // Star first: the hint preferred it, and the pair's neighbourhood is the
      // deduction that holds either way.
      if (canPlaceStar(state, oneThenTwo.single)) {
        applications.push(
          application(
            state,
            lineKind,
            lineIndex,
            'oneThenTwoStar',
            empties,
            [oneThenTwo.single],
            [oneThenTwo.single],
            'forceStar',
            crosses,
            state.def.starsPerUnit,
            stars,
          ),
        );
      }
      const verdict = beside(oneThenTwo.pair);
      if (verdict.length > 0) {
        applications.push(
          application(
            state,
            lineKind,
            lineIndex,
            'oneThenTwoCross',
            empties,
            oneThenTwo.pair,
            verdict,
            'forceEmpty',
            crosses,
            state.def.starsPerUnit,
            stars,
          ),
        );
      }
    }
  }

  if (stars === 1 && crosses === 6 && empties.length === 3 && areCellsAdjacent(empties, isRow)) {
    const sorted = [...empties].sort((a, b) => (isRow ? a.col - b.col : a.row - b.row));
    const focus = [sorted[1]];
    const verdict = beside(focus);
    if (verdict.length > 0) {
      applications.push(
        application(state, lineKind, lineIndex, 'threeWithStar', empties, focus, verdict, 'forceEmpty', crosses, state.def.starsPerUnit, stars),
      );
    }
  }

  return applications;
}

export const G33Schema: Schema = {
  id: SCHEMA_ID,
  kind: 'core',
  priority: 33,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { puzzleState: state } = ctx;
    // The rule reads the solver's own board (`rowCells`, `countCrosses`), so it
    // needs the PuzzleState. A BoardState-only caller gets no applications.
    if (!state) return [];

    const { size } = state.def;
    const applications: SchemaApplication[] = [];

    // Rows first, then columns: the deleted hint's scan order.
    for (let row = 0; row < size; row += 1) {
      applications.push(...lineApplications(state, 'row', row));
    }
    for (let col = 0; col < size; col += 1) {
      applications.push(...lineApplications(state, 'column', col));
    }

    return applications;
  },
};
