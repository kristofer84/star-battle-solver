import type { PuzzleState } from '../../../types/puzzle';
import type { VerifiedCellAssignment, VerifiedCandidate } from './schemaHintVerifier';

function stateKey(state: PuzzleState): string {
  // Fast and stable: stringify the cell grid only.
  // (If regions/starsPerUnit/size can vary, include def.size + starsPerUnit.)
  return `${state.def.size}:${state.def.starsPerUnit}:` + state.cells.map(r => r.join('')).join('|');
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
