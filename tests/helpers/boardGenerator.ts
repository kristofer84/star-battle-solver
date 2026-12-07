/**
 * Board generator with an established uniqueness proof.
 *
 * `scripts/benchmark.mts` has carried a generator since the beginning, and it
 * accepts a board whenever `countSolutions` did *not* time out — which means a
 * board whose uniqueness was never established still gets benchmarked. That is
 * exactly the assumption this module refuses to make: a generated board is only
 * returned when the exact counter finished and found **one** completion, and the
 * completion is then verified against the rules on its own terms (two stars per
 * row, column and region, no two touching) rather than trusted from the counter.
 *
 * Determinism is part of the contract: a seed produces one board, always. The
 * corpus and the tests lean on that, so the PRNG is seeded per attempt and the
 * region labels are canonicalised (row-major order of first appearance) so two
 * seeds that describe the same board are recognised as one.
 *
 * Generation is region-first: grow `starsPerUnit * 2` connected regions by
 * balanced multi-source BFS (always growing the smallest region's frontier), then
 * ask whether the resulting board has exactly one completion. Nothing is planted;
 * a board that survives the count is a puzzle, and its completion is whatever the
 * solver found.
 *
 * Measured acceptance on 10×10/2-star (see `scripts/generateBoards.mts --report`):
 * region growth produces a candidate in microseconds, the uniqueness count costs
 * single-digit milliseconds on a symmetric board, and roughly one candidate in a
 * few hundred is unique — so a batch of twenty boards takes a few seconds.
 */

import type { PuzzleDef, PuzzleState } from '../../src/types/puzzle';
import { createEmptyPuzzleState } from '../../src/types/puzzle';
import { countSolutions, solvePuzzle } from '../../src/logic/search';

/** mulberry32: the same PRNG `scripts/benchmark.mts` uses, for the same reason. */
export function makePrng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface GenerateOptions {
  size?: number;
  starsPerUnit?: number;
  /**
   * Region sizes are kept inside this band. A region of `k` cells needs `k >= 2 *
   * starsPerUnit - 2` to be able to hold its stars at all (two non-touching cells
   * need three in a line, four in a block), and a region that is much larger than
   * the average makes the board lopsided and its arguments trivial.
   */
  minRegionSize?: number;
  maxRegionSize?: number;
  /**
   * Deterministic work budget for one uniqueness count, in search nodes.
   *
   * This is the budget that decides a candidate. A count that hits it is a
   * *rejection*, never an acceptance: an unfinished count says nothing about the
   * number of completions. Nodes rather than milliseconds because the seed's board
   * has to be the same on a busy box and an idle one, and a clock budget is not:
   * measured, the same pinned seed produced a board alone and none at all while a
   * hundred other test files were running.
   */
  countNodeBudget?: number;
  /**
   * Wall-clock safety valve for one uniqueness count, far above what a bounded
   * search costs. It exists so a pathological board cannot hang a run; it does not
   * decide anything, because `countNodeBudget` always binds first in practice.
   */
  countTimeoutMs?: number;
  /** Reject a candidate whose regions are not 4-connected. */
  requireConnectedRegions?: boolean;
  /**
   * How a candidate layout is built. `path-cut` (the default) places the stars,
   * lays a random Hamiltonian path over the board, and cuts it into regions that
   * each hold two stars; `sequential` is the flood-fill attempt (measured: its last
   * region is scattered pockets, so almost every layout is disconnected);
   * `stars-first` grows all regions at once around nearest-paired stars (solvable
   * but almost never unique); `regions-first` is the older layout-first generator.
   */
  strategy?: 'refine' | 'path-cut' | 'sequential' | 'stars-first' | 'regions-first';
  /**
   * Boundary moves the refinement search may make on one candidate (`refine`).
   * Deterministic on purpose: a *time* budget would make a seed's board depend on
   * machine load, and the corpus and the tests pin seeds. A board is returned only
   * when the completion count reaches one inside the budget.
   */
  refineMoves?: number;
  /**
   * How stars are paired into regions under `stars-first`. Measured on 3000 seeds:
   * `nearest` (compact blobs) accepts 1 board, `nearest` is the most ambiguous
   * family there is — a 10-cell blob around two stars admits many rearrangements.
   * `farthest` spreads each region across the board, which constrains more.
   */
  pairing?: 'nearest' | 'farthest' | 'random';
  /**
   * `require` (the default) keeps only boards with exactly one completion.
   * `allow` keeps any board whose count finished with at least one — which is what
   * a *deliberately ambiguous* board is: `H1_allCompletions` has to stay silent on
   * those, and `stars-first` produces them for free (every stars-first board has a
   * completion by construction, and almost all of them have several).
   */
  uniqueness?: 'require' | 'allow';
}

export interface GeneratedPuzzle {
  seed: number;
  def: PuzzleDef;
  /** The board's only completion, verified independently of the counter. */
  solution: PuzzleState;
  stats: {
    regionSizes: number[];
    /**
     * Completions counted, capped at 2: `1` means unique, `2` means "at least two"
     * when the caller allowed ambiguity.
     */
    completions: number;
    /** True when the count finished at exactly one completion. */
    unique: boolean;
    /** Boundary moves the refinement search made (0 for the non-searching strategies). */
    refineMoves: number;
    /** Milliseconds the uniqueness count took. */
    countMs: number;
    /** How many region layouts were tried before this one was accepted. */
    attempts: number;
  };
}

const DIRECTIONS: Array<[number, number]> = [
  [0, 1],
  [0, -1],
  [1, 0],
  [-1, 0],
];

/**
 * Grow `count` regions by balanced multi-source BFS: pick a seed cell for each,
 * then always extend the region with the fewest cells. Compared with picking a
 * random frontier cell this keeps the sizes close, which matters because a board
 * with one 30-cell region and one 3-cell region is not a puzzle anyone solves by
 * the rules this engine implements.
 */
function growRegions(size: number, count: number, rng: () => number): number[][] | null {
  const grid: number[][] = Array.from({ length: size }, () => new Array(size).fill(-1));
  const seeds: Array<[number, number]> = [];
  const used = new Set<number>();
  let guard = 0;
  while (seeds.length < count) {
    if (guard++ > size * size * 10) return null;
    const row = Math.floor(rng() * size);
    const col = Math.floor(rng() * size);
    const key = row * size + col;
    if (used.has(key)) continue;
    used.add(key);
    seeds.push([row, col]);
  }

  const frontier: Array<Array<[number, number]>> = seeds.map((seed, index) => {
    grid[seed[0]][seed[1]] = index;
    return [seed];
  });
  const sizes = new Array(count).fill(1);
  let unassigned = size * size - count;

  while (unassigned > 0) {
    // The region with the fewest cells that still has a frontier. If none has
    // one, the board is not fillable from these seeds.
    let chosen = -1;
    let smallest = Number.POSITIVE_INFINITY;
    for (let i = 0; i < count; i += 1) {
      if (frontier[i].length > 0 && sizes[i] < smallest) {
        smallest = sizes[i];
        chosen = i;
      }
    }
    if (chosen === -1) return null;

    const candidates: Array<[number, number, number]> = [];
    for (let i = 0; i < frontier[chosen].length; i += 1) {
      const [row, col] = frontier[chosen][i];
      for (const [dr, dc] of DIRECTIONS) {
        const r = row + dr;
        const c = col + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        if (grid[r][c] !== -1) continue;
        candidates.push([r, c, i]);
      }
    }
    if (candidates.length === 0) {
      // A frontier that cannot grow is dropped so the region stops being chosen.
      frontier[chosen] = [];
      continue;
    }
    const [row, col] = candidates[Math.floor(rng() * candidates.length)];
    grid[row][col] = chosen;
    sizes[chosen] += 1;
    frontier[chosen].push([row, col]);
    unassigned -= 1;
  }
  return grid;
}

export interface Placement {
  /** Column of each of the `starsPerUnit` stars in this row, ascending. */
  cols: number[][];
}

/**
 * A random legal star placement: `starsPerUnit` stars per row and column, none
 * touching. Randomized backtracking over rows, which is cheap because a row only
 * has to satisfy the columns its two stars take and the row above's stars.
 */
export function randomStarPlacement(
  size: number,
  starsPerUnit: number,
  rng: () => number,
): number[][] | null {
  const columnsLeft = new Array(size).fill(starsPerUnit);
  const rows: number[][] = [];
  let guard = 0;

  const place = (row: number): boolean => {
    if (row === size) return columnsLeft.every((left) => left === 0);
    if (guard++ > 200_000) return false;

    // Enumerate the row's column combinations, cheapest-fit first in random order.
    const available = [...columnsLeft.keys()].filter((col) => columnsLeft[col] > 0);
    const combos: number[][] = [];
    const choose = (start: number, picked: number[]): void => {
      if (picked.length === starsPerUnit) {
        combos.push([...picked]);
        return;
      }
      for (let i = start; i < available.length; i += 1) {
        const col = available[i];
        if (picked.some((other) => Math.abs(other - col) <= 1)) continue;
        picked.push(col);
        choose(i + 1, picked);
        picked.pop();
      }
    };
    choose(0, []);

    // Shuffle so the placement is not biased by column order.
    for (let i = combos.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [combos[i], combos[j]] = [combos[j], combos[i]];
    }

    for (const combo of combos) {
      // No diagonal or vertical touching with the row above.
      const above = rows[row - 1];
      if (above && combo.some((col) => above.some((other) => Math.abs(other - col) <= 1))) continue;
      for (const col of combo) columnsLeft[col] -= 1;
      rows.push(combo);
      if (place(row + 1)) return true;
      rows.pop();
      for (const col of combo) columnsLeft[col] += 1;
    }
    return false;
  };

  return place(0) ? rows : null;
}

/**
 * Regions grown around star pairs: every region starts as two stars and expands
 * through the cells that hold no star.
 *
 * Placing the stars first is what makes the boards useful. Growing random regions
 * first and then asking for a completion wastes almost every attempt on layouts
 * with no solution at all (measured: 0.4% acceptance over 1500 seeds), and the
 * sizes drift, so a region can end up with 4 cells or 20. Here the completion is
 * legal by construction — two stars per row and column, no two touching, two per
 * region — and the only question left is whether it is the *only* one, which is
 * the question the counter answers.
 */
/**
 * Shortest path between two cells through cells that are still free, or null.
 * Used to keep a region's two stars in one connected blob: growing two fronts
 * independently leaves them apart most of the time (measured: 80% of candidates
 * were rejected as disconnected), while a corridor makes the union connected by
 * construction.
 */
function corridor(
  from: [number, number],
  to: [number, number],
  size: number,
  blocked: (row: number, col: number) => boolean,
): Array<[number, number]> | null {
  const key = (row: number, col: number): number => row * size + col;
  const previous = new Map<number, number>();
  const queue: Array<[number, number]> = [from];
  const seen = new Set<number>([key(from[0], from[1])]);
  while (queue.length > 0) {
    const [row, col] = queue.shift()!;
    if (row === to[0] && col === to[1]) {
      const path: Array<[number, number]> = [];
      let current: number | undefined = key(row, col);
      while (current !== undefined && current !== key(from[0], from[1])) {
        path.push([Math.floor(current / size), current % size]);
        current = previous.get(current);
      }
      path.push(from);
      return path.reverse();
    }
    for (const [dr, dc] of DIRECTIONS) {
      const r = row + dr;
      const c = col + dc;
      if (r < 0 || r >= size || c < 0 || c >= size) continue;
      const cell = key(r, c);
      if (seen.has(cell)) continue;
      const isTarget = r === to[0] && c === to[1];
      if (!isTarget && blocked(r, c)) continue;
      seen.add(cell);
      previous.set(cell, key(row, col));
      queue.push([r, c]);
    }
  }
  return null;
}

/**
 * Regions grown around star pairs: every region starts as two stars joined by a
 * corridor and expands through the cells that hold no star.
 *
 * Placing the stars first is what makes the boards useful. Growing random regions
 * first and then asking for a completion wastes most attempts on layouts with no
 * solution at all, and the sizes drift, so a region can end up with 4 cells or 20.
 * Here the completion is legal by construction — two stars per row and column, no
 * two touching, two per connected region — and the only question left is whether
 * it is the *only* one, which is the question the counter answers.
 */
function growRegionsAroundStars(
  stars: number[][],
  size: number,
  rng: () => number,
  pairing: 'nearest' | 'farthest' | 'random' = 'nearest',
): number[][] | null {
  const cells: Array<[number, number]> = [];
  stars.forEach((cols, row) => cols.forEach((col) => cells.push([row, col])));
  if (cells.length !== size * 2) return null;

  // Pair stars into regions, nearest first, so a region is a compact blob rather
  // than two opposite corners of the board joined by a long corridor.
  const remaining = [...cells];
  const pairs: Array<[[number, number], [number, number]]> = [];
  while (remaining.length > 0) {
    const first = remaining.shift()!;
    let bestIndex = 0;
    let bestScore = pairing === 'farthest' ? -1 : pairing === 'nearest' ? Number.POSITIVE_INFINITY : -1;
    for (let i = 0; i < remaining.length; i += 1) {
      const [row, col] = remaining[i];
      const distance = Math.abs(row - first[0]) + Math.abs(col - first[1]) + rng() * 3;
      const score = pairing === 'random' ? rng() : distance;
      const better = pairing === 'nearest' ? score < bestScore : score > bestScore;
      if (better) {
        bestScore = score;
        bestIndex = i;
      }
    }
    const second = remaining.splice(bestIndex, 1)[0];
    pairs.push([first, second]);
  }
  if (pairs.length !== size) return null;

  const grid: number[][] = Array.from({ length: size }, () => new Array(size).fill(-1));
  const starCells = new Set(cells.map(([row, col]) => row * size + col));
  const isStar = (row: number, col: number): boolean => starCells.has(row * size + col);

  // Lay each region's corridor first, so the blob is connected before any growth.
  for (let region = 0; region < pairs.length; region += 1) {
    const [first, second] = pairs[region];
    const path = corridor(first, second, size, (row, col) => grid[row][col] !== -1 || isStar(row, col));
    if (!path) return null;
    if (path.length > size) return null;
    for (const [row, col] of path) {
      if (grid[row][col] !== -1) return null;
      grid[row][col] = region;
    }
  }

  const frontiers: Array<Array<[number, number]>> = pairs.map(([first]) => [first]);
  const counts = pairs.map(() => 0);
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (grid[row][col] >= 0) counts[grid[row][col]] += 1;
    }
  }

  // Cells still free: the board minus the stars and the corridors already laid.
  let free = 0;
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) if (grid[row][col] === -1) free += 1;
  }

  while (free > 0) {
    let chosen = -1;
    let smallest = Number.POSITIVE_INFINITY;
    for (let region = 0; region < pairs.length; region += 1) {
      if (frontiers[region].length > 0 && counts[region] < smallest) {
        smallest = counts[region];
        chosen = region;
      }
    }
    if (chosen === -1) return null;

    const options: Array<[number, number]> = [];
    for (const [row, col] of frontiers[chosen]) {
      for (const [dr, dc] of DIRECTIONS) {
        const r = row + dr;
        const c = col + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        if (grid[r][c] !== -1) continue;
        if (isStar(r, c)) continue;
        options.push([r, c]);
      }
    }
    if (options.length === 0) {
      frontiers[chosen] = [];
      continue;
    }
    const [row, col] = options[Math.floor(rng() * options.length)];
    grid[row][col] = chosen;
    counts[chosen] += 1;
    frontiers[chosen].push([row, col]);
    free -= 1;
  }

  return grid;
}

/**
 * Region sizes that sum to the board and vary: real Star Battle boards are not ten
 * equal blocks, and equal blocks are the easiest partition to solve — every region
 * has the same 10-cell shape budget, so the same argument reaches all of them.
 *
 * Sizes are drawn by starting every region at `minSize` and handing out the rest in
 * random unit increments (never past `maxSize`), then shuffled so the build order
 * is not correlated with size. If the bounds cannot reach the total, null.
 */
export function randomRegionSizes(
  count: number,
  total: number,
  minSize: number,
  maxSize: number,
  rng: () => number,
): number[] | null {
  if (count * minSize > total || count * maxSize < total) return null;
  const sizes = new Array(count).fill(minSize);
  let left = total - count * minSize;
  let guard = 0;
  while (left > 0) {
    if (guard++ > total * 50) return null;
    const region = Math.floor(rng() * count);
    if (sizes[region] >= maxSize) continue;
    sizes[region] += 1;
    left -= 1;
  }
  for (let i = sizes.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [sizes[i], sizes[j]] = [sizes[j], sizes[i]];
  }
  return sizes;
}

/**
 * Regions built *one at a time*, around a star pair, so later regions have to fit
 * into what earlier ones left behind.
 *
 * This is the difference between a board that is merely solvable and one that is
 * hard. Growing all regions at once (or pairing nearest stars) gives every region
 * a compact blob around its own stars, and a 10-cell blob holding two stars admits
 * many rearrangements: of 40 such boards, all 40 had at least ten completions.
 * Building the regions in sequence makes each one stretch around its predecessors,
 * which is what an interlocking partition looks like, and what constrains the
 * alternative placements.
 *
 * The invariant is kept: every region holds exactly `cellsPerRegion` cells and
 * exactly two of the stars, so the placement is a legal completion by
 * construction, and the region is connected because its two stars are joined by a
 * corridor before it grows.
 */
function growRegionsSequentially(
  stars: number[][],
  size: number,
  rng: () => number,
  regionSizes: number[],
  pairing: 'random' | 'nearest' | 'farthest',
  minRegionSize: number,
  maxRegionSize: number,
): number[][] | null {
  const starCells: Array<[number, number]> = [];
  stars.forEach((cols, row) => cols.forEach((col) => starCells.push([row, col])));
  const regionCount = starCells.length / 2;
  if (!Number.isInteger(regionCount) || regionSizes.length !== regionCount) return null;

  const grid: number[][] = Array.from({ length: size }, () => new Array(size).fill(-1));
  const starKey = new Set(starCells.map(([row, col]) => row * size + col));
  const isStar = (row: number, col: number): boolean => starKey.has(row * size + col);

  // Build order is shuffled; the *targets* are what vary, not the order.
  const order = starCells.map((cell) => ({ cell, jitter: rng() })).sort((a, b) => a.jitter - b.jitter);
  const targets = [...regionSizes];

  for (let region = 0; region < regionCount; region += 1) {
    if (region === regionCount - 1) {
      // The last region takes whatever is left: it must hold the two remaining
      // stars and be a legal size, but its exact target is not enforced — the
      // sizes were aspirational, and this is where the shortfalls landed.
      const leftover: Array<[number, number]> = [];
      for (let row = 0; row < size; row += 1) {
        for (let col = 0; col < size; col += 1) if (grid[row][col] === -1) leftover.push([row, col]);
      }
      const leftoverStars = leftover.filter(([row, col]) => isStar(row, col));
      if (leftoverStars.length !== 2) return null;
      if (leftover.length < minRegionSize || leftover.length > maxRegionSize) return null;
      for (const [row, col] of leftover) grid[row][col] = region;
      break;
    }

    const unclaimed = order.filter((entry) => grid[entry.cell[0]][entry.cell[1]] === -1);
    if (unclaimed.length < 2) return null;
    const anchor = unclaimed[0].cell;
    const partners = unclaimed.slice(1).map((entry) => entry.cell);
    const target = Math.min(maxRegionSize, Math.max(minRegionSize, targets[region]));

    // Partner order: the caller's policy, with a random tiebreak. A partner is
    // usable when a corridor between the two stars exists and is not longer than
    // the room the region has; if none is that short, the shortest feasible
    // corridor wins and the region simply ends up smaller than its target.
    const scored = partners
      .map((cell) => ({
        cell,
        distance: Math.abs(cell[0] - anchor[0]) + Math.abs(cell[1] - anchor[1]),
        jitter: rng(),
      }))
      .sort((a, b) => {
        if (pairing === 'random') return a.jitter - b.jitter;
        return pairing === 'nearest' ? a.distance - b.distance : b.distance - a.distance;
      });

    let placed = false;
    let fallback: { partner: [number, number]; path: Array<[number, number]> } | null = null;
    for (const partner of scored) {
      // A corridor may not cross a cell another region owns, nor another region's
      // star: routing through one would silently steal a star that region needs.
      const path = corridor(
        anchor,
        partner.cell,
        size,
        (row, col) =>
          grid[row][col] !== -1 ||
          (isStar(row, col) && !(row === anchor[0] && col === anchor[1]) && !(row === partner.cell[0] && col === partner.cell[1])),
      );
      if (!path) continue;
      if (path.length <= target) {
        fallback = { partner: partner.cell, path };
        break;
      }
      if (!fallback || path.length < fallback.path.length) fallback = { partner: partner.cell, path };
    }
    if (!fallback) return null;

    const { path } = fallback;
    const claimed: Array<[number, number]> = [];
    for (const [row, col] of path) {
      if (grid[row][col] !== -1) { claimed.length = 0; break; }
      grid[row][col] = region;
      claimed.push([row, col]);
    }
    if (claimed.length === 0) return null;

    // Grow to the target, or stop when the region is boxed in. Both are fine: the
    // shortfall is left for the last region, which has no target of its own.
    let cells = claimed.length;
    const frontier: Array<[number, number]> = [...claimed];
    const goal = Math.max(target, claimed.length);
    while (cells < goal && frontier.length > 0) {
      const index = Math.floor(rng() * frontier.length);
      const [row, col] = frontier[index];
      const options: Array<[number, number]> = [];
      for (const [dr, dc] of DIRECTIONS) {
        const r = row + dr;
        const c = col + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        if (grid[r][c] !== -1) continue;
        if (isStar(r, c)) continue;
        options.push([r, c]);
      }
      if (options.length === 0) {
        frontier.splice(index, 1);
        continue;
      }
      const [r, c] = options[Math.floor(rng() * options.length)];
      grid[r][c] = region;
      cells += 1;
      frontier.push([r, c]);
    }
    if (cells < minRegionSize) {
      // Too small to be a region of its own: undo and give up on this layout.
      for (let row = 0; row < size; row += 1) for (let col = 0; col < size; col += 1) if (grid[row][col] === region) grid[row][col] = -1;
      return null;
    }
    placed = true;
    if (!placed) return null;
  }

  for (const [row, col] of starCells) if (grid[row][col] === -1) return null;
  for (let row = 0; row < size; row += 1) for (let col = 0; col < size; col += 1) if (grid[row][col] === -1) return null;
  return grid;
}

/**
 * A random Hamiltonian path over the board (randomized DFS with backtracking).
 *
 * The path is the trick that makes "build the areas one at a time" work. Growing a
 * region by flood fill and then asking the *rest* of the board to be a connected
 * region fails almost always: the leftover is a set of scattered pockets, so the
 * last region is disconnected (measured: 713 of 713 layouts died there). If the
 * board is first laid out as one snaking path, then a region is a contiguous run of
 * that path — connected by construction — and cutting the path into runs is a
 * one-dimensional problem that either has a solution or does not.
 *
 * The shapes it produces are not blobs: a randomized DFS path snakes across the
 * board, so consecutive runs interlock the way a hand-made layout does.
 */
export function randomHamiltonianPath(
  size: number,
  rng: () => number,
  stepBudget = 200_000,
): Array<[number, number]> | null {
  const total = size * size;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const visited = new Uint8Array(total);
    const path: Array<[number, number]> = [];
    let steps = 0;

    const visit = (row: number, col: number): boolean => {
      const key = row * size + col;
      visited[key] = 1;
      path.push([row, col]);
      if (path.length === total) return true;
      if (++steps > stepBudget) return false;

      const neighbours: Array<[number, number]> = [];
      for (const [dr, dc] of DIRECTIONS) {
        const r = row + dr;
        const c = col + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        if (visited[r * size + c]) continue;
        neighbours.push([r, c]);
      }
      // Warnsdorff-ish: prefer the neighbour with fewest unvisited neighbours, which
      // is what keeps a grid DFS from walling itself off.
      const degree = ([r, c]: [number, number]): number => {
        let count = 0;
        for (const [dr, dc] of DIRECTIONS) {
          const rr = r + dr;
          const cc = c + dc;
          if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
          if (!visited[rr * size + cc]) count += 1;
        }
        return count;
      };
      neighbours.sort((a, b) => degree(a) - degree(b) + (rng() - 0.5));
      for (const [r, c] of neighbours) {
        if (visited[r * size + c]) continue;
        if (visit(r, c)) return true;
      }
      path.pop();
      visited[key] = 0;
      return false;
    };

    const startRow = Math.floor(rng() * size);
    const startCol = Math.floor(rng() * size);
    if (visit(startRow, startCol)) return path;
  }
  return null;
}

/**
 * Cut a path into `regionCount` contiguous runs, each holding exactly
 * `starsPerRegion` stars and a size inside the band.
 *
 * The cuts are chosen by walking the star pairs in path order: a run may only end
 * between one pair's second star and the next pair's first, which is what keeps
 * every region holding exactly two stars. Feasibility of what remains is checked
 * before each cut, so a random choice never paints itself into a corner.
 */
export function cutPathIntoRegions(
  path: Array<[number, number]>,
  starCells: Array<[number, number]>,
  size: number,
  regionCount: number,
  minSize: number,
  maxSize: number,
  rng: () => number,
): number[][] | null {
  const starPositions: number[] = [];
  const starIndex = new Map<number, number>();
  path.forEach(([row, col], index) => starIndex.set(row * size + col, index));
  for (const [row, col] of starCells) {
    const position = starIndex.get(row * size + col);
    if (position === undefined) return null;
    starPositions.push(position);
  }
  starPositions.sort((a, b) => a - b);
  if (starPositions.length !== regionCount * 2) return null;

  const total = path.length;
  const cuts: number[] = [0];
  let previous = 0;
  for (let region = 0; region < regionCount - 1; region += 1) {
    const firstAllowed = starPositions[region * 2 + 1] + 1; // after this run's second star
    const lastAllowed = starPositions[region * 2 + 2]; // before the next run's first star
    const regionsLeft = regionCount - region - 1;
    const choices: number[] = [];
    for (let cut = firstAllowed; cut <= lastAllowed; cut += 1) {
      const length = cut - previous;
      if (length < minSize || length > maxSize) continue;
      const rest = total - cut;
      if (rest < regionsLeft * minSize || rest > regionsLeft * maxSize) continue;
      choices.push(cut);
    }
    if (choices.length === 0) return null;
    const cut = choices[Math.floor(rng() * choices.length)];
    cuts.push(cut);
    previous = cut;
  }
  const lastLength = total - previous;
  if (lastLength < minSize || lastLength > maxSize) return null;
  cuts.push(total);

  const grid: number[][] = Array.from({ length: size }, () => new Array(size).fill(-1));
  for (let region = 0; region < regionCount; region += 1) {
    for (let index = cuts[region]; index < cuts[region + 1]; index += 1) {
      const [row, col] = path[index];
      grid[row][col] = region;
    }
  }
  return grid;
}

/** `countSolutions` capped at two: 1 means unique, 2 means "at least two". */
function completionCount(
  state: PuzzleState,
  budget: { maxNodes: number; timeoutMs: number },
): { count: number; unfinished: boolean } {
  const result = countSolutions(state, {
    maxCount: 2,
    maxNodes: budget.maxNodes,
    timeoutMs: budget.timeoutMs,
  });
  // Either bound means the search did not finish, and an unfinished count is not
  // evidence. The node budget is the one that binds on any machine.
  return { count: result.count, unfinished: result.timedOut || result.nodesExhausted };
}

/**
 * Whether `region`'s cells are still one connected blob, starting from `from`.
 * Called after a boundary move; the region is small, so this is a handful of cells.
 */
function stillConnected(grid: number[][], size: number, region: number, from: [number, number]): boolean {
  const cells: Array<[number, number]> = [];
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) if (grid[row][col] === region) cells.push([row, col]);
  }
  if (cells.length === 0) return false;
  const seen = new Set<number>([from[0] * size + from[1]]);
  const queue: Array<[number, number]> = [from];
  while (queue.length > 0) {
    const [row, col] = queue.pop()!;
    for (const [dr, dc] of DIRECTIONS) {
      const r = row + dr;
      const c = col + dc;
      if (r < 0 || r >= size || c < 0 || c >= size) continue;
      if (grid[r][c] !== region) continue;
      const key = r * size + c;
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push([r, c]);
    }
  }
  return seen.size === cells.length;
}

/**
 * Move boundary cells between neighbouring regions until the board has exactly one
 * completion.
 *
 * Shape alone does not decide uniqueness — that is the measurement this generator
 * produced: partitions with a planted solution, whether compact blobs or snaking
 * runs of a Hamiltonian path, are ambiguous almost always (0 of 1500 and 0 of 1500
 * in the two trials). What decides it is the *boundary*, and finding boundaries
 * that pin a solution is a search problem, so this does the search directly:
 * propose a cell move, keep the invariants (each region's size stays in the band,
 * both regions stay connected, no star moves), and keep the move when it lowers the
 * completion count.
 *
 * Stars never move, so the planted solution stays legal throughout and the board is
 * never unsolvable; the count only ever answers "is it unique yet". A move that
 * does not help is occasionally kept anyway (uphill with a small probability), which
 * is what stops the search from sitting on a plateau where every single move keeps
 * the count at two.
 */
function refineToUnique(
  grid: number[][],
  size: number,
  starCells: Set<number>,
  minSize: number,
  maxSize: number,
  rng: () => number,
  maxMoves: number,
  budget: { maxNodes: number; timeoutMs: number },
): { grid: number[][]; countMs: number; moves: number } | null {
  const started = performance.now();
  // Bounded by *moves*, not milliseconds: a wall-clock budget makes the board a
  // seed produces depend on how busy the machine was, and the corpus and the tests
  // pin seeds. The cost of a move is a count (1-10 ms), so 400 moves is seconds.
  let current = grid.map((row) => [...row]);
  let countMs = 0;
  let moves = 0;

  const evaluate = (candidate: number[][]): number | null => {
    const regions = canonicalise(candidate).regions;
    const def: PuzzleDef = { size, starsPerUnit: 2, regions };
    const result = completionCount(createEmptyPuzzleState(def), budget);
    if (result.unfinished) return null;
    return result.count;
  };

  let best = evaluate(current);
  if (best === null) return null;
  if (best === 1) return { grid: current, countMs: 0, moves: 0 };

  const sizes = (candidate: number[][]): Map<number, number> => {
    const counts = new Map<number, number>();
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) {
        const region = candidate[row][col];
        counts.set(region, (counts.get(region) ?? 0) + 1);
      }
    }
    return counts;
  };

  let stalled = 0;
  while (moves < maxMoves) {
    // A cell on a boundary between two regions, and a neighbour in another region.
    const candidates: Array<{ row: number; col: number; to: number; from: number }> = [];
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) {
        if (starCells.has(row * size + col)) continue;
        const from = current[row][col];
        for (const [dr, dc] of DIRECTIONS) {
          const r = row + dr;
          const c = col + dc;
          if (r < 0 || r >= size || c < 0 || c >= size) continue;
          const to = current[r][c];
          if (to !== from) candidates.push({ row, col, from, to });
        }
      }
    }
    if (candidates.length === 0) return null;
    const move = candidates[Math.floor(rng() * candidates.length)];

    const counts = sizes(current);
    const fromCount = counts.get(move.from) ?? 0;
    const toCount = counts.get(move.to) ?? 0;
    if (fromCount - 1 < minSize || toCount + 1 > maxSize) continue;

    const candidate = current.map((row) => [...row]);
    candidate[move.row][move.col] = move.to;
    const neighbours: Array<[number, number]> = [];
    for (const [dr, dc] of DIRECTIONS) {
      const r = move.row + dr;
      const c = move.col + dc;
      if (r < 0 || r >= size || c < 0 || c >= size) continue;
      if (candidate[r][c] === move.from) neighbours.push([r, c]);
    }
    if (neighbours.length === 0) continue;
    if (!stillConnected(candidate, size, move.from, neighbours[0])) continue;

    const startedMove = performance.now();
    const value = evaluate(candidate);
    countMs += performance.now() - startedMove;
    moves += 1;
    if (value === null) continue;

    if (value === 1) {
      return { grid: candidate, countMs, moves };
    }
    const uphill = rng() < 0.05 && stalled > 40;
    if (value < (best ?? Number.POSITIVE_INFINITY) || uphill) {
      current = candidate;
      if (value < (best ?? Number.POSITIVE_INFINITY)) stalled = 0;
      best = Math.min(best ?? value, value);
    } else {
      stalled += 1;
    }
  }
  return null;
}

/** Label regions by first appearance in row-major order, so equal boards compare equal. */
function canonicalise(grid: number[][]): { regions: number[][]; sizes: number[] } {
  const map = new Map<number, number>();
  const sizes: number[] = [];
  const regions = grid.map((row) =>
    row.map((region) => {
      if (!map.has(region)) {
        map.set(region, map.size);
        sizes.push(0);
      }
      const canonical = map.get(region)!;
      sizes[canonical] += 1;
      return canonical;
    }),
  );
  return { regions, sizes };
}

function connected(grid: number[][], size: number): boolean {
  const seen = new Set<number>();
  const regionCells = new Map<number, Array<[number, number]>>();
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      const region = grid[row][col];
      if (!regionCells.has(region)) regionCells.set(region, []);
      regionCells.get(region)!.push([row, col]);
    }
  }
  for (const [region, cells] of regionCells) {
    if (seen.has(region)) continue;
    const queue: Array<[number, number]> = [cells[0]];
    const visited = new Set<number>([cells[0][0] * size + cells[0][1]]);
    while (queue.length > 0) {
      const [row, col] = queue.pop()!;
      for (const [dr, dc] of DIRECTIONS) {
        const r = row + dr;
        const c = col + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        if (grid[r][c] !== region) continue;
        const key = r * size + c;
        if (visited.has(key)) continue;
        visited.add(key);
        queue.push([r, c]);
      }
    }
    if (visited.size !== cells.length) return false;
  }
  return true;
}

/**
 * Check a completion against the rules directly. The counter found it, so this is
 * a cross-check rather than the proof: if the two ever disagree, one of them is
 * wrong and the board must not enter a corpus.
 */
export function verifyCompletion(def: PuzzleDef, solution: PuzzleState): true | string {
  const { size, starsPerUnit, regions } = def;
  const grid = solution.cells;
  for (let row = 0; row < size; row += 1) {
    let stars = 0;
    for (let col = 0; col < size; col += 1) if (grid[row][col] === 'star') stars += 1;
    if (stars !== starsPerUnit) return `row ${row + 1} holds ${stars} stars`;
  }
  for (let col = 0; col < size; col += 1) {
    let stars = 0;
    for (let row = 0; row < size; row += 1) if (grid[row][col] === 'star') stars += 1;
    if (stars !== starsPerUnit) return `column ${col + 1} holds ${stars} stars`;
  }
  const regionStars = new Map<number, number>();
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (grid[row][col] !== 'star') continue;
      const region = regions[row][col];
      regionStars.set(region, (regionStars.get(region) ?? 0) + 1);
    }
  }
  for (const [region, stars] of regionStars) {
    if (stars !== starsPerUnit) return `region ${region} holds ${stars} stars`;
  }
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (grid[row][col] !== 'star') continue;
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          if (dr === 0 && dc === 0) continue;
          const r = row + dr;
          const c = col + dc;
          if (r < 0 || r >= size || c < 0 || c >= size) continue;
          if (grid[r][c] === 'star') return `stars at ${row + 1},${col + 1} and ${r + 1},${c + 1} touch`;
        }
      }
    }
  }
  return true;
}

/**
 * The stars-first layout for a seed, without the uniqueness count. Exported for
 * tests and probes: it makes the construction inspectable (which placement, which
 * region sizes) without paying for a count per look.
 */
export function starsFirstLayout(
  seed: number,
  options: GenerateOptions = {},
): { planted: number[][]; regions: number[][] } | null {
  const size = options.size ?? 10;
  const starsPerUnit = options.starsPerUnit ?? 2;
  const minRegionSize = options.minRegionSize ?? 3;
  const maxRegionSize = options.maxRegionSize ?? 16;
  for (let pairing = 0; pairing < 4; pairing += 1) {
    const rng = makePrng(seed * 131 + pairing * 7919 + 1);
    const placement = randomStarPlacement(size, starsPerUnit, rng);
    if (!placement) continue;
    const candidate = growRegionsAroundStars(placement, size, rng, options.pairing);
    if (!candidate) continue;
    const layout = canonicalise(candidate);
    if (layout.sizes.some((cells) => cells < minRegionSize || cells > maxRegionSize)) continue;
    return { planted: placement, regions: layout.regions };
  }
  return null;
}

/** Why an attempt was rejected. Recorded so a batch can report its yield. */
export type RejectReason =
  | 'layout'
  | 'size'
  | 'disconnected'
  | 'timeout'
  /** The count finished at 0: the layout has no completion at all. */
  | 'unsolvable'
  /** The count finished at 2 or more: a legal puzzle, but not a unique one. */
  | 'not-unique'
  | 'no-solution'
  | 'bad-completion';

export type Attempt =
  | { ok: true; puzzle: GeneratedPuzzle }
  | { ok: false; reason: RejectReason; countMs: number };

/**
 * One attempt: build a layout, count its completions, and accept it only when the
 * count **finished** and said one.
 */
export function tryGenerate(seed: number, options: GenerateOptions = {}): Attempt {
  const size = options.size ?? 10;
  const starsPerUnit = options.starsPerUnit ?? 2;
  const minRegionSize = options.minRegionSize ?? 3;
  const maxRegionSize = options.maxRegionSize ?? 16;
  const countNodeBudget = options.countNodeBudget ?? 2_000_000;
  const countTimeoutMs = options.countTimeoutMs ?? 60_000;
  const requireConnectedRegions = options.requireConnectedRegions ?? true;

  const strategy = options.strategy ?? 'refine';
  const refineMoves = options.refineMoves ?? 400;
  const uniqueness = options.uniqueness ?? 'require';
  // A stars-first candidate carries the placement it was built around; that is
  // the completion to check against, and the count then asks only about uniqueness.
  let planted: number[][] | null = null;
  let grid: number[][] | null = null;
  let refineInfo: { countMs: number; moves: number } | null = null;
  if (strategy === 'refine') {
    for (let attempt = 0; attempt < 3 && !grid; attempt += 1) {
      const rng = makePrng(seed * 131 + attempt * 7919 + 1);
      const placement = randomStarPlacement(size, starsPerUnit, rng);
      if (!placement) continue;
      const stars: Array<[number, number]> = [];
      placement.forEach((cols, row) => cols.forEach((col) => stars.push([row, col])));
      const regionCount = (placement.length * starsPerUnit) / 2;
      const path = randomHamiltonianPath(size, rng);
      if (!path) continue;
      const candidate = cutPathIntoRegions(path, stars, size, regionCount, minRegionSize, maxRegionSize, rng);
      if (!candidate) continue;
      const refined = refineToUnique(
        candidate,
        size,
        new Set(stars.map(([row, col]) => row * size + col)),
        minRegionSize,
        maxRegionSize,
        rng,
        refineMoves,
        { maxNodes: countNodeBudget, timeoutMs: countTimeoutMs },
      );
      if (!refined) continue;
      planted = placement;
      grid = refined.grid;
      refineInfo = { countMs: refined.countMs, moves: refined.moves };
    }
  } else if (strategy === 'path-cut') {
    for (let attempt = 0; attempt < 4 && !grid; attempt += 1) {
      const rng = makePrng(seed * 131 + attempt * 7919 + 1);
      const placement = randomStarPlacement(size, starsPerUnit, rng);
      if (!placement) continue;
      const starCells: Array<[number, number]> = [];
      placement.forEach((cols, row) => cols.forEach((col) => starCells.push([row, col])));
      const regionCount = (placement.length * starsPerUnit) / 2;
      const path = randomHamiltonianPath(size, rng);
      if (!path) continue;
      const candidate = cutPathIntoRegions(
        path,
        starCells,
        size,
        regionCount,
        minRegionSize,
        maxRegionSize,
        rng,
      );
      if (!candidate) continue;
      const layout = canonicalise(candidate);
      if (layout.sizes.some((cells) => cells < minRegionSize || cells > maxRegionSize)) continue;
      planted = placement;
      grid = candidate;
    }
  } else if (strategy === 'sequential') {
    for (let attempt = 0; attempt < 8 && !grid; attempt += 1) {
      const rng = makePrng(seed * 131 + attempt * 7919 + 1);
      const placement = randomStarPlacement(size, starsPerUnit, rng);
      if (!placement) continue;
      const sizes = randomRegionSizes(
        Math.floor(placement.length * starsPerUnit) / 2,
        size * size,
        minRegionSize,
        maxRegionSize,
        rng,
      );
      if (!sizes) continue;
      const candidate = growRegionsSequentially(
        placement,
        size,
        rng,
        sizes,
        options.pairing === 'nearest' || options.pairing === 'farthest' ? options.pairing : 'random',
        minRegionSize,
        maxRegionSize,
      );
      if (!candidate) continue;
      const layout = canonicalise(candidate);
      if (layout.sizes.some((cells) => cells < minRegionSize || cells > maxRegionSize)) continue;
      planted = placement;
      grid = candidate;
    }
  } else if (strategy === 'stars-first') {
    // Corridors collide and pairs can be boxed in, and both depend on the pairing,
    // so a few pairings are tried before the seed is given up. Each retry reseeds
    // from the seed itself, so the whole function stays deterministic.
    for (let pairing = 0; pairing < 4 && !grid; pairing += 1) {
      const rng = makePrng(seed * 131 + pairing * 7919 + 1);
      const placement = randomStarPlacement(size, starsPerUnit, rng);
      if (!placement) continue;
      const candidate = growRegionsAroundStars(placement, size, rng, options.pairing);
      if (!candidate) continue;
      const layout = canonicalise(candidate);
      if (layout.sizes.some((cells) => cells < minRegionSize || cells > maxRegionSize)) continue;
      planted = placement;
      grid = candidate;
    }
  } else {
    grid = growRegions(size, size, makePrng(seed));
  }
  if (!grid) {
    // With `refine`, grid stays null when the search ran out of moves or budget
    // while the board was still ambiguous. That is a not-unique outcome, and
    // reporting it as a layout failure would hide the cost of the search.
    return { ok: false, reason: strategy === 'refine' ? 'not-unique' : 'layout', countMs: 0 };
  }
  const { regions, sizes } = canonicalise(grid);
  if (requireConnectedRegions && !connected(regions, size)) {
    return { ok: false, reason: 'disconnected', countMs: 0 };
  }

  const def: PuzzleDef = { size, starsPerUnit, regions };
  const empty = createEmptyPuzzleState(def);
  const started = performance.now();
  const count = countSolutions(empty, {
    maxCount: 2,
    maxNodes: countNodeBudget,
    timeoutMs: countTimeoutMs,
  });
  const countMs = performance.now() - started;
  // An unfinished count is not evidence of anything: reject it, whatever the
  // caller asked for. A finished count of zero is a broken board either way.
  if (count.timedOut || count.nodesExhausted) return { ok: false, reason: 'timeout', countMs };
  if (count.count === 0) return { ok: false, reason: 'unsolvable', countMs };
  if (uniqueness === 'require' && count.count !== 1) {
    return { ok: false, reason: 'not-unique', countMs };
  }

  const solution = solvePuzzle(def);
  if (!solution) return { ok: false, reason: 'no-solution', countMs };
  const verdict = verifyCompletion(def, solution);
  if (verdict !== true) return { ok: false, reason: 'bad-completion', countMs };
  if (planted) {
    // The board was built around this placement, so it has to be a legal
    // completion — checked directly, not inferred from the count. When the board
    // is unique it is also the completion the solver finds; when the caller asked
    // for an ambiguous board there are several, and the solver may return another.
    const plantedStars = new Set<number>();
    planted.forEach((cols, row) => cols.forEach((col) => plantedStars.add(row * size + col)));
    const plantedState: PuzzleState = {
      def,
      cells: Array.from({ length: size }, (_, row) =>
        Array.from({ length: size }, (_, col) => (plantedStars.has(row * size + col) ? 'star' : 'cross')),
      ) as PuzzleState['cells'],
    };
    if (verifyCompletion(def, plantedState) !== true) {
      return { ok: false, reason: 'bad-completion', countMs };
    }
    if (count.count === 1) {
      const found = new Set<number>();
      solution.cells.forEach((row, r) => row.forEach((cell, c) => {
        if (cell === 'star') found.add(r * size + c);
      }));
      if (plantedStars.size !== found.size || [...plantedStars].some((cell) => !found.has(cell))) {
        return { ok: false, reason: 'bad-completion', countMs };
      }
    }
  }

  return {
    ok: true,
    puzzle: {
      seed,
      def,
      solution,
      stats: {
        regionSizes: sizes,
        completions: count.count,
        unique: count.count === 1,
        countMs: countMs + (refineInfo?.countMs ?? 0),
        refineMoves: refineInfo?.moves ?? 0,
        attempts: 1,
      },
    },
  };
}

export interface GenerateResult {
  puzzles: GeneratedPuzzle[];
  attempts: number;
  /** How many attempts ended each way. */
  rejected: Record<RejectReason, number>;
  /** Total time in uniqueness counts, which is where the batch's wall clock goes. */
  countMs: number;
  ms: number;
}

export function emptyRejections(): Record<RejectReason, number> {
  return {
    layout: 0,
    size: 0,
    disconnected: 0,
    timeout: 0,
    unsolvable: 0,
    'not-unique': 0,
    'no-solution': 0,
    'bad-completion': 0,
  };
}

/**
 * `count` boards with distinct canonical layouts.
 *
 * Attempts are seeds `startSeed..`, so the same call always returns the same
 * boards in the same order; a board seen twice is skipped rather than returned.
 */
export function generateUniquePuzzles(
  count: number,
  startSeed = 0,
  options: GenerateOptions & { maxAttempts?: number } = {},
): GenerateResult {
  const started = performance.now();
  const puzzles: GeneratedPuzzle[] = [];
  const rejected = emptyRejections();
  const seen = new Set<string>();
  let attempts = 0;
  let countMs = 0;
  const maxAttempts =
    options.maxAttempts ??
    ((options.strategy ?? 'refine') === 'refine' ? Math.max(count * 40, 200) : Math.max(count * 2000, 20_000));

  while (puzzles.length < count && attempts < maxAttempts) {
    const seed = startSeed + attempts;
    attempts += 1;
    const attempt = tryGenerate(seed, options);
    countMs += attempt.ok ? attempt.puzzle.stats.countMs : attempt.countMs;
    if (!attempt.ok) {
      rejected[attempt.reason] += 1;
      continue;
    }
    const key = attempt.puzzle.def.regions.map((row) => row.join(',')).join('|');
    if (seen.has(key)) {
      rejected.layout += 1;
      continue;
    }
    seen.add(key);
    attempt.puzzle.stats.attempts = attempts;
    puzzles.push(attempt.puzzle);
  }

  return { puzzles, attempts, rejected, countMs, ms: performance.now() - started };
}

/**
 * The board in the notation `parsePuzzleString` reads: region id per cell, with
 * `s` for a star and `x` for a cross. `withSolution` writes the completion, which
 * is what a corpus entry needs.
 */
export function toPuzzleString(puzzle: GeneratedPuzzle, withSolution = false): string {
  const { size } = puzzle.def;
  return puzzle.def.regions
    .map((row, r) =>
      row
        .map((region, c) => {
          if (!withSolution) return `${region}`;
          const cell = puzzle.solution.cells[r][c];
          return cell === 'star' ? `${region}s` : `${region}x`;
        })
        .join(' '),
    )
    .join('\n');
}

/** The empty-board notation (solution omitted). */
export function toPuzzleDef(puzzle: GeneratedPuzzle): PuzzleDef {
  return puzzle.def;
}
