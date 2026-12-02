/**
 * An independent oracle for "this cell must hold this value", used to test the
 * layer *beneath* the hint verifier.
 *
 * Why this exists: every other test in the suite asserts something about a
 * hint, and a hint is a claim the verifier already proved cell by cell
 * (`src/logic/verification/forceVerifier.ts`). That makes the verifier a blind
 * spot: a schema can emit false deductions and the whole suite stays green,
 * because none of them can reach a test. It is not hypothetical. The
 * `cageQuota` rule was unsound in 2026-11 (coverage assumed, a lower bound spent
 * as an exact quota) and produced 654 false cross deductions over hint walks of
 * the bundled boards while every test passed; only the verifier, which searched
 * for a completion without each mark, kept them out of the UI.
 *
 * So this helper answers the same question the verifier answers, without
 * consulting the claims it is checking:
 *
 *   1. reverse unit propagation. Assume the negation and run the four sound
 *      propagation rules to a fixpoint (`src/logic/propagation.ts`). A
 *      contradiction is a proof, and it costs no search.
 *   2. only if that fails, one exact count with the negation placed
 *      (`countSolutions(..., { maxCount: 1 })`). A count of zero is a proof.
 *
 * Tier 1 is cheap enough to run on every claim of every schema application in a
 * corpus; tier 2 is the safety net for arguments stronger than propagation.
 *
 * `rup` is trusted as a proof, which means the propagation rules are trusted as
 * implications. They are documented as such and the soundness test cross-checks
 * a deterministic sample of `rup` verdicts against tier 2, so an unsound rule
 * would surface as disagreement rather than as a silent pass.
 */
import type { PuzzleState } from '../../src/types/puzzle';
import { countSolutions } from '../../src/logic/search';
import { propagateFixedPoint } from '../../src/logic/propagation';

export type EntailmentVerdict =
  /** Proved by propagation alone: the negation contradicts the four rules. */
  | { kind: 'entailed'; how: 'rup' }
  /** Proved by the exact counter: no completion exists with the negation. */
  | { kind: 'entailed'; how: 'exact' }
  /** The cell already holds the value the claim asserts. */
  | { kind: 'entailed'; how: 'already-set' }
  /** A completion exists with the opposite value, so the claim is false here. */
  | { kind: 'refuted'; completions: number }
  /** The count timed out or the board is already inconsistent; no answer. */
  | { kind: 'unknown'; why: 'timeout' | 'already-inconsistent' };

export interface EntailmentOptions {
  /** Skip tier 1, to cross-check a `rup` verdict against the exact counter. */
  forceExact?: boolean;
  /** Timeout for the exact tier, in ms. */
  timeoutMs?: number;
}

/** Whether the board still has at least one completion. */
export function hasCompletion(state: PuzzleState, timeoutMs = 5000): 'yes' | 'no' | 'unknown' {
  const result = countSolutions(state, { maxCount: 1, timeoutMs });
  if (result.timedOut) return 'unknown';
  return result.count > 0 ? 'yes' : 'no';
}

/**
 * Is `value` forced at `cell` by the board alone?
 *
 * `cell` is a row-major cell id, the same addressing schemas use, so callers can
 * pass a claim's cell straight through without converting twice.
 */
export function checkEntailment(
  state: PuzzleState,
  cell: number,
  value: 'star' | 'cross',
  options: EntailmentOptions = {},
): EntailmentVerdict {
  const size = state.def.size;
  const row = Math.floor(cell / size);
  const col = cell % size;
  const current = state.cells[row]?.[col];
  if (current === undefined) {
    throw new Error(`checkEntailment: cell ${cell} is outside a ${size}x${size} board`);
  }
  if (current === value) return { kind: 'entailed', how: 'already-set' };
  if (current !== 'empty') {
    // The board says the opposite. Nothing is left to prove.
    return { kind: 'refuted', completions: 0 };
  }

  const opposite: 'star' | 'cross' = value === 'star' ? 'cross' : 'star';

  if (!options.forceExact) {
    const propagation = propagateFixedPoint(state, {
      cells: [{ row, col }],
      value: opposite,
    });
    if (!propagation.ok && propagation.contradiction?.kind !== 'alreadyFilled') {
      return { kind: 'entailed', how: 'rup' };
    }
  }

  const assumed: PuzzleState = {
    def: state.def,
    cells: state.cells.map((line) => [...line]),
  };
  assumed.cells[row][col] = opposite;

  const counted = countSolutions(assumed, {
    maxCount: 1,
    timeoutMs: options.timeoutMs ?? 5000,
  });
  if (counted.timedOut) return { kind: 'unknown', why: 'timeout' };
  if (counted.count === 0) return { kind: 'entailed', how: 'exact' };
  return { kind: 'refuted', completions: counted.count };
}
