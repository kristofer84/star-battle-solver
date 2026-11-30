import type { PuzzleState } from '../../../types/puzzle';
import type { VerifiedCellAssignment, VerifiedCandidate } from './schemaHintVerifier';

function stateKey(state: PuzzleState): string {
  // Fast and stable: stringify the cell grid, plus everything else that changes
  // what "proved" means. The region layout has to be in the key: two puzzles can
  // share a cell grid (same marks) and differ in regions, and a key over the grid
  // alone would hand one puzzle's exhaustive-search result to the other.
  // Cell states are the three words 'star'/'cross'/'empty', whose first letters
  // differ, so joining them without a separator is unambiguous; region ids are
  // numbers, so each row is comma-joined and rows are ';'-joined.
  const cells = state.cells.map((row) => row.join('')).join('|');
  const regions = state.def.regions.map((row) => row.join(',')).join(';');
  return `${state.def.size}:${state.def.starsPerUnit}:${regions}:${cells}`;
}

export function makeVerificationKey(state: PuzzleState, a: VerifiedCellAssignment): string {
  return `${stateKey(state)}::${a.row},${a.col}:${a.value}`;
}

const cache = new Map<string, VerifiedCandidate>();

export function getCached(key: string): VerifiedCandidate | undefined {
  return cache.get(key);
}

export function setCached(key: string, value: VerifiedCandidate): void {
  cache.set(key, value);
}

/**
 * Whether a position has any completion at all, per position.
 *
 * `verifyForcedCell` needs this before it may call a mark proved: on a position
 * with no completion, the opposite assumption also has none, so every mark on
 * the board would come back "forced", including marks that contradict each
 * other. That is a vacuous proof, not a deduction, and one count per position is
 * enough to tell (see the guard in `schemaHintVerifier.ts`).
 */
const consistencyCache = new Map<string, boolean>();

export function getCachedConsistency(key: string): boolean | undefined {
  return consistencyCache.get(key);
}

export function setCachedConsistency(key: string, value: boolean): void {
  consistencyCache.set(key, value);
}

/** Key for the whole position (no assignment), for the consistency check. */
export function makePositionKey(state: PuzzleState): string {
  return stateKey(state);
}

export function clearVerificationCache(): void {
  cache.clear();
  consistencyCache.clear();
}
