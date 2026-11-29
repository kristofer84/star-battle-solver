/**
 * Pre-computed pattern catalog for common star-battle shapes.
 *
 * For each canonical shape (normalized to min row/col = 0, across all 8
 * rigid-body orientations), we pre-compute:
 *   forcedStars   – shape cells that appear in EVERY valid star placement
 *   forcedCrosses – outside cells adjacent to a star in EVERY valid placement
 *
 * At runtime this gives O(1) lookup instead of running enumeration per hint.
 * Shapes not in the catalog fall through to the general enumeration path.
 *
 * Base shapes are defined in one canonical orientation; all 8 isometries of the
 * square are generated automatically.
 */

export interface PatternResult {
  forcedStars: [number, number][];   // in normalized (0-based) space
  forcedCrosses: [number, number][]; // outside cells, in normalized space
}

// 8 rigid transformations (4 rotations × 2 mirrors)
const ISOMETRIES: Array<(r: number, c: number) => [number, number]> = [
  (r, c) => [r, c],
  (r, c) => [c, -r],
  (r, c) => [-r, -c],
  (r, c) => [-c, r],
  (r, c) => [r, -c],
  (r, c) => [-c, -r],
  (r, c) => [-r, c],
  (r, c) => [c, r],
];

function normalize(cells: [number, number][]): { cells: [number, number][]; key: string } {
  let minR = Number.POSITIVE_INFINITY;
  let minC = Number.POSITIVE_INFINITY;
  for (let i = 0; i < cells.length; i += 1) {
    if (cells[i][0] < minR) minR = cells[i][0];
    if (cells[i][1] < minC) minC = cells[i][1];
  }
  const shifted: [number, number][] = new Array(cells.length);
  for (let i = 0; i < cells.length; i += 1) {
    shifted[i] = [cells[i][0] - minR, cells[i][1] - minC];
  }
  shifted.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let key = '';
  for (let i = 0; i < shifted.length; i += 1) {
    key += (i === 0 ? '' : '|') + shifted[i][0] + ',' + shifted[i][1];
  }
  return { cells: shifted, key };
}

/**
 * Numeric cell id for the small coordinate range a shape ever occupies.
 * Injective for -8 <= r,c < 56, which covers every shape and every outside
 * neighbour this file looks at. Used only as a set/map key.
 */
function cellKey(r: number, c: number): number {
  return (r + 8) * 64 + (c + 8);
}

function enumeratePlacements(cells: [number, number][], count: number): [number, number][][] {
  if (count === 0) return [[]];
  if (cells.length < count) return [];
  const results: [number, number][][] = [];
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    const remaining = cells
      .slice(i + 1)
      .filter((c) => Math.abs(c[0] - cell[0]) > 1 || Math.abs(c[1] - cell[1]) > 1);
    for (const sub of enumeratePlacements(remaining, count - 1)) {
      results.push([cell, ...sub]);
    }
  }
  return results;
}

/**
 * Pattern for one normalized shape.
 *
 * Same enumeration and the same three rules as before. The sets are keyed by
 * {@link cellKey} instead of `"r,c"` strings and the inner loops index instead
 * of destructuring, because this runs once per catalog entry (299 for
 * two-star puzzles) and the build is charged to the first hint that reaches the
 * shape rule. Measured build of the two-star catalog (299 entries): 114 ms with
 * string keys, 55-66 ms with these, same entries.
 */
function computePattern(cells: [number, number][], starsNeeded: number): PatternResult | null {
  const placements = enumeratePlacements(cells, starsNeeded);
  if (placements.length === 0) return null;

  const cellSet = new Set<number>();
  for (let i = 0; i < cells.length; i += 1) cellSet.add(cellKey(cells[i][0], cells[i][1]));

  // Forced stars: appear in every placement
  const forcedStars: [number, number][] = [];
  for (let i = 0; i < cells.length; i += 1) {
    const r = cells[i][0];
    const c = cells[i][1];
    let inEvery = true;
    for (let p = 0; p < placements.length && inEvery; p += 1) {
      const placement = placements[p];
      let found = false;
      for (let k = 0; k < placement.length; k += 1) {
        if (placement[k][0] === r && placement[k][1] === c) {
          found = true;
          break;
        }
      }
      inEvery = found;
    }
    if (inEvery) forcedStars.push([r, c]);
  }

  // Forced outside crosses: cells not in shape that are adjacent to a star in every placement
  const outsideCandidates = new Map<number, [number, number]>();
  for (let p = 0; p < placements.length; p += 1) {
    const placement = placements[p];
    for (let k = 0; k < placement.length; k += 1) {
      const sr = placement[k][0];
      const sc = placement[k][1];
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          if (dr === 0 && dc === 0) continue;
          const r = sr + dr;
          const c = sc + dc;
          const key = cellKey(r, c);
          if (!cellSet.has(key) && !outsideCandidates.has(key)) outsideCandidates.set(key, [r, c]);
        }
      }
    }
  }

  const forcedCrosses: [number, number][] = [];
  for (const [r, c] of outsideCandidates.values()) {
    let inAll = true;
    for (let p = 0; p < placements.length && inAll; p += 1) {
      const placement = placements[p];
      let touches = false;
      for (let k = 0; k < placement.length; k += 1) {
        if (Math.abs(placement[k][0] - r) <= 1 && Math.abs(placement[k][1] - c) <= 1) {
          touches = true;
          break;
        }
      }
      inAll = touches;
    }
    if (inAll) forcedCrosses.push([r, c]);
  }

  // In-shape cells that never appear in any valid placement are also forced crosses
  // (e.g. the bottom-middle of a U-pentomino with 2 stars).
  for (let i = 0; i < cells.length; i += 1) {
    const r = cells[i][0];
    const c = cells[i][1];
    let everPlaced = false;
    for (let p = 0; p < placements.length && !everPlaced; p += 1) {
      const placement = placements[p];
      for (let k = 0; k < placement.length; k += 1) {
        if (placement[k][0] === r && placement[k][1] === c) {
          everPlaced = true;
          break;
        }
      }
    }
    if (!everPlaced) forcedCrosses.push([r, c]);
  }

  return { forcedStars, forcedCrosses };
}

/**
 * Pick the lexicographically smallest normalized key over all 8 isometries of a
 * polyomino. Used to deduplicate free polyominoes during enumeration.
 */
function canonicalKey(cells: [number, number][]): string {
  let best: string | null = null;
  for (const iso of ISOMETRIES) {
    const transformed = cells.map(([r, c]) => iso(r, c));
    const { key } = normalize(transformed);
    if (best === null || key < best) best = key;
  }
  return best!;
}

/**
 * Enumerate every free polyomino of size 2..maxSize via BFS growth, deduped
 * under the 8 dihedral symmetries. Returns canonical cell-lists.
 *
 * Counts: size 2→1, 3→2, 4→5, 5→12, 6→35  (total 55).
 */
function enumerateFreePolyominoes(maxSize: number): [number, number][][] {
  let current = new Map<string, [number, number][]>();
  const seed: [number, number][] = [[0, 0]];
  current.set(canonicalKey(seed), seed);
  const all: [number, number][][] = [];

  for (let size = 2; size <= maxSize; size++) {
    const next = new Map<string, [number, number][]>();
    for (const cells of current.values()) {
      const cellSet = new Set<number>();
      for (let i = 0; i < cells.length; i += 1) cellSet.add(cellKey(cells[i][0], cells[i][1]));
      const candidates = new Set<number>();
      for (let i = 0; i < cells.length; i += 1) {
        const r = cells[i][0];
        const c = cells[i][1];
        const neighbours: Array<[number, number]> = [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]];
        for (let n = 0; n < 4; n += 1) {
          const key = cellKey(neighbours[n][0], neighbours[n][1]);
          if (!cellSet.has(key)) candidates.add(key);
        }
      }
      for (const cand of candidates) {
        const candRow = Math.floor(cand / 64) - 8;
        const candCol = (cand % 64) - 8;
        const newCells: [number, number][] = [...cells, [candRow, candCol]];
        const canon = canonicalKey(newCells);
        if (!next.has(canon)) next.set(canon, newCells);
      }
    }
    for (const cells of next.values()) all.push(cells);
    current = next;
  }
  return all;
}

let cachedPolyominoes: [number, number][][] | null = null;
function getAllPolyominoes(): [number, number][][] {
  if (cachedPolyominoes === null) cachedPolyominoes = enumerateFreePolyominoes(6);
  return cachedPolyominoes;
}

/**
 * Catalog keyed by canonical cell string → computed deductions (per starsPerUnit).
 * starsPerUnit is almost always 2, but we index by it just in case.
 */
const catalogByStars = new Map<number, Map<string, PatternResult>>();

function getOrBuildCatalog(starsPerUnit: number): Map<string, PatternResult> {
  const existing = catalogByStars.get(starsPerUnit);
  if (existing) return existing;

  const map = new Map<string, PatternResult>();

  for (const cells of getAllPolyominoes()) {
    for (const iso of ISOMETRIES) {
      const transformed = cells.map(([r, c]) => iso(r, c));
      const { cells: norm, key } = normalize(transformed);
      if (map.has(key)) continue;
      const result = computePattern(norm, starsPerUnit);
      if (result) map.set(key, result);
    }
  }

  catalogByStars.set(starsPerUnit, map);
  return map;
}

/**
 * Look up a region's cells in the catalog.
 *
 * @param regionCells  The actual (absolute) coords of region cells to match.
 * @param starsNeeded  How many stars must go in this region (starsPerUnit - already placed).
 * @returns The deduction in ABSOLUTE coordinates, or null if no catalog entry.
 */
export function lookupPattern(
  regionCells: [number, number][],
  starsNeeded: number,
): PatternResult | null {
  if (regionCells.length < 2 || regionCells.length > 6) return null;
  if (starsNeeded <= 0 || starsNeeded > regionCells.length) return null;

  const catalog = getOrBuildCatalog(starsNeeded);
  const { cells: norm, key } = normalize(regionCells);
  const entry = catalog.get(key);
  if (!entry) return null;

  // Map deductions back to absolute coordinates.
  // The normalize() of regionCells gives us the same offset used for the key,
  // so norm[i] corresponds to regionCells in sorted order (by row then col).
  // Build a coord-to-absolute map.
  const minR = Math.min(...regionCells.map((c) => c[0]));
  const minC = Math.min(...regionCells.map((c) => c[1]));

  const toAbsolute = ([r, c]: [number, number]): [number, number] => [r + minR, c + minC];

  // Sanity check: the normalized cells must match what we stored
  const normKey = norm.map(([r, c]) => `${r},${c}`).join('|');
  if (normKey !== key) return null;

  return {
    forcedStars: entry.forcedStars.map(toAbsolute),
    forcedCrosses: entry.forcedCrosses.map(toAbsolute),
  };
}

/**
 * Build the catalog up front instead of on the first lookup.
 *
 * The build is one-time and allocation-heavy (55 polyominoes x 8 isometries x a
 * placement enumeration each): 55-66 ms on an idle machine, but 0.6-1.4 s when
 * six test forks share the CPU and GC, and it was charged to whichever hint
 * happened to reach the shape rule first. That hint then blew the plain-pass
 * budget before any schema had run, so the pass returned nothing and the caller
 * ran a second full pass. Called from `initSchemas()`, which every entry point
 * already goes through, so the cost is startup work rather than hint latency.
 */
export function prewarmShapeCatalog(starsPerUnit = 2): void {
  getOrBuildCatalog(starsPerUnit);
}

/** Exposed for tests / debugging. */
export function getCatalogSize(starsPerUnit: number): number {
  return getOrBuildCatalog(starsPerUnit).size;
}
