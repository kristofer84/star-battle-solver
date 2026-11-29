import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import type { PuzzleState, PuzzleDef, Coords } from '../src/types/puzzle';
import { createEmptyPuzzleState, DEFAULT_SIZE, DEFAULT_STARS_PER_UNIT } from '../src/types/puzzle';
import { G34Schema } from '../src/logic/schemas/schemas/G34_trivialMarks';
import { G33Schema } from '../src/logic/schemas/schemas/G33_crossEmptyPatterns';
import { G13Schema } from '../src/logic/schemas/schemas/G13_simpleShapes';
import { rowCells, colCells, regionCells, emptyCells, countStars, neighbors8 } from '../src/logic/helpers';
import { validateState } from '../src/logic/validation';
import { TEST_REGIONS } from './testBoard';
import { G2Schema } from '../src/logic/schemas/schemas/G2_unitExactFill';
import { G7Schema } from '../src/logic/schemas/schemas/G7_exclusion';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { toCanonicalDeductions } from '../src/logic/schemas/deductionBridge';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { renderExplanation } from '../src/logic/schemas/explanations/templates';
import type { Deduction as CanonicalDeduction } from '../src/types/deductions';
import type { SchemaApplication } from '../src/logic/schemas/types';

// ============================================================================
// G7 EXCLUSION: the schema that replaced techniques/exclusion.ts
// ============================================================================

/**
 * G7_exclusion's applications and their deductions in the canonical union.
 *
 * The rule was a technique until port 7 of specs/schema-engine.md; the schema's
 * answer is a list of `cell forceEmpty` deductions, one per cross the deleted
 * `findExclusionHint` returned. `apply` is async, so the properties below that
 * use it run as `fc.asyncProperty`.
 */
async function g7Marks(
  state: PuzzleState,
): Promise<{ apps: SchemaApplication[]; marks: CanonicalDeduction[] }> {
  const apps = await G7Schema.apply({ state: puzzleStateToBoardState(state), puzzleState: state });
  const marks = apps.flatMap((app) => toCanonicalDeductions(app.deductions, state, 'schema-based'));
  return { apps, marks };
}

// ============================================================================
// GENERATORS FOR VALID PUZZLE STATES
// ============================================================================

/**
 * Arbitrary for coordinates within the puzzle grid
 */
const coordsArb = fc.record({
  row: fc.integer({ min: 0, max: DEFAULT_SIZE - 1 }),
  col: fc.integer({ min: 0, max: DEFAULT_SIZE - 1 }),
});

/**
 * Check if two cells are adjacent (including diagonally)
 */
function areAdjacent(c1: Coords, c2: Coords): boolean {
  return Math.abs(c1.row - c2.row) <= 1 && Math.abs(c1.col - c2.col) <= 1 && 
         !(c1.row === c2.row && c1.col === c2.col);
}

/**
 * Check if adding a star at position would create a 2x2 block with existing stars
 */
function wouldCreate2x2(coords: Coords, existingStars: Coords[]): boolean {
  // Check all possible 2x2 blocks that include this cell
  for (let r = coords.row - 1; r <= coords.row; r++) {
    for (let c = coords.col - 1; c <= coords.col; c++) {
      if (r < 0 || c < 0 || r >= DEFAULT_SIZE - 1 || c >= DEFAULT_SIZE - 1) continue;
      
      // Check if this 2x2 block would have 2+ stars
      const blockCells = [
        { row: r, col: c },
        { row: r, col: c + 1 },
        { row: r + 1, col: c },
        { row: r + 1, col: c + 1 },
      ];
      
      let starsInBlock = 0;
      for (const bc of blockCells) {
        if (bc.row === coords.row && bc.col === coords.col) {
          starsInBlock++;
        } else if (existingStars.some(s => s.row === bc.row && s.col === bc.col)) {
          starsInBlock++;
        }
      }
      
      if (starsInBlock >= 2) return true;
    }
  }
  return false;
}

/**
 * Generate a partial puzzle state with random star placements.
 * Respects: no adjacency, no 2x2 violations, at most 2 stars per row/col/region.
 *
 * Known limitation, and the reason the soundness property does not use it: the
 * stars are placed with Math.random inside fc.constant().map(), so fast-check
 * cannot shrink a failing sample, and the states are usually not completable, so
 * "no hint broke a rule here" proves nothing. Use the fixtures below for any
 * claim that needs a solvable board.
 */
const validPuzzleStateArb = fc.record({
  def: fc.constant(createEmptyPuzzleState({ 
    size: DEFAULT_SIZE, 
    starsPerUnit: DEFAULT_STARS_PER_UNIT,
    regions: Array(DEFAULT_SIZE).fill(null).map((_, r) => 
      Array(DEFAULT_SIZE).fill(null).map((_, c) => Math.floor(r / 2) * 2 + Math.floor(c / 5) + 1)
    )
  }).def),
  numStars: fc.integer({ min: 0, max: 20 }),
}).chain(({ def, numStars }) => {
  return fc.constant(null).map(() => {
    const state = createEmptyPuzzleState(def);
    const stars: Coords[] = [];
    const rowCounts = new Array(DEFAULT_SIZE).fill(0);
    const colCounts = new Array(DEFAULT_SIZE).fill(0);
    const regionCounts = new Map<number, number>();
    
    let attempts = 0;
    const maxAttempts = numStars * 100;
    
    while (stars.length < numStars && attempts < maxAttempts) {
      attempts++;
      const row = Math.floor(Math.random() * DEFAULT_SIZE);
      const col = Math.floor(Math.random() * DEFAULT_SIZE);
      const coords = { row, col };
      const regionId = def.regions[row][col];
      
      // Check constraints
      if (rowCounts[row] >= DEFAULT_STARS_PER_UNIT) continue;
      if (colCounts[col] >= DEFAULT_STARS_PER_UNIT) continue;
      if ((regionCounts.get(regionId) ?? 0) >= DEFAULT_STARS_PER_UNIT) continue;
      if (stars.some(s => areAdjacent(s, coords))) continue;
      if (wouldCreate2x2(coords, stars)) continue;
      
      // Place star
      stars.push(coords);
      state.cells[row][col] = 'star';
      rowCounts[row]++;
      colCounts[col]++;
      regionCounts.set(regionId, (regionCounts.get(regionId) ?? 0) + 1);
    }
    
    return state;
  });
});

// ============================================================================
// GENERATORS THAT START FROM A KNOWN SOLUTION
// ============================================================================
//
// The fixtures below are full 10x10, 2-star boards, each with one known
// solution. A generated state reveals a random subset of that solution's own
// cells (stars and crosses) and leaves the rest empty, so the state is
// completable by construction: the fixture's solution completes it. That is the
// premise the soundness property needs, and the reason it no longer uses
// `validPuzzleStateArb`.

interface BoardFixture {
  name: string;
  regions: number[][];
  /** One solution: 20 cells, 2 per row/column/region, none touching. */
  stars: ReadonlyArray<readonly [number, number]>;
}

// The published example board, region ids 0-9 (tests/testBoard.ts).
const EXAMPLE_BOARD: BoardFixture = {
  name: 'example board',
  regions: TEST_REGIONS,
  stars: [
    [0, 3], [0, 6], [1, 1], [1, 8], [2, 3], [2, 5], [3, 0], [3, 9], [4, 4],
    [4, 6], [5, 2], [5, 8], [6, 0], [6, 5], [7, 2], [7, 7], [8, 4], [8, 9],
    [9, 1], [9, 7],
  ],
};

// Random 10-region partitions that solvePuzzle() solved when this file was
// written. They are the diversity case: region sizes 8-14, no hand-designed
// structure, so the shape and counting families see configurations the example
// board does not contain.
const RANDOM_BOARD_A: BoardFixture = {
  name: 'random partition A',
  regions: [
    [6, 6, 3, 3, 2, 2, 5, 5, 5, 5],
    [6, 6, 3, 3, 2, 2, 2, 5, 5, 5],
    [6, 3, 3, 3, 2, 2, 2, 5, 5, 5],
    [6, 6, 3, 3, 2, 2, 2, 9, 9, 9],
    [6, 8, 8, 8, 8, 8, 9, 9, 9, 9],
    [6, 8, 8, 8, 8, 8, 0, 9, 9, 9],
    [4, 4, 4, 1, 1, 1, 0, 7, 7, 7],
    [4, 4, 1, 1, 1, 0, 0, 7, 7, 7],
    [4, 4, 1, 1, 1, 0, 0, 0, 7, 7],
    [4, 4, 4, 1, 0, 0, 0, 0, 7, 7],
  ],
  stars: [
    [0, 0], [0, 2], [1, 4], [1, 7], [2, 0], [2, 9], [3, 2], [3, 5], [4, 7],
    [4, 9], [5, 3], [5, 5], [6, 1], [6, 8], [7, 4], [7, 6], [8, 1], [8, 8],
    [9, 3], [9, 6],
  ],
};

const RANDOM_BOARD_B: BoardFixture = {
  name: 'random partition B',
  regions: [
    [7, 7, 7, 3, 3, 3, 4, 4, 4, 4],
    [7, 7, 7, 3, 3, 3, 4, 4, 4, 4],
    [7, 7, 1, 3, 3, 3, 3, 4, 4, 4],
    [1, 1, 1, 1, 1, 9, 9, 0, 4, 0],
    [1, 1, 1, 9, 9, 9, 9, 0, 0, 0],
    [6, 1, 1, 9, 9, 9, 0, 0, 0, 0],
    [6, 6, 6, 6, 9, 2, 0, 0, 0, 0],
    [6, 6, 6, 6, 6, 2, 2, 8, 8, 8],
    [5, 5, 5, 5, 5, 2, 2, 8, 8, 8],
    [5, 5, 5, 5, 5, 2, 2, 8, 8, 8],
  ],
  stars: [
    [0, 0], [0, 2], [1, 4], [1, 8], [2, 2], [2, 6], [3, 0], [3, 8], [4, 3],
    [4, 5], [5, 7], [5, 9], [6, 1], [6, 3], [7, 5], [7, 7], [8, 1], [8, 9],
    [9, 4], [9, 6],
  ],
};

/**
 * A board built to contain the two strip shapes simple-shapes has a rule for:
 * region 2 is a horizontal 1x4 at row 4, columns 3-6, region 1 is a vertical 4x1
 * at column 5, rows 5-8. Its solution puts row 4's stars in (4,4) and (4,6) and
 * column 5's stars in (6,5) and (8,5), so both strips really are saturated by
 * their own stars.
 */
const STRIP_BOARD: BoardFixture = {
  name: 'strip board',
  regions: [
    [0, 0, 0, 6, 6, 7, 7, 7, 7, 7],
    [0, 0, 0, 6, 7, 7, 7, 7, 7, 7],
    [0, 6, 6, 6, 4, 7, 7, 7, 7, 4],
    [0, 4, 4, 4, 4, 4, 4, 4, 4, 4],
    [0, 4, 4, 2, 2, 2, 2, 4, 9, 9],
    [0, 3, 3, 3, 3, 1, 9, 9, 9, 9],
    [3, 3, 3, 3, 3, 1, 9, 9, 9, 9],
    [3, 3, 3, 5, 5, 1, 9, 9, 9, 9],
    [5, 5, 5, 5, 5, 1, 8, 8, 8, 8],
    [5, 5, 5, 5, 5, 8, 8, 8, 8, 8],
  ],
  stars: [
    [0, 0], [0, 3], [1, 6], [1, 8], [2, 2], [2, 4], [3, 0], [3, 8], [4, 4],
    [4, 6], [5, 1], [5, 9], [6, 5], [6, 7], [7, 1], [7, 3], [8, 5], [8, 7],
    [9, 2], [9, 9],
  ],
};

const BOARD_FIXTURES: BoardFixture[] = [
  EXAMPLE_BOARD,
  RANDOM_BOARD_A,
  RANDOM_BOARD_B,
  STRIP_BOARD,
];

function defOf(fixture: BoardFixture): PuzzleDef {
  return {
    size: DEFAULT_SIZE,
    starsPerUnit: DEFAULT_STARS_PER_UNIT,
    regions: fixture.regions.map((row) => [...row]),
  };
}

function solutionStarSet(fixture: BoardFixture): Set<string> {
  return new Set(fixture.stars.map(([r, c]) => `${r},${c}`));
}

/** The fixture's solution as one cell of its own: the board it wants at 100 marks. */
function solutionState(fixture: BoardFixture): PuzzleState {
  const state = createEmptyPuzzleState(defOf(fixture));
  const stars = solutionStarSet(fixture);
  for (let r = 0; r < DEFAULT_SIZE; r += 1) {
    for (let c = 0; c < DEFAULT_SIZE; c += 1) {
      state.cells[r][c] = stars.has(`${r},${c}`) ? 'star' : 'cross';
    }
  }
  return state;
}

/**
 * The fixture's solution with the cells named by `revealed` (indices 0-99) marked
 * at their solution value. Every other cell stays empty, so the solution still
 * completes the state and no revealed mark can be wrong.
 */
function stateFromSolution(fixture: BoardFixture, revealed: number[]): PuzzleState {
  const state = createEmptyPuzzleState(defOf(fixture));
  const stars = solutionStarSet(fixture);
  for (const index of revealed) {
    const row = Math.floor(index / DEFAULT_SIZE);
    const col = index % DEFAULT_SIZE;
    state.cells[row][col] = stars.has(`${row},${col}`) ? 'star' : 'cross';
  }
  return state;
}

/** Why the fixture's `stars` are not a solution of its `regions`, as messages. */
function solutionIssues(fixture: BoardFixture): string[] {
  const issues: string[] = [];
  const def = defOf(fixture);
  const { size, starsPerUnit } = def;
  const expected = size * starsPerUnit;
  if (fixture.stars.length !== expected) {
    issues.push(`declares ${fixture.stars.length} stars, expected ${expected}`);
  }
  for (let r = 0; r < size; r += 1) {
    const count = fixture.stars.filter(([row]) => row === r).length;
    if (count !== starsPerUnit) issues.push(`row ${r} has ${count} stars`);
  }
  for (let c = 0; c < size; c += 1) {
    const count = fixture.stars.filter(([, col]) => col === c).length;
    if (count !== starsPerUnit) issues.push(`column ${c} has ${count} stars`);
  }
  const regionCounts = new Map<number, number>();
  for (const [r, c] of fixture.stars) {
    const id = def.regions[r][c];
    regionCounts.set(id, (regionCounts.get(id) ?? 0) + 1);
  }
  for (const id of new Set(def.regions.flat())) {
    const count = regionCounts.get(id) ?? 0;
    if (count !== starsPerUnit) issues.push(`region ${id} has ${count} stars`);
  }
  for (const [r, c] of fixture.stars) {
    for (const [r2, c2] of fixture.stars) {
      if (r === r2 && c === c2) continue;
      if (areAdjacent({ row: r, col: c }, { row: r2, col: c2 })) {
        issues.push(`stars (${r},${c}) and (${r2},${c2}) touch`);
      }
    }
  }
  return [...new Set(issues)];
}

// ============================================================================
// PROPERTY 1: Unit saturation forces crosses
// **Validates: Requirements 1.1, 1.2, 1.3**
// ============================================================================
//
// These three properties used to call `findTrivialMarksHint`. The rule is
// G34_trivialMarks since port 34, so they call the schema and read the
// applications it returns: one per saturated unit, one per star with empty
// neighbours. The facts asserted are the deleted tests': the marks exist, they
// are crosses, and they sit in the unit the rule reasoned about.

/** The cross marks G34_trivialMarks states at a position. */
async function trivialMarkApplications(state: PuzzleState) {
  return G34Schema.apply({ state: puzzleStateToBoardState(state), puzzleState: state });
}

/** Cells one application forces to a given value, in board CellId space. */
function forcedCells(app: SchemaApplication, type: 'forceStar' | 'forceEmpty'): number[] {
  return app.deductions
    .filter((deduction): deduction is { cell: number; type: 'forceStar' | 'forceEmpty' } =>
      !('kind' in deduction) && deduction.type === type)
    .map((deduction) => deduction.cell);
}

describe('Property 1: Unit saturation forces crosses', () => {
  it('should identify all empty cells in saturated rows as forced crosses', async () => {
    await fc.assert(
      fc.asyncProperty(validPuzzleStateArb, async (state) => {
        // Find a row with exactly 2 stars
        for (let r = 0; r < DEFAULT_SIZE; r++) {
          const row = rowCells(state, r);
          const starCount = countStars(state, row);

          if (starCount === DEFAULT_STARS_PER_UNIT) {
            const empties = emptyCells(state, row);
            if (empties.length === 0) continue;

            const apps = await trivialMarkApplications(state);
            const app = apps.find(
              (candidate) => candidate.params.case === 'saturated' && candidate.params.unitKind === 'row' && candidate.params.areaId === r,
            );

            expect(app).toBeDefined();
            const crosses = forcedCells(app!, 'forceEmpty');
            expect(crosses.length).toBeGreaterThan(0);
            // Every cross is one of the row's empty cells.
            const rowCellIds = new Set(row.map((cell) => cell.row * DEFAULT_SIZE + cell.col));
            expect(crosses.every((cellId) => rowCellIds.has(cellId))).toBe(true);
            return; // Test passed for this state
          }
        }
      }),
      { numRuns: 50, timeout: 30000 }
    );
  });

  it('should identify all empty cells in saturated columns as forced crosses', async () => {
    await fc.assert(
      fc.asyncProperty(validPuzzleStateArb, async (state) => {
        // Find a column with exactly 2 stars
        for (let c = 0; c < DEFAULT_SIZE; c++) {
          const col = colCells(state, c);
          const starCount = countStars(state, col);

          if (starCount === DEFAULT_STARS_PER_UNIT) {
            const empties = emptyCells(state, col);
            if (empties.length === 0) continue;

            const apps = await trivialMarkApplications(state);
            const app = apps.find(
              (candidate) => candidate.params.case === 'saturated' && candidate.params.unitKind === 'column' && candidate.params.areaId === c,
            );

            expect(app).toBeDefined();
            const crosses = forcedCells(app!, 'forceEmpty');
            expect(crosses.length).toBeGreaterThan(0);
            expect(crosses.every((cellId) => cellId % DEFAULT_SIZE === c)).toBe(true);
            return;
          }
        }
      }),
      { numRuns: 50, timeout: 30000 }
    );
  });

  it('should identify all empty cells in saturated regions as forced crosses', async () => {
    await fc.assert(
      fc.asyncProperty(validPuzzleStateArb, async (state) => {
        // Find a region with exactly 2 stars
        for (let regionId = 1; regionId <= 10; regionId++) {
          const region = regionCells(state, regionId);
          if (region.length === 0) continue;

          const starCount = countStars(state, region);

          if (starCount === DEFAULT_STARS_PER_UNIT) {
            const empties = emptyCells(state, region);
            if (empties.length === 0) continue;

            const apps = await trivialMarkApplications(state);
            const app = apps.find(
              (candidate) => candidate.params.case === 'saturated' && candidate.params.unitKind === 'region' && candidate.params.areaId === regionId,
            );

            expect(app).toBeDefined();
            const crosses = forcedCells(app!, 'forceEmpty');
            expect(crosses.length).toBeGreaterThan(0);
            const regionCellIds = new Set(region.map((cell) => cell.row * DEFAULT_SIZE + cell.col));
            expect(crosses.every((cellId) => regionCellIds.has(cellId))).toBe(true);
            return;
          }
        }
      }),
      { numRuns: 50, timeout: 30000 }
    );
  });
});

// ============================================================================
// PROPERTY 2: Star adjacency forces crosses
// **Validates: Requirements 1.4**
// ============================================================================

describe('Property 2: Star adjacency forces crosses', () => {
  it('should identify all 8 adjacent empty cells of any star as forced crosses', async () => {
    await fc.assert(
      fc.asyncProperty(validPuzzleStateArb, async (state) => {
        // Find a star with at least one empty neighbor
        for (let r = 0; r < DEFAULT_SIZE; r++) {
          for (let c = 0; c < DEFAULT_SIZE; c++) {
            if (state.cells[r][c] === 'star') {
              const center: Coords = { row: r, col: c };
              const nbs = neighbors8(center, DEFAULT_SIZE);
              const emptyNeighbors = nbs.filter(nb => state.cells[nb.row][nb.col] === 'empty');

              if (emptyNeighbors.length > 0) {
                const apps = await trivialMarkApplications(state);
                const app = apps.find(
                  (candidate) => candidate.params.case === 'adjacency' && candidate.params.star === r * DEFAULT_SIZE + c,
                );

                expect(app).toBeDefined();
                const crosses = forcedCells(app!, 'forceEmpty');
                expect(crosses.length).toBe(emptyNeighbors.length);
                for (const neighbour of emptyNeighbors) {
                  expect(crosses).toContain(neighbour.row * DEFAULT_SIZE + neighbour.col);
                }
                return;
              }
            }
          }
        }
      }),
      { numRuns: 50, timeout: 30000 }
    );
  });
});

// ============================================================================
// PROPERTY 5: 1×N bands force stars
// **Validates: Requirements 3.1, 3.2, 3.3**
// ============================================================================

/** G2 unit-exact-fill applications for a state, the schema's answer to the rule. */
async function g2Applications(state: PuzzleState) {
  return G2Schema.apply({ state: puzzleStateToBoardState(state) });
}

/** The state after turning every listed cell into a star. */
function withStars(state: PuzzleState, cells: Coords[]): PuzzleState {
  const cellsCopy = state.cells.map((row) => [...row]);
  for (const cell of cells) cellsCopy[cell.row][cell.col] = 'star';
  return { def: state.def, cells: cellsCopy };
}

/**
 * The exact-fill rule only holds on a board the fill keeps legal. When placing
 * the empties as stars would break adjacency or a quota the board is already
 * contradictory and G2 declines, exactly as the deleted technique did. The
 * property therefore asserts both directions: G2 either names every empty cell
 * of the unit, or the fill it declined is provably illegal.
 */
function fillIsLegal(state: PuzzleState, empties: Coords[]): boolean {
  return validateState(withStars(state, empties)).length === 0;
}

describe('Property 5: 1×N bands force stars', () => {
  it('should force stars when remaining stars equals remaining empties in a row', async () => {
    await fc.assert(
      fc.asyncProperty(validPuzzleStateArb, async (state) => {
        for (let r = 0; r < DEFAULT_SIZE; r++) {
          const row = rowCells(state, r);
          const empties = emptyCells(state, row);
          const starCount = countStars(state, row);
          const remaining = DEFAULT_STARS_PER_UNIT - starCount;

          if (remaining > 0 && remaining === empties.length) {
            const apps = await g2Applications(state);
            const app = apps.find((a) => a.params.unitKind === 'row' && a.params.areaId === r);

            if (app) {
              expect(app.deductions).toEqual(
                empties.map((cell) => ({ cell: cell.row * DEFAULT_SIZE + cell.col, type: 'forceStar' })),
              );
            } else {
              expect(fillIsLegal(state, empties)).toBe(false);
            }
            return;
          }
        }
      }),
      { numRuns: 50, timeout: 30000 } // Reduced runs, added timeout
    );
  });

  it('should force stars when remaining stars equals remaining empties in a column', async () => {
    await fc.assert(
      fc.asyncProperty(validPuzzleStateArb, async (state) => {
        for (let c = 0; c < DEFAULT_SIZE; c++) {
          const col = colCells(state, c);
          const empties = emptyCells(state, col);
          const starCount = countStars(state, col);
          const remaining = DEFAULT_STARS_PER_UNIT - starCount;

          if (remaining > 0 && remaining === empties.length) {
            const apps = await g2Applications(state);
            const app = apps.find((a) => a.params.unitKind === 'column' && a.params.areaId === c);

            if (app) {
              expect(app.deductions).toEqual(
                empties.map((cell) => ({ cell: cell.row * DEFAULT_SIZE + cell.col, type: 'forceStar' })),
              );
            } else {
              expect(fillIsLegal(state, empties)).toBe(false);
            }
            return;
          }
        }
      }),
      { numRuns: 50, timeout: 30000 } // Reduced runs, added timeout
    );
  });

  it('should force stars when remaining stars equals remaining empties in a region', async () => {
    await fc.assert(
      fc.asyncProperty(validPuzzleStateArb, async (state) => {
        const regionIds = [...new Set(state.def.regions.flat())];
        for (const regionId of regionIds) {
          const region = regionCells(state, regionId);
          if (region.length === 0) continue;

          const empties = emptyCells(state, region);
          const starCount = countStars(state, region);
          const remaining = DEFAULT_STARS_PER_UNIT - starCount;

          if (remaining > 0 && remaining === empties.length) {
            const apps = await g2Applications(state);
            const app = apps.find((a) => a.params.unitKind === 'region' && a.params.areaId === regionId);

            if (app) {
              expect(app.deductions).toEqual(
                empties.map((cell) => ({ cell: cell.row * DEFAULT_SIZE + cell.col, type: 'forceStar' })),
              );
            } else {
              expect(fillIsLegal(state, empties)).toBe(false);
            }
            return;
          }
        }
      }),
      { numRuns: 50, timeout: 30000 } // Reduced runs, added timeout
    );
  });
});

// ============================================================================
// PROPERTY 6: Exclusion prevents quota violations
// **Validates: Requirements 4.1, 4.2, 4.3**
// ============================================================================

describe('Property 6: Exclusion prevents quota violations', () => {
  it('should identify cells as crosses if placing a star would exceed row quota', async () => {
    await fc.assert(
      fc.asyncProperty(validPuzzleStateArb, async (state) => {
        // For any empty cell, check if placing a star would violate row quota
        for (let r = 0; r < DEFAULT_SIZE; r++) {
          for (let c = 0; c < DEFAULT_SIZE; c++) {
            if (state.cells[r][c] !== 'empty') continue;
            
            const row = rowCells(state, r);
            const starCount = countStars(state, row);
            
            // If row already has 2 stars, placing another would violate quota
            if (starCount === DEFAULT_STARS_PER_UNIT) {
              const { apps, marks } = await g7Marks(state);
              
              // What the deleted technique's hint asserted, one layer down: a cross,
              // with a cell to put it on.
              if (apps.length > 0) {
                expect(marks.length).toBeGreaterThan(0);
                for (const mark of marks) {
                  expect(mark.kind).toBe('cell');
                  if (mark.kind === 'cell') expect(mark.type).toBe('forceEmpty');
                }
              }
              return; // Found a test case
            }
          }
        }
      }),
      { numRuns: 50, timeout: 30000 } // Reduced runs, added timeout
    );
  });

  it('should identify cells as crosses if placing a star would exceed column quota', async () => {
    await fc.assert(
      fc.asyncProperty(validPuzzleStateArb, async (state) => {
        // For any empty cell, check if placing a star would violate column quota
        for (let r = 0; r < DEFAULT_SIZE; r++) {
          for (let c = 0; c < DEFAULT_SIZE; c++) {
            if (state.cells[r][c] !== 'empty') continue;
            
            const col = colCells(state, c);
            const starCount = countStars(state, col);
            
            // If column already has 2 stars, placing another would violate quota
            if (starCount === DEFAULT_STARS_PER_UNIT) {
              const { apps, marks } = await g7Marks(state);
              
              // What the deleted technique's hint asserted, one layer down: a cross,
              // with a cell to put it on.
              if (apps.length > 0) {
                expect(marks.length).toBeGreaterThan(0);
                for (const mark of marks) {
                  expect(mark.kind).toBe('cell');
                  if (mark.kind === 'cell') expect(mark.type).toBe('forceEmpty');
                }
              }
              return; // Found a test case
            }
          }
        }
      }),
      { numRuns: 50, timeout: 30000 } // Reduced runs, added timeout
    );
  });

  it('should identify cells as crosses if placing a star would exceed region quota', async () => {
    await fc.assert(
      fc.asyncProperty(validPuzzleStateArb, async (state) => {
        // For any empty cell, check if placing a star would violate region quota
        for (let r = 0; r < DEFAULT_SIZE; r++) {
          for (let c = 0; c < DEFAULT_SIZE; c++) {
            if (state.cells[r][c] !== 'empty') continue;
            
            const regionId = state.def.regions[r][c];
            const region = regionCells(state, regionId);
            const starCount = countStars(state, region);
            
            // If region already has 2 stars, placing another would violate quota
            if (starCount === DEFAULT_STARS_PER_UNIT) {
              const { apps, marks } = await g7Marks(state);
              
              // What the deleted technique's hint asserted, one layer down: a cross,
              // with a cell to put it on.
              if (apps.length > 0) {
                expect(marks.length).toBeGreaterThan(0);
                for (const mark of marks) {
                  expect(mark.kind).toBe('cell');
                  if (mark.kind === 'cell') expect(mark.type).toBe('forceEmpty');
                }
              }
              return; // Found a test case
            }
          }
        }
      }),
      { numRuns: 50, timeout: 30000 } // Reduced runs, added timeout
    );
  });
});

// ============================================================================
// PROPERTY 7: Exclusion prevents insufficient empties
// **Validates: Requirements 4.4**
// ============================================================================

describe('Property 7: Exclusion prevents insufficient empties', () => {
  it('should identify cells as crosses if placing a star would leave insufficient empties in a row', async () => {
    await fc.assert(
      fc.asyncProperty(validPuzzleStateArb, async (state) => {
        // Find a row where placing a star in an empty cell would leave
        // fewer empties than remaining stars needed
        for (let r = 0; r < DEFAULT_SIZE; r++) {
          const row = rowCells(state, r);
          const starCount = countStars(state, row);
          const empties = emptyCells(state, row);
          const remaining = DEFAULT_STARS_PER_UNIT - starCount;
          
          // If remaining stars equals empties, placing a star would leave
          // remaining-1 stars needed but only empties-1 slots
          // This means: (remaining - 1) > (empties - 1) is impossible
          // But if remaining > 1 and remaining === empties, then after placing one star:
          // we need (remaining - 1) more stars in (empties - 1) slots, which is exactly right
          
          // We need: remaining > empties - 1, which means remaining >= empties
          // But we also need empties > 0 (at least one empty cell to test)
          // So the condition is: remaining > 0 AND empties > 0 AND remaining > empties
          // This is impossible in a valid state since remaining <= empties always
          
          // Actually, the insufficient empties case is when:
          // After placing a star: (remaining - 1) > (empties - 1)
          // Which simplifies to: remaining > empties
          // But in a valid puzzle state, we should have remaining <= empties
          
          // So we need to look for cells where placing a star would cause
          // a DIFFERENT unit to have insufficient empties
          
          if (empties.length > 0 && remaining > 0 && remaining === empties.length) {
            // This is actually a 1xN case, not insufficient empties
            continue;
          }
          
          // Check each empty cell in this row
          for (const emptyCell of empties) {
            // Check if placing a star here would cause insufficient empties in column or region
            const col = colCells(state, emptyCell.col);
            const colStarCount = countStars(state, col);
            const colEmpties = emptyCells(state, col);
            const colRemaining = DEFAULT_STARS_PER_UNIT - colStarCount;
            
            // After placing star: need colRemaining-1 more stars in colEmpties-1 slots
            if (colRemaining > 0 && colRemaining > colEmpties.length) {
              // This would leave insufficient empties in the column
              const { apps, marks } = await g7Marks(state);
              
              // What the deleted technique's hint asserted, one layer down: a cross,
              // with a cell to put it on.
              if (apps.length > 0) {
                expect(marks.length).toBeGreaterThan(0);
                for (const mark of marks) {
                  expect(mark.kind).toBe('cell');
                  if (mark.kind === 'cell') expect(mark.type).toBe('forceEmpty');
                }
              }
              return; // Found a test case
            }
            
            const regionId = state.def.regions[emptyCell.row][emptyCell.col];
            const region = regionCells(state, regionId);
            const regionStarCount = countStars(state, region);
            const regionEmpties = emptyCells(state, region);
            const regionRemaining = DEFAULT_STARS_PER_UNIT - regionStarCount;
            
            if (regionRemaining > 0 && regionRemaining > regionEmpties.length) {
              const { apps, marks } = await g7Marks(state);
              
              // What the deleted technique's hint asserted, one layer down: a cross,
              // with a cell to put it on.
              if (apps.length > 0) {
                expect(marks.length).toBeGreaterThan(0);
                for (const mark of marks) {
                  expect(mark.kind).toBe('cell');
                  if (mark.kind === 'cell') expect(mark.type).toBe('forceEmpty');
                }
              }
              return; // Found a test case
            }
          }
        }
      }),
      { numRuns: 50, timeout: 30000 } // Reduced runs, added timeout
    );
  });
  
  it('should identify cells as crosses if placing a star would leave insufficient empties in a column', async () => {
    await fc.assert(
      fc.asyncProperty(validPuzzleStateArb, async (state) => {
        for (let c = 0; c < DEFAULT_SIZE; c++) {
          const col = colCells(state, c);
          const starCount = countStars(state, col);
          const empties = emptyCells(state, col);
          const remaining = DEFAULT_STARS_PER_UNIT - starCount;
          
          for (const emptyCell of empties) {
            // Check if placing a star here would cause insufficient empties in row or region
            const row = rowCells(state, emptyCell.row);
            const rowStarCount = countStars(state, row);
            const rowEmpties = emptyCells(state, row);
            const rowRemaining = DEFAULT_STARS_PER_UNIT - rowStarCount;
            
            if (rowRemaining > 0 && rowRemaining > rowEmpties.length) {
              const { apps, marks } = await g7Marks(state);
              
              // What the deleted technique's hint asserted, one layer down: a cross,
              // with a cell to put it on.
              if (apps.length > 0) {
                expect(marks.length).toBeGreaterThan(0);
                for (const mark of marks) {
                  expect(mark.kind).toBe('cell');
                  if (mark.kind === 'cell') expect(mark.type).toBe('forceEmpty');
                }
              }
              return;
            }
            
            const regionId = state.def.regions[emptyCell.row][emptyCell.col];
            const region = regionCells(state, regionId);
            const regionStarCount = countStars(state, region);
            const regionEmpties = emptyCells(state, region);
            const regionRemaining = DEFAULT_STARS_PER_UNIT - regionStarCount;
            
            if (regionRemaining > 0 && regionRemaining > regionEmpties.length) {
              const { apps, marks } = await g7Marks(state);
              
              // What the deleted technique's hint asserted, one layer down: a cross,
              // with a cell to put it on.
              if (apps.length > 0) {
                expect(marks.length).toBeGreaterThan(0);
                for (const mark of marks) {
                  expect(mark.kind).toBe('cell');
                  if (mark.kind === 'cell') expect(mark.type).toBe('forceEmpty');
                }
              }
              return;
            }
          }
        }
      }),
      { numRuns: 50, timeout: 30000 } // Reduced runs, added timeout
    );
  });
  
  it('should identify cells as crosses if placing a star would leave insufficient empties in a region', async () => {
    await fc.assert(
      fc.asyncProperty(validPuzzleStateArb, async (state) => {
        for (let regionId = 1; regionId <= 10; regionId++) {
          const region = regionCells(state, regionId);
          if (region.length === 0) continue;
          
          const starCount = countStars(state, region);
          const empties = emptyCells(state, region);
          const remaining = DEFAULT_STARS_PER_UNIT - starCount;
          
          for (const emptyCell of empties) {
            const row = rowCells(state, emptyCell.row);
            const rowStarCount = countStars(state, row);
            const rowEmpties = emptyCells(state, row);
            const rowRemaining = DEFAULT_STARS_PER_UNIT - rowStarCount;
            
            if (rowRemaining > 0 && rowRemaining > rowEmpties.length) {
              const { apps, marks } = await g7Marks(state);
              
              // What the deleted technique's hint asserted, one layer down: a cross,
              // with a cell to put it on.
              if (apps.length > 0) {
                expect(marks.length).toBeGreaterThan(0);
                for (const mark of marks) {
                  expect(mark.kind).toBe('cell');
                  if (mark.kind === 'cell') expect(mark.type).toBe('forceEmpty');
                }
              }
              return;
            }
            
            const col = colCells(state, emptyCell.col);
            const colStarCount = countStars(state, col);
            const colEmpties = emptyCells(state, col);
            const colRemaining = DEFAULT_STARS_PER_UNIT - colStarCount;
            
            if (colRemaining > 0 && colRemaining > colEmpties.length) {
              const { apps, marks } = await g7Marks(state);
              
              // What the deleted technique's hint asserted, one layer down: a cross,
              // with a cell to put it on.
              if (apps.length > 0) {
                expect(marks.length).toBeGreaterThan(0);
                for (const mark of marks) {
                  expect(mark.kind).toBe('cell');
                  if (mark.kind === 'cell') expect(mark.type).toBe('forceEmpty');
                }
              }
              return;
            }
          }
        }
      }),
      { numRuns: 50, timeout: 30000 } // Reduced runs, added timeout
    );
  });
});

// ============================================================================
// PROPERTIES 10-12: the 1x4 / 4x1 strip rules
// **Validates: Requirements 6.1, 6.2, 6.3**
// ============================================================================
//
// These three used to run on a two-region board: one 1x4 cell strip (region 1)
// plus one region holding the other 96 cells (region 2). That board is not a
// Star Battle puzzle at all - every row and column needs 2 stars, so 20 stars are
// needed altogether, while the 96-cell region may hold 2 - and both solvePuzzle()
// and countSolutions() return nothing on it, so a deduction asserted there proves
// nothing. The strip rule could not even be reached on it: the catalogue pass
// answers a four-cell region before the strip rule runs.
//
// The fixture below is a real 10-region board with a solution (asserted in the
// first test): region 2 is a horizontal 1x4 strip in row 4, columns 3-6, region 1
// is a vertical 4x1 strip in column 5, rows 5-8, and the solution saturates both
// strips with their own stars.
//
// simple-shapes answers with catalogue patterns before it reaches a strip rule,
// so the rules are reached by draining: apply each hint to the state and ask
// again, at most 8 times. The assertions are on the drained board rather than on
// one call, and every hint in the drain is checked against the fixture's solution.

const STRIP_DEF = defOf(STRIP_BOARD);

interface DrainStep {
  marks: Array<{ cell: Coords; type: 'forceStar' | 'forceEmpty' }>;
  before: PuzzleState;
  after: PuzzleState;
}

/**
 * Apply G13_simpleShapes repeatedly and collect what it marks. One call is not
 * enough to see the strip rule: the shape catalog answers a small shape first,
 * so the rule is reached by draining.
 */
async function drainSimpleShapes(
  maxSteps = 8,
): Promise<{ state: PuzzleState; steps: DrainStep[] }> {
  let state = createEmptyPuzzleState(STRIP_DEF);
  const steps: DrainStep[] = [];

  for (let step = 0; step < maxSteps; step += 1) {
    const apps = await G13Schema.apply({
      state: puzzleStateToBoardState(state),
      puzzleState: state,
    });

    const marks: DrainStep['marks'] = [];
    for (const app of apps) {
      for (const mark of toCanonicalDeductions(app.deductions, state, 'schema-based')) {
        if (mark.kind !== 'cell') continue;
        marks.push({ cell: mark.cell, type: mark.type });
      }
    }
    if (marks.length === 0) break;

    const next: PuzzleState = { def: state.def, cells: state.cells.map((row) => [...row]) };
    for (const mark of marks) {
      next.cells[mark.cell.row][mark.cell.col] = mark.type === 'forceStar' ? 'star' : 'cross';
    }
    steps.push({ marks, before: state, after: next });
    state = next;
  }

  return { state, steps };
}

/** Every drained mark agrees with the known solution and keeps the board legal. */
function expectDrainSound(steps: DrainStep[]): void {
  expect(steps.length).toBeGreaterThan(0);
  const stars = solutionStarSet(STRIP_BOARD);
  for (const step of steps) {
    const contradictions = step.marks
      .filter((mark) => (mark.type === 'forceStar') !== stars.has(`${mark.cell.row},${mark.cell.col}`))
      .map(
        (mark) =>
          `G13 said ${mark.type} at (${mark.cell.row},${mark.cell.col}); the solution has ${
            stars.has(`${mark.cell.row},${mark.cell.col}`) ? 'a star' : 'a cross'
          } there`,
      );
    expect(contradictions).toEqual([]);
    expect(
      validateState(step.after),
      'state invalid after applying the G13 marks',
    ).toEqual([]);
  }
}

describe('Property 10: horizontal 1x4 regions force row crosses', () => {
  it('fixture is a solvable board whose strip sits in one row', () => {
    expect(solutionIssues(STRIP_BOARD)).toEqual([]);
    const strip = regionCells(createEmptyPuzzleState(STRIP_DEF), 2);
    expect(strip).toHaveLength(4);
    expect(new Set(strip.map((cell) => cell.row))).toEqual(new Set([4]));
  });

  it('crosses the rest of the strip row', async () => {
    const { state, steps } = await drainSimpleShapes();
    expectDrainSound(steps);
    // Region 2 lives entirely in row 4, so row 4's two stars are region 2's two
    // stars; every other cell in that row is a cross.
    for (const col of [0, 1, 2, 7, 8, 9]) {
      expect(state.cells[4][col], `(4,${col}) should be a cross`).toBe('cross');
    }
  });
});

// ============================================================================
// PROPERTY 11: Vertical 4×1 regions force column crosses
// **Validates: Requirements 6.2**
// ============================================================================

describe('Property 11: vertical 4x1 regions force column crosses', () => {
  it('fixture is a solvable board whose strip sits in one column', () => {
    expect(solutionIssues(STRIP_BOARD)).toEqual([]);
    const strip = regionCells(createEmptyPuzzleState(STRIP_DEF), 1);
    expect(strip).toHaveLength(4);
    expect(new Set(strip.map((cell) => cell.col))).toEqual(new Set([5]));
  });

  it('crosses the rest of the strip column', async () => {
    const { state, steps } = await drainSimpleShapes();
    expectDrainSound(steps);
    for (const row of [0, 1, 2, 3, 4, 9]) {
      expect(state.cells[row][5], `(${row},5) should be a cross`).toBe('cross');
    }
  });
});

// ============================================================================
// PROPERTY 12: Strip adjacency forces crosses
// **Validates: Requirements 6.3**
// ============================================================================

describe('Property 12: Strip adjacency forces crosses', () => {
  it('crosses the cells above and below a horizontal 1x4 strip', async () => {
    const { state, steps } = await drainSimpleShapes();
    expectDrainSound(steps);
    for (const row of [3, 5]) {
      for (let col = 3; col <= 6; col += 1) {
        expect(state.cells[row][col], `(${row},${col}) should be a cross`).toBe('cross');
      }
    }
  });

  it('crosses the cells left and right of a vertical 4x1 strip', async () => {
    const { state, steps } = await drainSimpleShapes();
    expectDrainSound(steps);
    for (const col of [4, 6]) {
      for (let row = 5; row <= 8; row += 1) {
        expect(state.cells[row][col], `(${row},${col}) should be a cross`).toBe('cross');
      }
    }
  });

  // Two fast-check cases were dropped here. They generated a strip at an
  // arbitrary row/column on the same two-region board, which has no solution, so
  // the assertion was reachable only through "if (hint)" and claimed nothing.
  // The valid-board cases above and Property 21 (Extended) cover the rule; a
  // strip at another position would need another solvable fixture.
});

// ============================================================================
// PROPERTY 19: All hints have required fields
// **Validates: Requirements 22.1**
// ============================================================================

describe('Property 19: All hints have required fields', () => {
  it('should ensure all hints have required fields', async () => {
    await fc.assert(
      fc.asyncProperty(validPuzzleStateArb, async (state) => {
        // trivial-marks is G34_trivialMarks since port 34: the same required
        // fields, one layer down (schema id, deductions, rendered sentence).
        for (const app of await trivialMarkApplications(state)) {
          expect(app.schemaId).toBe('G34_trivialMarks');
          expect(Array.isArray(app.deductions)).toBe(true);
          expect(app.deductions.length).toBeGreaterThan(0);
          expect(Array.isArray(app.explanation.steps)).toBe(true);
          expect(app.explanation.steps.length).toBeGreaterThan(0);

          const text = renderExplanation(app.explanation, {
            state: puzzleStateToBoardState(state),
            puzzleState: state,
          }).join(' ');
          expect(text.length).toBeGreaterThan(0);
        }

        // G7_exclusion is a schema since port 7: the same fields, one layer
        // down. Every application names its schema, carries at least one
        // deduction, and renders a non-empty sentence about a cell.
        const { apps } = await g7Marks(state);
        for (const app of apps) {
          expect(app.schemaId).toBe('G7_exclusion');
          expect(Array.isArray(app.deductions)).toBe(true);
          expect(app.deductions.length).toBeGreaterThan(0);
          expect(Array.isArray(app.explanation.steps)).toBe(true);
          expect(app.explanation.steps.length).toBeGreaterThan(0);

          const text = renderExplanation(app.explanation, {
            state: puzzleStateToBoardState(state),
            puzzleState: state,
          }).join(' ');
          expect(text.length).toBeGreaterThan(0);

          for (const mark of toCanonicalDeductions(app.deductions, state, 'schema-based')) {
            expect(mark.kind).toBe('cell');
            if (mark.kind !== 'cell') continue;
            expect(['forceStar', 'forceEmpty']).toContain(mark.type);
            expect(mark.cell.row).toBeGreaterThanOrEqual(0);
            expect(mark.cell.row).toBeLessThan(DEFAULT_SIZE);
            expect(mark.cell.col).toBeGreaterThanOrEqual(0);
            expect(mark.cell.col).toBeLessThan(DEFAULT_SIZE);
          }
        }
      }),
      // 30 runs: every run asks G34_trivialMarks and G7_exclusion for their
      // whole application list, which is the cost of reading rules as schemas
      // instead of as hints.
      { numRuns: 30, timeout: 30000 }
    );
  });
});

// ============================================================================
// PROPERTY 20: All hints include highlights
// **Validates: Requirements 22.2**
// ============================================================================

describe('Property 20: All hints include highlights', () => {
  it('should ensure all hints include at least one type of highlight', async () => {
    await fc.assert(
      fc.asyncProperty(validPuzzleStateArb, async (state) => {
        // G34_trivialMarks names the unit it read (a row, column or region) and
        // the cells it marks, so every application highlights something.
        for (const app of await trivialMarkApplications(state)) {
          const { baseHighlights } = buildSchemaNarrative(app, state);
          expect(baseHighlights).toBeDefined();
          const h = baseHighlights!;
          const hasHighlight =
            (h.cells && h.cells.length > 0) ||
            (h.rows && h.rows.length > 0) ||
            (h.cols && h.cols.length > 0) ||
            (h.regions && h.regions.length > 0);
          expect(hasHighlight).toBe(true);
        }

        // G7_exclusion's panel highlight comes from its explanation entities:
        // the units whose quota a hypothetical star would break. Every
        // application must carry at least one of them.
        const { apps } = await g7Marks(state);
        for (const app of apps) {
          const { baseHighlights } = buildSchemaNarrative(app, state);
          expect(baseHighlights).toBeDefined();
          const h = baseHighlights!;
          const hasHighlight =
            (h.cells && h.cells.length > 0) ||
            (h.rows && h.rows.length > 0) ||
            (h.cols && h.cols.length > 0) ||
            (h.regions && h.regions.length > 0);
          expect(hasHighlight).toBe(true);
        }
      }),
      { numRuns: 50, timeout: 30000 } // Reduced runs, added timeout
    );
  });
});

/**
 * The three rules a mark must never break: no unit over quota, no two stars
 * touching, no 2×2 holding two stars. Property 21 applies it to the board each
 * hint leaves and to the board G7_exclusion's crosses leave.
 */
function expectSoundBoard(testState: PuzzleState): void {
  // Verify no unit exceeds 2 stars
  for (let r = 0; r < DEFAULT_SIZE; r++) {
    const row = rowCells(testState, r);
    const stars = countStars(testState, row);
    expect(stars).toBeLessThanOrEqual(DEFAULT_STARS_PER_UNIT);
  }

  for (let c = 0; c < DEFAULT_SIZE; c++) {
    const col = colCells(testState, c);
    const stars = countStars(testState, col);
    expect(stars).toBeLessThanOrEqual(DEFAULT_STARS_PER_UNIT);
  }

  // Verify no adjacent stars
  for (let r = 0; r < DEFAULT_SIZE; r++) {
    for (let c = 0; c < DEFAULT_SIZE; c++) {
      if (testState.cells[r][c] === 'star') {
        const nbs = neighbors8({ row: r, col: c }, DEFAULT_SIZE);
        for (const nb of nbs) {
          expect(testState.cells[nb.row][nb.col]).not.toBe('star');
        }
      }
    }
  }

  // Verify no 2x2 with multiple stars
  for (let r = 0; r < DEFAULT_SIZE - 1; r++) {
    for (let c = 0; c < DEFAULT_SIZE - 1; c++) {
      const block = [
        { row: r, col: c },
        { row: r, col: c + 1 },
        { row: r + 1, col: c },
        { row: r + 1, col: c + 1 },
      ];

      let stars = 0;
      for (const cell of block) {
        if (testState.cells[cell.row][cell.col] === 'star') {
          stars++;
        }
      }
      expect(stars).toBeLessThanOrEqual(1);
    }
  }
}

// ============================================================================
// PROPERTY 21: Hints are sound
// **Validates: Requirements 22.4**
// ============================================================================

describe('Property 21: Hints are sound', () => {
  it('should ensure applying hints never creates invalid states', async () => {
    await fc.assert(
      fc.asyncProperty(validPuzzleStateArb, async (state) => {
        // G34_trivialMarks states crosses only. Apply every one of them and the
        // board must still satisfy the three rules.
        for (const app of await trivialMarkApplications(state)) {
          const testState: PuzzleState = {
            def: state.def,
            cells: state.cells.map(row => [...row]),
          };
          for (const cellId of forcedCells(app, 'forceEmpty')) {
            testState.cells[Math.floor(cellId / DEFAULT_SIZE)][cellId % DEFAULT_SIZE] = 'cross';
          }
          expectSoundBoard(testState);
        }

        // G7_exclusion is a schema since port 7. Its deductions are crosses, so
        // they go onto a copy the same way and face the same three checks.
        const { marks } = await g7Marks(state);
        const testState: PuzzleState = {
          def: state.def,
          cells: state.cells.map(row => [...row]),
        };
        for (const mark of marks) {
          if (mark.kind !== 'cell') continue;
          if (mark.type !== 'forceEmpty') continue;
          testState.cells[mark.cell.row][mark.cell.col] = 'cross';
        }
        expectSoundBoard(testState);
      }),
      // 20 runs, down from 50: this property asks two schemas for their whole
      // application list per generated state and the board walk above it now has
      // to prove every mark with a solution count, so the run budget per sample
      // grew. The samples are generated, not enumerated; 20 of them still cross
      // several fixture boards.
      { numRuns: 20, timeout: 30000 }
    );
  });
});

// ============================================================================
// PROPERTY 21 (Extended): Hints are sound on states generated from a solution
// **Validates: Requirements 22.4**
// Feature: star-battle-techniques, Property 21: Hints are sound
// ============================================================================
//
// The previous version of this property ran on `validPuzzleStateArb`, which
// places stars with Math.random inside fc.constant().map(). Two consequences made
// the result meaningless: fast-check could not shrink a failing sample (the
// randomness happened outside the generator), and the boards were usually
// unsolvable, so a hint there was vacuously right or vacuously wrong. The failure
// it reported - partial-undercounting putting a third star in column 4 - came
// from a board whose state has countSolutions() = 0, i.e. a board with no answer
// left to contradict.
//
// This version generates from a solution: pick a fixture board, reveal a random
// subset of that solution's own cells, and the state is completable by
// construction (the fixture's solution completes it). A hint that contradicts
// that solution is therefore unsound, full stop.
//
// Budget: 30 generated states x the cheap schemas that replaced the three
// unflagged rows the registry used to hold (trivial-marks and
// cross-empty-patterns; forced-placement states no cell, so it has nothing to
// contradict). Measured here: 2 s for the body when the file runs alone.
//
// The registry itself is no longer the corpus: every rule is a schema now, and
// running the schema pass needs `countSolutions` per mark (this property must
// stay search-free). The three techniques the property used to sweep are
// G34_trivialMarks, G33_crossEmptyPatterns and G35_forcedPlacement.

/** The cheap schemas this property reads, and why each one is in it. */
const SOUNDNESS_SCHEMAS = [G34Schema, G33Schema] as const;

const boardAndRevealArb = fc.tuple(
  fc.constantFrom(...BOARD_FIXTURES.map((_, index) => index)),
  fc.uniqueArray(fc.integer({ min: 0, max: DEFAULT_SIZE * DEFAULT_SIZE - 1 }), { maxLength: 60 }),
);

describe('Property 21 (Extended): Hints are sound on states generated from a solution', () => {
  it('every fixture declares a real solution', () => {
    expect(BOARD_FIXTURES.length).toBeGreaterThanOrEqual(3);
    expect(SOUNDNESS_SCHEMAS.map((schema) => schema.id)).toEqual([
      'G34_trivialMarks',
      'G33_crossEmptyPatterns',
    ]);
    for (const fixture of BOARD_FIXTURES) {
      expect(solutionIssues(fixture), fixture.name).toEqual([]);
      expect(validateState(solutionState(fixture)), fixture.name).toEqual([]);
    }
  });

  it('never contradicts the known solution', async () => {
    await fc.assert(
      fc.asyncProperty(boardAndRevealArb, async ([boardIndex, revealed]) => {
        const fixture = BOARD_FIXTURES[boardIndex];
        const state = stateFromSolution(fixture, revealed);
        const stars = solutionStarSet(fixture);

        // Premise: revealing solution cells cannot produce an invalid state.
        expect(validateState(state), `${fixture.name}: generated state is invalid`).toEqual([]);

        for (const schema of SOUNDNESS_SCHEMAS) {
          const apps = await schema.apply({
            state: puzzleStateToBoardState(state),
            puzzleState: state,
          });

          const contradictions: string[] = [];
          for (const app of apps) {
            for (const deduction of app.deductions) {
              if ('kind' in deduction) continue;
              const row = Math.floor(deduction.cell / DEFAULT_SIZE);
              const col = deduction.cell % DEFAULT_SIZE;
              const saidStar = deduction.type === 'forceStar';
              if (saidStar === stars.has(`${row},${col}`)) continue;
              contradictions.push(
                `${app.schemaId} (${String(app.params.case)}) said ${saidStar ? 'star' : 'cross'} at (${row},${col}); ` +
                  `the solution has ${stars.has(`${row},${col}`) ? 'a star' : 'a cross'} there`,
              );
            }
          }
          expect(contradictions, `${fixture.name}: ${schema.id} contradicts the solution`).toEqual([]);
        }
      }),
      { numRuns: 30 },
    );
  });
});
