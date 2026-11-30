/**
 * The one place a cell, a band or a region group is turned into user text.
 *
 * Every renderer imports from here, so `R#C#`, "rows 3–5" and "regions A, B and
 * C" cannot drift between schemas. The 2026-11 review found four separate
 * spellings of a cell label in hint text, including the schema model's internal
 * "A7" style; this module is the fix that keeps them from coming back.
 */
import type { CellId } from '../model/types';
import { cellIdToCoord } from '../model/types';
import { idToLetter } from '../../helpers';
import { joinWithAnd } from '../explanations/phrasing';

/** `R3C5`, 1-based, exactly as the board and the hint panel print it. */
export function cellLabel(cellId: CellId, size: number): string {
  const coord = cellIdToCoord(cellId, size);
  return `R${coord.row + 1}C${coord.col + 1}`;
}

/** `R1C7`, `R1C7 and R1C9`, `R1C7, R1C8 and R1C9`; long lists are summarised. */
export function cellListLabel(cells: CellId[], size: number, limit = 6): string {
  if (cells.length === 0) return 'no cells';
  const labels = cells.map((cellId) => cellLabel(cellId, size));
  if (labels.length <= limit) return joinWithAnd(labels);
  const shown = labels.slice(0, limit).join(', ');
  return `${shown} and ${labels.length - limit} more`;
}

/** `row 7`, `rows 1–3`, `rows 1, 4 and 9`. */
export function bandLabel(indices: number[], kind: 'row' | 'column'): string {
  const noun = kind === 'row' ? 'row' : 'column';
  if (indices.length === 0) return `this ${noun}`;
  if (indices.length === 1) return `${noun} ${indices[0] + 1}`;
  const contiguous = indices.every((value, i) => i === 0 || value === indices[i - 1] + 1);
  if (contiguous) return `${noun}s ${indices[0] + 1}–${indices[indices.length - 1] + 1}`;
  return `${noun}s ${joinWithAnd(indices.map((index) => String(index + 1)))}`;
}

/** `region A`, `regions A, B and C`. */
export function regionListLabel(regionIds: number[]): string {
  if (regionIds.length === 0) return 'no region';
  if (regionIds.length === 1) return `region ${idToLetter(regionIds[0])}`;
  return `regions ${joinWithAnd(regionIds.map((id) => idToLetter(id)))}`;
}

export function starWord(count: number): string {
  return `star${count === 1 ? '' : 's'}`;
}

export function cellWord(count: number): string {
  return `cell${count === 1 ? '' : 's'}`;
}

export function crossWord(count: number): string {
  return `cross${count === 1 ? 'es' : ''}`;
}
