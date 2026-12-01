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

/**
 * Join items as an English list: "a", "a and b", "a, b and c".
 *
 * Moved here from `explanations/phrasing.ts` when the legacy renderer went: it
 * was the one helper in that module still in use, and every label in hint text
 * is built by the functions around it.
 */
export function joinWithAnd(items: string[], emptyWord = ''): string {
  if (items.length === 0) return emptyWord;
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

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

/** `row 7`, `column 2`, `region D`: one unit named on its own. */
export function unitLabel(unit: { kind: 'row' | 'column' | 'region'; index: number }): string {
  if (unit.kind === 'region') return regionListLabel([unit.index]);
  return `${unit.kind} ${unit.index + 1}`;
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

/** `R1C1 to R2C2`, the four cells of a 2×2 block. */
export function blockLabel(cells: CellId[], size: number): string {
  if (cells.length === 0) return 'this 2×2 block';
  const sorted = [...cells].sort((a, b) => a - b);
  return `${cellLabel(sorted[0], size)} to ${cellLabel(sorted[sorted.length - 1], size)}`;
}

/**
 * The guide's name for a fish of each size: `X-Wing`, `Swordfish`, `4-Fish`.
 *
 * Lives here rather than in G25 because both the schema (which puts it in
 * `params` for the hint panel) and the renderer (which puts it in the sentence)
 * have to spell it the same way.
 */
export function fishName(fishSize: number): string {
  if (fishSize === 2) return 'X-Wing';
  if (fishSize === 3) return 'Swordfish';
  return `${fishSize}-Fish`;
}
