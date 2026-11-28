import type { PuzzleState } from '../../types/puzzle';
import type { Hint } from '../../types/hints';
import type { TechniqueResult, CellDeduction } from '../../types/deductions';
import { describeChain, propagateFixedPoint, type Propagation } from '../propagation';

/**
 * Depth-1 Forcing Chains:
 *
 * For each candidate empty cell c:
 *   - Star hypothesis: place star at c, propagate constraints. Contradiction → c must be cross.
 *   - Cross hypothesis: place cross at c, propagate constraints. Contradiction → c must be star.
 *
 * Propagation (adjacency, 2×2, quota and tightness) lives in ../propagation.ts,
 * which records every forced mark and the rule that broke, so the hint can
 * spell out the actual chain instead of only announcing that one exists.
 *
 * Only tests cells in constrained units (few empty cells remain) to
 * keep runtime manageable.
 */
export function findForcingChainsHint(_state: PuzzleState): Hint | null {
  return null;
}

const MAX_ITER = 10;

function propagate(
  state: PuzzleState,
  row: number,
  col: number,
  value: 'star' | 'cross',
): Propagation {
  if (state.cells[row][col] !== 'empty') return { ok: true, steps: [], stars: [] };
  return propagateFixedPoint(state, { cells: [{ row, col }], value }, MAX_ITER);
}

function explain(
  row: number,
  col: number,
  hypothesis: 'star' | 'cross',
  result: Propagation,
): string {
  const label = `R${row + 1}C${col + 1}`;
  const hypothesisWord = hypothesis === 'star' ? 'a star' : 'a cross';
  return describeChain({
    hypothesis: `Placing ${hypothesisWord} at ${label}`,
    conclusion: `${label} cannot be ${hypothesisWord}`,
    result,
  });
}

export function findForcingChainsResult(state: PuzzleState): TechniqueResult {
  const { size, starsPerUnit, regions } = state.def;
  const deductions: CellDeduction[] = [];
  const seen = new Set<string>();

  // Precompute unit sizes for candidate selection
  const rowEmpty = new Array(size).fill(0);
  const colEmpty = new Array(size).fill(0);
  const regionEmpty = new Map<number, number>();
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (state.cells[r][c] === 'empty') {
        rowEmpty[r]++;
        colEmpty[c]++;
        const rid = regions[r][c];
        regionEmpty.set(rid, (regionEmpty.get(rid) ?? 0) + 1);
      }
    }
  }

  // Only test cells in constrained units (≤ 4 empty) to limit cost
  const CONSTRAINT_THRESHOLD = 4;

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (state.cells[r][c] !== 'empty') continue;
      const rid = regions[r][c];
      const isConstrained =
        rowEmpty[r] <= CONSTRAINT_THRESHOLD ||
        colEmpty[c] <= CONSTRAINT_THRESHOLD ||
        (regionEmpty.get(rid) ?? 0) <= CONSTRAINT_THRESHOLD;
      if (!isConstrained) continue;

      const key = `${r},${c}`;

      // Star hypothesis
      const starResult = propagate(state, r, c, 'star');
      if (!starResult.ok) {
        if (!seen.has(`E:${key}`)) {
          seen.add(`E:${key}`);
          deductions.push({
            kind: 'cell',
            type: 'forceEmpty',
            cell: { row: r, col: c },
            technique: 'forcing-chains',
            explanation: explain(r, c, 'star', starResult),
          });
        }
        continue; // Cross hypothesis moot if star already ruled out
      }

      // Cross hypothesis
      const crossResult = propagate(state, r, c, 'cross');
      if (!crossResult.ok) {
        if (!seen.has(`S:${key}`)) {
          seen.add(`S:${key}`);
          deductions.push({
            kind: 'cell',
            type: 'forceStar',
            cell: { row: r, col: c },
            technique: 'forcing-chains',
            explanation: explain(r, c, 'cross', crossResult),
          });
        }
      }
    }
  }

  if (deductions.length > 0) return { type: 'deductions', deductions };
  return { type: 'none' };
}
