import type { PuzzleState, Coords } from '../../types/puzzle';
import { DEFAULT_PER_CHECK_NODE_BUDGET } from '../schemas/verification/schemaHintVerifier';
import { countSolutions } from '../search';
import { cloneState } from '../helpers';
import { getCached, makeVerificationKey, setCached } from '../schemas/verification/verificationCache';
import type { VerifiedCandidate } from '../schemas/verification/schemaHintVerifier';

export interface VerifyForcedCellsOptions {
  /** Timeout per opposite-assumption search. */
  perCheckTimeoutMs?: number;
  /** Total budget for the whole call; cells past it are dropped, not guessed. */
  totalBudgetMs?: number;
}

/**
 * Keep only the cells that the search actually proves must hold `value`.
 *
 * Pattern-derived hints are the ones most likely to overreach: an entanglement
 * pattern is mined from other boards and then translated onto this one, and a
 * rule that assumed a board edge or a region shape can be wrong here. Cheaper
 * to prove each candidate cell than to trust the geometry.
 *
 * Conservative by construction: a timed-out or capped search counts as "not
 * proved", so a slow board loses cells rather than gaining wrong ones.
 */
export function verifyForcedCells(
  state: PuzzleState,
  cells: Coords[],
  value: 'star' | 'cross',
  options: VerifyForcedCellsOptions = {},
): Coords[] {
  const perCheckTimeoutMs = options.perCheckTimeoutMs ?? 5_000;
  const totalBudgetMs = options.totalBudgetMs ?? 1200;
  const startedAt = Date.now();
  const out: Coords[] = [];
  const seen = new Set<string>();

  for (const cell of cells) {
    const key = `${cell.row},${cell.col}`;
    if (seen.has(key)) continue;
    seen.add(key);

    if (state.cells[cell.row]?.[cell.col] !== 'empty') continue;
    if (Date.now() - startedAt > totalBudgetMs) break;

    const cacheKey = makeVerificationKey(state, { row: cell.row, col: cell.col, value });
    const cached = getCached(cacheKey);
    if (cached) {
      if (cached.status === 'proved') out.push(cell);
      continue;
    }

    const opposite = value === 'star' ? 'cross' : 'star';
    const assumed: PuzzleState = cloneState(state);
    assumed.cells[cell.row][cell.col] = opposite;

    const res = countSolutions(assumed, {
      maxCount: 1,
      timeoutMs: perCheckTimeoutMs,
      maxNodes: DEFAULT_PER_CHECK_NODE_BUDGET,
    });

    const proved = res.count === 0 && !res.timedOut && !res.nodesExhausted && !res.cappedAtMax;
    const candidate: VerifiedCandidate = {
      status: proved ? 'proved' : res.timedOut ? 'inconclusive' : 'disproved',
      assignment: { row: cell.row, col: cell.col, value },
      proof: [
        { kind: 'assumption', cell: { row: cell.row, col: cell.col }, assumed: opposite },
        {
          kind: 'search-result',
          solutionsFound: res.count,
          timedOut: res.timedOut,
          cappedAtMax: res.cappedAtMax,
          timeoutMs: perCheckTimeoutMs,
          maxCount: 1,
        },
      ],
    };
    setCached(cacheKey, candidate);

    if (proved) out.push(cell);
  }

  return out;
}
