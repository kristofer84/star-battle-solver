import { expect } from 'vitest';
import type { Coords, PuzzleState } from '../../src/types/puzzle';
import type { Hint } from '../../src/types/hints';
import { formatCol, formatRow, idToLetter, neighbors8 } from '../../src/logic/helpers';

/**
 * The part of a `Hint` that decides what applying it does to the board.
 *
 * `schema-based` bundles carry a per-cell type in `schemaCellTypes` and then
 * `kind` describes only the dominant half, so every read of "what does this
 * hint place" must go through `hintValueFor` instead of `hint.kind`.
 */
export type ApplicableHint = Pick<Hint, 'kind' | 'resultCells'> & {
  technique?: string;
  schemaCellTypes?: Map<string, 'star' | 'cross'>;
};

/** Value this hint assigns to one of its own result cells. */
export function hintValueFor(hint: ApplicableHint, cell: Coords): 'star' | 'cross' {
  const explicit = hint.schemaCellTypes?.get(`${cell.row},${cell.col}`);
  if (explicit) return explicit;
  return hint.kind === 'place-star' ? 'star' : 'cross';
}

/** Copy of `state` with the hint applied. Cells already marked are overwritten. */
export function applyHint(state: PuzzleState, hint: ApplicableHint): PuzzleState {
  const cells = state.cells.map((row) => [...row]);
  const { size } = state.def;
  for (const cell of hint.resultCells) {
    if (cell.row < 0 || cell.col < 0 || cell.row >= size || cell.col >= size) continue;
    cells[cell.row][cell.col] = hintValueFor(hint, cell);
  }
  return { def: state.def, cells };
}

function label(hint: ApplicableHint): string {
  return hint.technique ?? 'hint';
}

function inBounds(state: PuzzleState, cell: Coords): boolean {
  const { size } = state.def;
  return cell.row >= 0 && cell.col >= 0 && cell.row < size && cell.col < size;
}

/**
 * Everything wrong with applying `hint` to `state`, as readable messages.
 *
 * Three rules, all of them things a technique must never do:
 *
 *  1. Mark a cell that is already filled (star or cross).
 *  2. Put more than `starsPerUnit` stars in a row, column or region. Only units
 *     the hint adds a star to are reported: a unit that is already over quota
 *     belongs to the board under test, not to the hint.
 *  3. Place a star next to another star (8-neighbourhood).
 *
 * Listing one cell twice is reported too, because a duplicated result cell
 * inflates the cell count the panel shows and used to hide a real defect
 * (`tests/regressions/README-entanglement.md`).
 */
export function quotaViolations(state: PuzzleState, hint: ApplicableHint): string[] {
  const { size, starsPerUnit } = state.def;
  const messages: string[] = [];
  const seenResultCells = new Set<string>();

  for (const cell of hint.resultCells) {
    if (!inBounds(state, cell)) {
      messages.push(`${label(hint)} lists (${cell.row},${cell.col}), which is off the board.`);
      continue;
    }
    const key = `${cell.row},${cell.col}`;
    const value = hintValueFor(hint, cell);
    if (seenResultCells.has(key)) {
      messages.push(`${label(hint)} lists (${cell.row},${cell.col}) more than once.`);
    }
    seenResultCells.add(key);
    const current = state.cells[cell.row][cell.col];
    if (current !== 'empty') {
      messages.push(
        `${label(hint)} would mark (${cell.row},${cell.col}) as ${value}, but that cell already holds ${current === 'star' ? 'a star' : 'a cross'}.`,
      );
    }
  }

  const starCells = hint.resultCells.filter(
    (cell) => inBounds(state, cell) && hintValueFor(hint, cell) === 'star',
  );
  if (starCells.length === 0) return messages;

  const applied = applyHint(state, hint);

  const overQuota = (
    unit: string,
    before: number,
    after: number,
    cells: Coords[],
  ): void => {
    if (after > starsPerUnit && after > before) {
      messages.push(
        `${label(hint)} would put ${after} stars in ${unit} (maximum ${starsPerUnit}); look at ${cells
          .map((cell) => `(${cell.row},${cell.col})`)
          .join(', ')}.`,
      );
    }
  };

  for (let r = 0; r < size; r += 1) {
    let before = 0;
    let after = 0;
    const newStars: Coords[] = [];
    for (let c = 0; c < size; c += 1) {
      if (state.cells[r][c] === 'star') before += 1;
      if (applied.cells[r][c] === 'star') after += 1;
    }
    for (const cell of starCells) if (cell.row === r) newStars.push(cell);
    if (newStars.length > 0) overQuota(`${formatRow(r)} (index ${r})`, before, after, newStars);
  }

  for (let c = 0; c < size; c += 1) {
    let before = 0;
    let after = 0;
    const newStars: Coords[] = [];
    for (let r = 0; r < size; r += 1) {
      if (state.cells[r][c] === 'star') before += 1;
      if (applied.cells[r][c] === 'star') after += 1;
    }
    for (const cell of starCells) if (cell.col === c) newStars.push(cell);
    if (newStars.length > 0) overQuota(`${formatCol(c)} (index ${c})`, before, after, newStars);
  }

  const regionIds = new Set(state.def.regions.flat());
  for (const regionId of regionIds) {
    let before = 0;
    let after = 0;
    const newStars: Coords[] = [];
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (state.def.regions[r][c] !== regionId) continue;
        if (state.cells[r][c] === 'star') before += 1;
        if (applied.cells[r][c] === 'star') after += 1;
      }
    }
    for (const cell of starCells) {
      if (state.def.regions[cell.row][cell.col] === regionId) newStars.push(cell);
    }
    if (newStars.length > 0) {
      overQuota(`region ${idToLetter(regionId)} (id ${regionId})`, before, after, newStars);
    }
  }

  for (const cell of starCells) {
    for (const neighbour of neighbors8(cell, size)) {
      if (applied.cells[neighbour.row][neighbour.col] !== 'star') continue;
      const wasAlreadyStar =
        state.cells[neighbour.row][neighbour.col] === 'star' &&
        state.cells[cell.row][cell.col] === 'star';
      messages.push(
        `${label(hint)} would place a star at (${cell.row},${cell.col}) touching the star at (${neighbour.row},${neighbour.col})${
          wasAlreadyStar ? ' (both were stars already)' : ''
        }.`,
      );
    }
  }

  return messages;
}

/**
 * The shared safety net: fails when applying `hint` would overfill a row,
 * column or region, put a star next to another star, or write over a cell that
 * is already marked. Call it wherever a technique returns a hint.
 */
export function expectQuotaRespected(state: PuzzleState, hint: ApplicableHint): void {
  const cells = hint.resultCells.length;
  expect(
    quotaViolations(state, hint),
    `${label(hint)} (${hint.kind}, ${cells} cell${cells === 1 ? '' : 's'}) breaks a Star Battle rule`,
  ).toEqual([]);
}
