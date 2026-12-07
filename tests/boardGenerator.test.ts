/**
 * The board generator's contract.
 *
 * Two things must not be assumed. **Uniqueness**: `scripts/benchmark.mts` accepts
 * a candidate whenever its count merely did *not* time out, which lets an
 * unverified board into a benchmark; here a board is accepted only when the exact
 * counter finished at exactly one completion, and that completion is then checked
 * against the rules independently. **Difficulty**: shape does not decide it —
 * measured, partitions with a planted solution were ambiguous in 0 of 1500
 * (Hamiltonian-path cuts) and 0 of 1500 (compact blobs) trials — so the default
 * strategy searches boundaries until the count is one, and the boards that survive
 * are ambiguous to a solver that only reasons locally.
 *
 * The expensive strategy is tested once, on a pinned seed; the fast ones carry the
 * contract cases.
 */
import { describe, expect, it } from 'vitest';
import {
  cutPathIntoRegions,
  emptyRejections,
  generateUniquePuzzles,
  makePrng,
  randomHamiltonianPath,
  randomRegionSizes,
  randomStarPlacement,
  toPuzzleString,
  tryGenerate,
  verifyCompletion,
} from './helpers/boardGenerator';
import { parsePuzzleString } from './helpers/parsePuzzleString';
import { countSolutions, enumerateCompletions, solvePuzzle } from '../src/logic/search';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import { findNextHint } from '../src/logic/techniques';
import { lastSchemaPass } from '../src/logic/schemas/runtime';

/**
 * A seed whose board the refinement search completes inside a small move budget.
 * Pinned, and every budget it spends is deterministic: moves for the search,
 * search nodes for each uniqueness count (`countNodeBudget`).
 *
 * Both were wall-clock budgets once, and the outcome was the machine's. With a
 * 5 s clock, this seed produced a board when the file ran alone (45 s) and no
 * board at all next to a hundred other test files, because an unfinished count is
 * a rejection by design: eight assertions failed on a box that was merely busy. A
 * node budget visits the same nodes on a busy box and an idle one, so the seed
 * decides again.
 */
const REFINED_SEED = 13;
const REFINE_MOVES = 60;
/** Safety valve only: `countNodeBudget` binds long before this ever does. */
const PINNED_COUNT_TIMEOUT_MS = 120_000;

describe('the primitives are deterministic', () => {
  it('draws the same star placement from the same seed', () => {
    const a = randomStarPlacement(10, 2, makePrng(7));
    const b = randomStarPlacement(10, 2, makePrng(7));
    expect(a).toEqual(b);
    expect(a).not.toBeNull();
    // Legal by construction: two per row, two per column, none touching.
    const placement = a!;
    expect(placement).toHaveLength(10);
    for (const cols of placement) expect(cols).toHaveLength(2);
    const columnUse = new Map<number, number>();
    placement.forEach((cols) => cols.forEach((col) => columnUse.set(col, (columnUse.get(col) ?? 0) + 1)));
    for (const count of columnUse.values()) expect(count).toBe(2);
    placement.forEach((cols, row) => {
      const above = placement[row - 1];
      if (!above) return;
      for (const col of cols) for (const other of above) expect(Math.abs(other - col)).toBeGreaterThan(1);
    });
  });

  it('lays the same Hamiltonian path from the same seed', () => {
    const a = randomHamiltonianPath(10, makePrng(3));
    const b = randomHamiltonianPath(10, makePrng(3));
    expect(a).toEqual(b);
    expect(a).toHaveLength(100);
    expect(new Set(a!.map(([row, col]) => row * 10 + col)).size).toBe(100);
  });

  it('draws varied region sizes that sum to the board', () => {
    const sizes = randomRegionSizes(10, 100, 3, 16, makePrng(11));
    expect(sizes).not.toBeNull();
    expect(sizes!.reduce((sum, n) => sum + n, 0)).toBe(100);
    expect(sizes!.every((n) => n >= 3 && n <= 16)).toBe(true);
    // The point of the band: not ten equal blocks.
    expect(new Set(sizes).size).toBeGreaterThan(1);
  });
});

describe('the path cut keeps two stars per region', () => {
  it('cuts a 10x10 path into ten connected runs of varied size, two stars each', () => {
    const rng = makePrng(5);
    const placement = randomStarPlacement(10, 2, rng)!;
    const starCells: Array<[number, number]> = [];
    placement.forEach((cols, row) => cols.forEach((col) => starCells.push([row, col])));
    const path = randomHamiltonianPath(10, rng)!;
    const grid = cutPathIntoRegions(path, starCells, 10, 10, 3, 16, rng);
    expect(grid).not.toBeNull();

    const stars = new Map<number, number>();
    const cells = new Map<number, number>();
    for (let row = 0; row < 10; row += 1) {
      for (let col = 0; col < 10; col += 1) {
        const region = grid![row][col];
        cells.set(region, (cells.get(region) ?? 0) + 1);
        if (starCells.some(([r, c]) => r === row && c === col)) {
          stars.set(region, (stars.get(region) ?? 0) + 1);
        }
      }
    }
    expect(cells.size).toBe(10);
    for (const count of stars.values()) expect(count).toBe(2);
    for (const count of cells.values()) {
      expect(count).toBeGreaterThanOrEqual(3);
      expect(count).toBeLessThanOrEqual(16);
    }
  });
});

describe('the refined boards are unique, and hard for local reasoning', () => {
  const attempt = tryGenerate(REFINED_SEED, {
    strategy: 'refine',
    refineMoves: REFINE_MOVES,
    countTimeoutMs: PINNED_COUNT_TIMEOUT_MS,
  });

  it('is accepted, with varied region sizes', () => {
    expect(attempt.ok).toBe(true);
    if (!attempt.ok) return;
    const sizes = attempt.puzzle.stats.regionSizes;
    expect(sizes.reduce((sum, n) => sum + n, 0)).toBe(100);
    expect(new Set(sizes).size).toBeGreaterThan(1);
    expect(attempt.puzzle.stats.unique).toBe(true);
    expect(attempt.puzzle.stats.refineMoves).toBeGreaterThan(0);
  }, 120_000);

  it('has exactly one completion, by enumeration', () => {
    if (!attempt.ok) throw new Error('expected a board');
    const enumerated = enumerateCompletions(createEmptyPuzzleState(attempt.puzzle.def), {
      maxCount: 5,
      timeoutMs: 10_000,
    });
    expect(enumerated.timedOut).toBe(false);
    expect(enumerated.completions).toHaveLength(1);
    const expected = new Set<number>();
    attempt.puzzle.solution.cells.forEach((row, r) =>
      row.forEach((cell, c) => {
        if (cell === 'star') expected.add(r * 10 + c);
      }),
    );
    expect(new Set(enumerated.completions[0])).toEqual(expected);
  }, 60_000);

  it('keeps the planted stars and a legal completion', () => {
    if (!attempt.ok) throw new Error('expected a board');
    const { def, solution } = attempt.puzzle;
    expect(verifyCompletion(def, solution)).toBe(true);
    expect(solverCompletion(def)).toEqual(solution.cells);
  }, 60_000);

  it('is the same board on a second run', () => {
    const again = tryGenerate(REFINED_SEED, {
      strategy: 'refine',
      refineMoves: REFINE_MOVES,
      countTimeoutMs: PINNED_COUNT_TIMEOUT_MS,
    });
    expect(again.ok).toBe(true);
    if (!again.ok || !attempt.ok) return;
    expect(again.puzzle.def.regions).toEqual(attempt.puzzle.def.regions);
  }, 120_000);

  // Difficulty is asserted where it can be asserted deterministically: over the
  // committed set (`tests/generatedBoards.test.ts` checks the profile, including
  // that some board needs the search tier, and walks the hardest three). It used
  // to be asserted here too, by walking the board one pinned seed produced. That
  // seed's board is a result of the refinement search, whose moves are decided by
  // per-candidate counts, so the board changes whenever the counting budget
  // changes; pinning hardness to one seed therefore pinned it to a budget, not to
  // the generator. The generator's own properties are asserted above.
});

describe('uniqueness is established, not assumed', () => {
  it('never accepts a board whose count did not finish', () => {
    // A zero-millisecond ceiling is the sharpest case: the count usually cannot
    // finish, and an unfinished count says nothing about the number of completions.
    // What this pins is the *outcome* — rejected, never accepted — because the
    // reason itself depends on whether the search got as far as the clock on a warm
    // JIT, and asserting `timeout` there would be a flaky assertion (it passed on
    // one run and reported `not-unique` on the next).
    for (const seed of [0, 1, 2]) {
      const attempt = tryGenerate(seed, { strategy: 'regions-first', countTimeoutMs: 0 });
      expect(attempt.ok).toBe(false);
      if (attempt.ok) continue;
      expect(['timeout', 'unsolvable', 'not-unique']).toContain(attempt.reason);
    }
  });

  it('can be asked for an ambiguous board instead, and then says so', () => {
    const attempt = tryGenerate(35, { strategy: 'stars-first', uniqueness: 'allow' });
    expect(attempt.ok).toBe(true);
    if (!attempt.ok) return;
    expect(attempt.puzzle.stats.unique).toBe(false);
    expect(attempt.puzzle.stats.completions).toBeGreaterThanOrEqual(2);
    // The planted placement is still legal; there is just more than one.
    expect(verifyCompletion(attempt.puzzle.def, attempt.puzzle.solution)).toBe(true);
  });

  it('reports why a batch gives up on candidates', () => {
    const result = generateUniquePuzzles(1, 0, { strategy: 'regions-first', maxAttempts: 300 });
    const rejected = Object.values(result.rejected).reduce((sum, n) => sum + n, 0);
    expect(result.attempts).toBeGreaterThan(0);
    expect(rejected).toBeGreaterThan(0);
    expect(Object.keys(result.rejected).sort()).toEqual(Object.keys(emptyRejections()).sort());
  }, 120_000);
});

describe('the produced boards survive the puzzle notation', () => {
  it('round-trips through parsePuzzleString, with the completion intact', () => {
    const attempt = tryGenerate(REFINED_SEED, {
    strategy: 'refine',
    refineMoves: REFINE_MOVES,
    countTimeoutMs: PINNED_COUNT_TIMEOUT_MS,
  });
    if (!attempt.ok) throw new Error('expected a board');
    const parsed = parsePuzzleString(toPuzzleString(attempt.puzzle, true));
    expect(parsed.def.regions).toEqual(attempt.puzzle.def.regions);
    expect(verifyCompletion(parsed.def, parsed)).toBe(true);
    const empty = createEmptyPuzzleState(parsed.def);
    expect(countSolutions(empty, { maxCount: 2, timeoutMs: 5000 }).count).toBe(1);
  }, 120_000);

  it('names the rule a broken completion breaks', () => {
    const attempt = tryGenerate(REFINED_SEED, {
    strategy: 'refine',
    refineMoves: REFINE_MOVES,
    countTimeoutMs: PINNED_COUNT_TIMEOUT_MS,
  });
    if (!attempt.ok) throw new Error('expected a board');
    const { def, solution } = attempt.puzzle;
    const cells = solution.cells.map((row) => [...row]);
    const stars: Array<[number, number]> = [];
    cells.forEach((row, r) => row.forEach((cell, c) => {
      if (cell === 'star') stars.push([r, c]);
    }));
    // Flip one star cell: whatever rule it now breaks, the verifier must reject.
    const [row, col] = stars[0];
    cells[row][col] = 'cross';
    const verdict = verifyCompletion(def, { def, cells });
    expect(verdict).not.toBe(true);
    expect(typeof verdict).toBe('string');
  }, 120_000);
});

/** The solver's own completion of a definition, for comparison. */
function solverCompletion(def: Parameters<typeof solvePuzzle>[0]): string[][] {
  const solved = solvePuzzle(def);
  if (!solved) throw new Error('expected a completion');
  return solved.cells;
}
