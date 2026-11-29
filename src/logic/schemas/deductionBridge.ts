import type { PuzzleState } from '../../types/puzzle';
import type {
  Deduction as CanonicalDeduction,
  CellDeduction as CanonicalCellDeduction,
  BlockDeduction as CanonicalBlockDeduction,
  AreaDeduction as CanonicalAreaDeduction,
  ExclusiveSetDeduction as CanonicalExclusiveSetDeduction,
  AreaRelationDeduction as CanonicalAreaRelationDeduction,
} from '../../types/deductions';
import type { SchemaDeduction } from './types';
import type { CellId } from './model/types';

/**
 * Bridge from the schema deduction vocabulary (integer `CellId`) to the solver's
 * canonical one (`{row, col}`).
 *
 * One direction, one place. Schemas keep their own compact model; mainSolver
 * still resolves the canonical union; this module is where the boundary lives.
 * Widening this mapping is what lets a schema emit an area or block fact instead
 * of only a single forced cell (specs/schema-engine.md §2.1).
 */

export function cellIdToCoords(cell: CellId, size: number): { row: number; col: number } {
  return { row: Math.floor(cell / size), col: cell % size };
}

export function coordsToCellId(row: number, col: number, size: number): CellId {
  return row * size + col;
}

function blockTopLeftToCoords(cell: CellId, size: number): { row: number; col: number } {
  // A block is addressed by its top-left cell id, but the canonical block
  // deduction addresses aligned windows by index (0..size/2-1). Every schema
  // that states a block fact (G1) means an aligned window, so the halving is
  // exact. A rule whose window can start at any position states an
  // `exclusive-set` over the four cells instead of a block: G12_squareCounting
  // does exactly that, because flooring an odd top-left would move the window
  // by a row or a column.
  const { row, col } = cellIdToCoords(cell, size);
  return { row: Math.floor(row / 2), col: Math.floor(col / 2) };
}

/**
 * Convert one schema deduction, or null when it does not apply to this board
 * (out-of-range cells, unknown area ids).
 */
export function toCanonicalDeduction(
  deduction: SchemaDeduction,
  state: PuzzleState,
  technique: CanonicalDeduction['technique'],
): CanonicalDeduction | null {
  const { size } = state.def;
  const inBounds = (row: number, col: number) => row >= 0 && row < size && col >= 0 && col < size;

  if (!('kind' in deduction)) {
    const cell = cellIdToCoords(deduction.cell, size);
    if (!inBounds(cell.row, cell.col)) return null;
    const out: CanonicalCellDeduction = {
      kind: 'cell',
      cell,
      type: deduction.type,
      technique,
    };
    return out;
  }

  switch (deduction.kind) {
    case 'block': {
      const block = blockTopLeftToCoords(deduction.topLeft, size);
      if (block.row < 0 || block.col < 0 || block.row >= size / 2 || block.col >= size / 2) return null;
      const out: CanonicalBlockDeduction = {
        kind: 'block',
        block: { bRow: block.row, bCol: block.col },
        starsRequired: deduction.starsRequired,
        minStars: deduction.minStars,
        maxStars: deduction.maxStars,
        technique,
      };
      return out;
    }
    case 'area': {
      const candidates = deduction.candidates
        .map((cell) => cellIdToCoords(cell, size))
        .filter((cell) => inBounds(cell.row, cell.col));
      if (candidates.length === 0) return null;
      const out: CanonicalAreaDeduction = {
        kind: 'area',
        areaType: deduction.areaType,
        areaId: deduction.areaId,
        candidateCells: candidates,
        starsRequired: deduction.starsRequired,
        minStars: deduction.minStars,
        maxStars: deduction.maxStars,
        technique,
      };
      return out;
    }
    case 'exclusive-set': {
      const cells = deduction.cells
        .map((cell) => cellIdToCoords(cell, size))
        .filter((cell) => inBounds(cell.row, cell.col));
      if (cells.length === 0) return null;
      const out: CanonicalExclusiveSetDeduction = {
        kind: 'exclusive-set',
        cells,
        starsRequired: deduction.starsRequired,
        technique,
      };
      return out;
    }
    case 'area-relation': {
      const areas = deduction.areas.map((area) => ({
        areaType: area.areaType,
        areaId: area.areaId,
        candidateCells: area.candidates
          .map((cell) => cellIdToCoords(cell, size))
          .filter((cell) => inBounds(cell.row, cell.col)),
      }));
      if (areas.every((area) => area.candidateCells.length === 0)) return null;
      const out: CanonicalAreaRelationDeduction = {
        kind: 'area-relation',
        areas,
        totalStars: deduction.totalStars,
        technique,
      };
      return out;
    }
  }
}

/** Convert a batch, dropping the ones that do not apply. */
export function toCanonicalDeductions(
  deductions: SchemaDeduction[],
  state: PuzzleState,
  technique: CanonicalDeduction['technique'],
): CanonicalDeduction[] {
  const out: CanonicalDeduction[] = [];
  for (const deduction of deductions) {
    const converted = toCanonicalDeduction(deduction, state, technique);
    if (converted) out.push(converted);
  }
  return out;
}
