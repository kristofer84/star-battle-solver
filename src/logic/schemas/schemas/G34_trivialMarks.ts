/**
 * G34 – Trivial Marks
 *
 * The two rules every solver starts with, in one schema because they are the
 * same rule from two directions: a mark is implied by the constraints already on
 * the board.
 *
 *   1. **Quota saturation.** A row, column or region that already holds its
 *      `starsPerUnit` stars cannot hold another one, so every empty cell in it is
 *      a cross.
 *   2. **Star adjacency.** Two stars may not touch, not even diagonally, so
 *      every empty cell in the 8-neighbourhood of a star is a cross.
 *
 * This is `techniques/trivialMarks.ts` as it stood. Its hint was one of these
 * four cases (rows, then columns, then regions, then adjacency) and its
 * deduction list was the union of all of them; the schema emits them as separate
 * applications in exactly that order, so `findBestSchemaApplication` still reads
 * the same case first and the deduction pass still sees every mark. The
 * difference is granularity: an application carries one unit's crosses (or one
 * star's), the old hint carried all of them at once, and the schema verifier
 * proves one mark per hint. That is the shape every ported schema has.
 *
 * Ordering. The rule is the most basic one in the guide, so it is priority 0,
 * the first row of tier 1 — ahead of E1/E2 (priority 1) and G1/G2/G13 (3-5).
 * G2_unitExactFill also states the saturation complement (`remaining === 0`); it
 * is kept because it is the exact-fill rule's own boundary case and the two
 * disagree on nothing. G34 runs first, so its sentence is the one a user reads
 * for a saturated unit.
 *
 * Relation to the schemas that also mark adjacency crosses: G17_adjacentExclusion
 * reasons about a candidate that no unit's remaining stars can reach, and G19
 * filters candidates by star adjacency while enumerating a region. Both are
 * deductions that need more than the star itself; this schema is the direct one,
 * and it runs before them.
 *
 * Tier 1, priority 0: the baseline rule.
 */

import type {
  ExplanationInstance,
  Schema,
  SchemaApplication,
  SchemaContext,
} from '../types';
import type { Coords, PuzzleState } from '../../../types/puzzle';
import { coordToCellId } from '../model/types';
import type { CellId } from '../model/types';
import {
  rowCells,
  colCells,
  regionCells,
  emptyCells,
  countStars,
  neighbors8,
} from '../../helpers';

/** The three units a quota applies to, in the order the deleted hint scanned them. */
const UNIT_KINDS = ['row', 'column', 'region'] as const;
type UnitKind = (typeof UNIT_KINDS)[number];

/** Coordinates of one row, column or region. */
function unitCells(state: PuzzleState, kind: UnitKind, index: number): Coords[] {
  if (kind === 'row') return rowCells(state, index);
  if (kind === 'column') return colCells(state, index);
  return regionCells(state, index);
}

/**
 * The region ids the board actually uses, ascending.
 *
 * The deleted rule looped `0..size-1`, which assumes region ids are 0-based and
 * contiguous. They are not always: the published example board numbers its
 * regions 1-10, so the old loop never looked at region 10, and the property test
 * in `tests/propertyTests.test.ts` asks for exactly that region. G2_unitExactFill
 * already iterates `state.regions`, so nothing was lost in a hint, but the
 * saturation was stated one schema late. Reading the ids off the board is
 * strictly more marks and no different rule.
 */
function regionIds(state: PuzzleState): number[] {
  const ids = new Set<number>();
  for (const row of state.def.regions) {
    for (const id of row) ids.add(id);
  }
  return [...ids].sort((a, b) => a - b);
}

function saturatedApplication(
  state: PuzzleState,
  kind: UnitKind,
  index: number,
  empties: Coords[],
): SchemaApplication {
  const size = state.def.size;
  const cells = empties.map((cell) => coordToCellId(cell, size));
  const unitId = kind === 'row' ? `row_${index}` : kind === 'column' ? `col_${index}` : `region_${index}`;

  const explanation: ExplanationInstance = {
    schemaId: 'G34_trivialMarks',
    steps: [
      {
        kind: 'countStarsInBand',
        entities: {
          unit: { kind, id: unitId, areaId: index },
          remainingStars: 0,
          emptyCells: cells,
          // Highlighted by runtime.ts: the unit and the cells it reads.
          cells,
        },
      },
    ],
  };

  return {
    schemaId: 'G34_trivialMarks',
    params: { case: 'saturated', unitKind: kind, areaId: index, cellCount: cells.length },
    deductions: cells.map((cell): { cell: CellId; type: 'forceEmpty' } => ({ cell, type: 'forceEmpty' })),
    explanation,
  };
}

function adjacencyApplication(state: PuzzleState, star: Coords, blocked: Coords[]): SchemaApplication {
  const size = state.def.size;
  const starId = coordToCellId(star, size);
  const cells = blocked.map((cell) => coordToCellId(cell, size));

  const explanation: ExplanationInstance = {
    schemaId: 'G34_trivialMarks',
    steps: [
      {
        kind: 'starAdjacency',
        entities: {
          stars: [starId],
          forcedEmpty: cells,
          // Highlighted by runtime.ts: the star and the cells it blocks.
          cells: [starId, ...cells],
        },
      },
    ],
  };

  return {
    schemaId: 'G34_trivialMarks',
    params: { case: 'adjacency', star: starId, cellCount: cells.length },
    deductions: cells.map((cell): { cell: CellId; type: 'forceEmpty' } => ({ cell, type: 'forceEmpty' })),
    explanation,
  };
}

export const G34Schema: Schema = {
  id: 'G34_trivialMarks',
  kind: 'core',
  priority: 0,
  tier: 1,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { puzzleState: state } = ctx;
    // The rule reads the solver's own board (`rowCells`, `countStars`), so it
    // needs the PuzzleState. Callers that only build a BoardState (the
    // integration smoke test) get no applications rather than a crash.
    if (!state) return [];

    const { size, starsPerUnit } = state.def;
    const applications: SchemaApplication[] = [];

    // 1-3) Quota saturation, rows then columns then regions: the deleted hint's
    // scan order, which is also which case a user reads first.
    for (const kind of UNIT_KINDS) {
      const indices = kind === 'region' ? regionIds(state) : Array.from({ length: size }, (_, i) => i);
      for (const index of indices) {
        const cells = unitCells(state, kind, index);
        if (cells.length === 0) continue;
        if (countStars(state, cells) !== starsPerUnit) continue;
        const empties = emptyCells(state, cells);
        if (empties.length === 0) continue;
        applications.push(saturatedApplication(state, kind, index, empties));
      }
    }

    // 4) Star adjacency, row-major over the stars. One application per star so
    // the sentence can name it; the deleted hint named all of them at once.
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) {
        if (state.cells[row][col] !== 'star') continue;
        const star: Coords = { row, col };
        const blocked = neighbors8(star, size).filter(
          (cell) => state.cells[cell.row][cell.col] === 'empty',
        );
        if (blocked.length === 0) continue;
        applications.push(adjacencyApplication(state, star, blocked));
      }
    }

    return applications;
  },
};
