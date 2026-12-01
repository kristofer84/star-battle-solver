/**
 * One sentence shape for hint explanations, modelled on `describeChain` in
 * ../schemas/explanation/chain.ts: name the cells the hint is about, then the
 * count or quota that forces them.
 *
 *   "<unit> needs N stars in M cells, so R3C4 must be a star."
 *
 * The rules these helpers exist to enforce:
 *   - a reader must be able to point at the cells, not just at a highlighted
 *     area (specs/product-review-2026-11.md, P1-2);
 *   - long cell lists are summarised instead of dumped, so the sentence stays
 *     readable when a technique marks half a line.
 */
import type { Coords } from '../../types/puzzle';
import { cellLabel, cellLabelList } from '../helpers';

/**
 * Join cell labels, summarising the tail when the list is long.
 * "R1C2", "R1C2 and R1C7", "R1C2, R1C3, R1C4, R1C5 and 3 more".
 */
export function labelList(cells: Coords[], max = 4): string {
  if (cells.length <= max) return cellLabelList(cells);
  const head = cells.slice(0, max).map(cellLabel).join(', ');
  return `${head} and ${cells.length - max} more`;
}

/** "R3C4 must be a cross" / "R3C4 and R4C5 must be crosses". */
export function mustBe(cells: Coords[], value: 'star' | 'cross'): string {
  const word = value === 'star' ? 'stars' : 'crosses';
  const single = value === 'star' ? 'a star' : 'a cross';
  return `${labelList(cells)} must be ${cells.length === 1 ? single : word}`;
}

/** "the star at R3C4", "the stars at R1C2, R1C3 and 3 more". */
export function starsAt(cells: Coords[]): string {
  const noun = cells.length === 1 ? 'star' : 'stars';
  return `the ${noun} at ${labelList(cells)}`;
}

/** "its 2 stars" / "1 more star" — the count clause explanations need. */
export function starCount(count: number): string {
  return `${count} star${count === 1 ? '' : 's'}`;
}
