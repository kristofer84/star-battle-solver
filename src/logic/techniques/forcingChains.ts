import type { PuzzleState, Coords, CellState } from '../../types/puzzle';
import type { Hint } from '../../types/hints';
import type { TechniqueResult, CellDeduction } from '../../types/deductions';
import { neighbors8, idToLetter } from '../helpers';

/**
 * Depth-1 Forcing Chains:
 *
 * For each candidate empty cell c:
 *   - Star hypothesis: place star at c, propagate constraints. Contradiction → c must be cross.
 *   - Cross hypothesis: place cross at c, propagate constraints. Contradiction → c must be star.
 *
 * "Propagate" means applying to fixed point:
 *   1. Star adjacency → crosses
 *   2. 2×2 single-star → crosses for rest of block
 *   3. Row/col/region quota met → remaining empties become crosses
 *   4. Row/col/region tightness (empty == remaining) → remaining empties become stars
 *
 * Only tests cells in constrained units (few empty cells remain) to
 * keep runtime manageable.
 *
 * Propagation records every forced mark together with the rule that caused
 * it, plus the rule that fired the contradiction, so the hint can spell out
 * the actual chain instead of only announcing that one exists.
 */
export function findForcingChainsHint(_state: PuzzleState): Hint | null {
  return null;
}

/** One forced batch of marks: cells, value, and the rule that forced them. */
interface ChainStep {
  cells: Coords[];
  value: 'star' | 'cross';
  reason: string;
}

type Propagation =
  | { ok: true; steps: ChainStep[] }
  | { ok: false; steps: ChainStep[]; contradiction: string };

const MAX_STEPS_IN_TEXT = 3;

function cellLabel(cell: Coords): string {
  return `R${cell.row + 1}C${cell.col + 1}`;
}

function listLabels(cells: Coords[]): string {
  const labels = cells.map(cellLabel);
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

function valueWord(value: 'star' | 'cross', plural: boolean): string {
  if (value === 'star') return plural ? 'stars' : 'a star';
  return plural ? 'crosses' : 'a cross';
}

/**
 * Render the chain: hypothesis, the forced marks it triggers, and the rule
 * that breaks under the hypothesis.
 */
function describeChain(
  row: number,
  col: number,
  hypothesis: 'star' | 'cross',
  result: Propagation,
): string {
  const label = cellLabel({ row, col });
  const hypothesisWord = valueWord(hypothesis, false);
  if (result.ok) return '';

  if (result.steps.length === 0) {
    return `Placing ${hypothesisWord} at ${label} is impossible: ${result.contradiction}.`;
  }

  const shown = result.steps.slice(0, MAX_STEPS_IN_TEXT);
  const clauses = shown.map(
    (step) =>
      `${listLabels(step.cells)} to be ${valueWord(step.value, step.cells.length > 1)} (${step.reason})`,
  );
  const dropped = result.steps.length - shown.length;
  const tail =
    dropped > 0
      ? `, then ${dropped} more forced mark${dropped === 1 ? '' : 's'}`
      : '';

  return `Placing ${hypothesisWord} at ${label} forces ${clauses.join(', then ')}${tail}, but ${result.contradiction}, so ${label} cannot be ${hypothesisWord}.`;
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
            explanation: describeChain(r, c, 'star', starResult),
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
            explanation: describeChain(r, c, 'cross', crossResult),
          });
        }
      }
    }
  }

  if (deductions.length > 0) return { type: 'deductions', deductions };
  return { type: 'none' };
}

/**
 * Clone the board, apply the hypothesis at (row,col), propagate to fixed point.
 * Returns the forced steps on success, or the steps plus the rule that broke.
 */
function propagate(
  state: PuzzleState,
  row: number,
  col: number,
  value: 'star' | 'cross',
): Propagation {
  const { size, starsPerUnit, regions } = state.def;
  const cells: CellState[][] = state.cells.map((r) => [...r]);
  const steps: ChainStep[] = [];

  if (cells[row][col] !== 'empty') return { ok: true, steps };
  cells[row][col] = value;

  const fail = (contradiction: string): Propagation => ({
    ok: false,
    steps,
    contradiction,
  });

  const MAX_ITER = 10;

  for (let iter = 0; iter < MAX_ITER; iter++) {
    let changed = false;

    // 1. Star adjacency → crosses; adjacent stars → contradiction
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (cells[r][c] !== 'star') continue;
        const forced: Coords[] = [];
        for (const nb of neighbors8({ row: r, col: c }, size)) {
          if (cells[nb.row][nb.col] === 'star' && (nb.row !== r || nb.col !== c)) {
            return fail(
              `the stars at ${cellLabel({ row: r, col: c })} and ${cellLabel(nb)} are adjacent`,
            );
          }
          if (cells[nb.row][nb.col] === 'empty') {
            cells[nb.row][nb.col] = 'cross';
            forced.push(nb);
            changed = true;
          }
        }
        if (forced.length > 0) {
          steps.push({
            cells: forced,
            value: 'cross',
            reason: `adjacent to the star at ${cellLabel({ row: r, col: c })}`,
          });
        }
      }
    }

    // 2. 2×2: at most one star per 2×2 window
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        let stars = 0;
        const empties: Coords[] = [];
        for (const b of [
          { row: r, col: c }, { row: r, col: c + 1 },
          { row: r + 1, col: c }, { row: r + 1, col: c + 1 },
        ]) {
          if (cells[b.row][b.col] === 'star') stars++;
          else if (cells[b.row][b.col] === 'empty') empties.push(b);
        }
        if (stars > 1) {
          return fail(
            `the 2×2 block at ${cellLabel({ row: r, col: c })} would hold more than one star`,
          );
        }
        if (stars === 1) {
          for (const e of empties) { cells[e.row][e.col] = 'cross'; changed = true; }
          if (empties.length > 0) {
            steps.push({
              cells: empties,
              value: 'cross',
              reason: `the 2×2 block at ${cellLabel({ row: r, col: c })} already holds a star`,
            });
          }
        }
      }
    }

    // 3. Row quota & tightness
    for (let r = 0; r < size; r++) {
      let stars = 0;
      const emptyList: Coords[] = [];
      for (let c = 0; c < size; c++) {
        if (cells[r][c] === 'star') stars++;
        else if (cells[r][c] === 'empty') emptyList.push({ row: r, col: c });
      }
      if (stars > starsPerUnit) {
        return fail(`row ${r + 1} would hold ${stars} stars instead of ${starsPerUnit}`);
      }
      if (stars + emptyList.length < starsPerUnit) {
        return fail(`row ${r + 1} could no longer reach ${starsPerUnit} stars`);
      }
      if (stars === starsPerUnit && emptyList.length > 0) {
        for (const e of emptyList) { cells[e.row][e.col] = 'cross'; changed = true; }
        steps.push({
          cells: emptyList,
          value: 'cross',
          reason: `row ${r + 1} already has ${starsPerUnit} stars`,
        });
      } else if (starsPerUnit - stars === emptyList.length && emptyList.length > 0) {
        for (const e of emptyList) { cells[e.row][e.col] = 'star'; changed = true; }
        steps.push({
          cells: emptyList,
          value: 'star',
          reason: `row ${r + 1} has only ${emptyList.length} empty cells for ${starsPerUnit} stars`,
        });
      }
    }

    // 4. Column quota & tightness
    for (let c = 0; c < size; c++) {
      let stars = 0;
      const emptyList: Coords[] = [];
      for (let r = 0; r < size; r++) {
        if (cells[r][c] === 'star') stars++;
        else if (cells[r][c] === 'empty') emptyList.push({ row: r, col: c });
      }
      if (stars > starsPerUnit) {
        return fail(`column ${c + 1} would hold ${stars} stars instead of ${starsPerUnit}`);
      }
      if (stars + emptyList.length < starsPerUnit) {
        return fail(`column ${c + 1} could no longer reach ${starsPerUnit} stars`);
      }
      if (stars === starsPerUnit && emptyList.length > 0) {
        for (const e of emptyList) { cells[e.row][e.col] = 'cross'; changed = true; }
        steps.push({
          cells: emptyList,
          value: 'cross',
          reason: `column ${c + 1} already has ${starsPerUnit} stars`,
        });
      } else if (starsPerUnit - stars === emptyList.length && emptyList.length > 0) {
        for (const e of emptyList) { cells[e.row][e.col] = 'star'; changed = true; }
        steps.push({
          cells: emptyList,
          value: 'star',
          reason: `column ${c + 1} has only ${emptyList.length} empty cells for ${starsPerUnit} stars`,
        });
      }
    }

    // 5. Region quota & tightness
    const regionStars = new Map<number, number>();
    const regionEmpties = new Map<number, Coords[]>();
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const id = regions[r][c];
        if (cells[r][c] === 'star') {
          regionStars.set(id, (regionStars.get(id) ?? 0) + 1);
        } else if (cells[r][c] === 'empty') {
          if (!regionEmpties.has(id)) regionEmpties.set(id, []);
          regionEmpties.get(id)!.push({ row: r, col: c });
        }
      }
    }
    for (const [id, stars] of regionStars) {
      const empties = regionEmpties.get(id) ?? [];
      if (stars > starsPerUnit) {
        return fail(
          `region ${idToLetter(id)} would hold ${stars} stars instead of ${starsPerUnit}`,
        );
      }
      if (stars + empties.length < starsPerUnit) {
        return fail(`region ${idToLetter(id)} could no longer reach ${starsPerUnit} stars`);
      }
      if (stars === starsPerUnit && empties.length > 0) {
        for (const e of empties) { cells[e.row][e.col] = 'cross'; changed = true; }
        steps.push({
          cells: empties,
          value: 'cross',
          reason: `region ${idToLetter(id)} already has ${starsPerUnit} stars`,
        });
      } else if (starsPerUnit - stars === empties.length && empties.length > 0) {
        for (const e of empties) { cells[e.row][e.col] = 'star'; changed = true; }
        steps.push({
          cells: empties,
          value: 'star',
          reason: `region ${idToLetter(id)} has only ${empties.length} empty cells for ${starsPerUnit} stars`,
        });
      }
    }
    for (const [id, empties] of regionEmpties) {
      if (regionStars.has(id)) continue;
      if (empties.length < starsPerUnit) {
        return fail(`region ${idToLetter(id)} could no longer reach ${starsPerUnit} stars`);
      }
      if (starsPerUnit === empties.length) {
        for (const e of empties) { cells[e.row][e.col] = 'star'; changed = true; }
        steps.push({
          cells: empties,
          value: 'star',
          reason: `region ${idToLetter(id)} has only ${empties.length} empty cells for ${starsPerUnit} stars`,
        });
      }
    }

    if (!changed) break;
  }

  return { ok: true, steps };
}
