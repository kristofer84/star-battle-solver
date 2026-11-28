import type { PuzzleState, Coords, CellState } from '../types/puzzle';
import { neighbors8, idToLetter } from './helpers';

/**
 * Shared fixed-point propagation used by the case-split techniques
 * (forcing chains, line case-split).
 *
 * Rules, applied until nothing changes:
 *   1. Star adjacency → crosses
 *   2. 2×2 single-star → crosses for the rest of the block
 *   3. Row/col/region quota met → remaining empties become crosses
 *   4. Row/col/region tightness (empty == remaining) → remaining empties become stars
 *
 * Every forced batch is recorded with the rule that forced it, and a
 * contradiction is reported together with the rule that broke, so callers can
 * explain *why* a hypothesis died instead of only that it did.
 */

/** One forced batch of marks: cells, value, and the rule that forced them. */
export interface ChainStep {
  cells: Coords[];
  value: 'star' | 'cross';
  reason: string;
}

export type Propagation =
  | { ok: true; steps: ChainStep[]; stars: Coords[] }
  | { ok: false; steps: ChainStep[]; contradiction: string };

export function cellLabel(cell: Coords): string {
  return `R${cell.row + 1}C${cell.col + 1}`;
}

export function listLabels(cells: Coords[]): string {
  const labels = cells.map(cellLabel);
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

function valueWord(value: 'star' | 'cross', plural: boolean): string {
  if (value === 'star') return plural ? 'stars' : 'a star';
  return plural ? 'crosses' : 'a cross';
}

export interface DescribeChainOptions {
  /** Verb phrase naming the hypothesis, e.g. "Placing a cross at R3C4". */
  hypothesis: string;
  /** Verb phrase naming what the contradiction kills, e.g. "R3C4 cannot be a cross". */
  conclusion: string;
  result: Propagation;
  /** How many forced steps to spell out before summarising the rest. */
  maxSteps?: number;
}

/**
 * Render hypothesis → forced marks → contradiction in one sentence.
 */
export function describeChain({
  hypothesis,
  conclusion,
  result,
  maxSteps = 3,
}: DescribeChainOptions): string {
  if (result.ok) return '';

  if (result.steps.length === 0) {
    return `${hypothesis} is impossible: ${result.contradiction}.`;
  }

  const clause = (step: ChainStep) =>
    `${listLabels(step.cells)} to be ${valueWord(step.value, step.cells.length > 1)} (${step.reason})`;

  // Short chains read as one sequence. Long ones show the first forced batch
  // and the last few (the ones next to the contradiction), so the reader sees
  // both how it starts and what breaks, without a wall of intermediate marks.
  let parts: string[];
  if (result.steps.length <= maxSteps) {
    parts = result.steps.map(clause);
  } else {
    const head = result.steps[0];
    const tail = result.steps.slice(-(maxSteps - 1));
    const omitted = result.steps.slice(1, result.steps.length - (maxSteps - 1));
    const omittedCells = omitted.reduce((sum, step) => sum + step.cells.length, 0);
    parts = [
      clause(head),
      `… ${omittedCells} further forced mark${omittedCells === 1 ? '' : 's'} …`,
      ...tail.map(clause),
    ];
  }

  return `${hypothesis} forces ${parts.join(', then ')}, but ${result.contradiction}, so ${conclusion}.`;
}

/**
 * Apply a seed hypothesis (one or more cells set to `value`) and propagate the
 * standard rules to a fixed point.
 */
export function propagateFixedPoint(
  state: PuzzleState,
  seed: { cells: Coords[]; value: 'star' | 'cross' },
  maxIter = 8,
): Propagation {
  const { size, starsPerUnit, regions } = state.def;
  const cells: CellState[][] = state.cells.map((r) => [...r]);
  const steps: ChainStep[] = [];

  for (const cell of seed.cells) {
    if (cells[cell.row][cell.col] !== 'empty') {
      return { ok: false, steps, contradiction: `${cellLabel(cell)} is already filled` };
    }
    cells[cell.row][cell.col] = seed.value;
  }

  const fail = (contradiction: string): Propagation => ({
    ok: false,
    steps,
    contradiction,
  });

  for (let iter = 0; iter < maxIter; iter++) {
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
          reason: `row ${r + 1} has only ${emptyList.length} empty cell${emptyList.length === 1 ? '' : 's'} for ${starsPerUnit} stars`,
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
          reason: `column ${c + 1} has only ${emptyList.length} empty cell${emptyList.length === 1 ? '' : 's'} for ${starsPerUnit} stars`,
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
          reason: `region ${idToLetter(id)} has only ${empties.length} empty cell${empties.length === 1 ? '' : 's'} for ${starsPerUnit} stars`,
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
          reason: `region ${idToLetter(id)} has only ${empties.length} empty cell${empties.length === 1 ? '' : 's'} for ${starsPerUnit} stars`,
        });
      }
    }

    if (!changed) break;
  }

  const stars: Coords[] = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (cells[r][c] === 'star') stars.push({ row: r, col: c });
    }
  }

  return { ok: true, steps, stars };
}
