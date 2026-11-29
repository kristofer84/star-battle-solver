/**
 * G32 – By a Thread at Sea (branch schema)
 *
 * The deleted `techniques/byAThreadAtSea.ts` combined two ideas: by-a-thread's
 * star/cross hypothesis split and the sea condition. It only ever split a cell
 * that sits in a *tight* unit (as many empty cells as stars still to place), so
 * a cross on that cell kills the unit's quota outright; then it counted
 * solutions under both hypotheses to decide the mark.
 *
 * Both halves fit the branch shape of `specs/schema-engine.md` §2.3, and neither
 * needs an enumeration of its own:
 *
 *   - The split is one cell, one star case and one cross case, exactly G16's
 *     shape (`branchAdapters.ts` turns `propagateFixedPoint` over each
 *     hypothesis into `SchemaBranch` records).
 *   - The sea condition is what *selects* the cells: only cells in a tight unit
 *     are split. That is also why the cross case dies in propagation before any
 *     counting is needed — `src/logic/propagation.ts` reports the broken quota
 *     ("row 4 could no longer reach 2 stars") as the contradiction, and
 *     `deadHypothesisDeductions` negates the hypothesis into a star.
 *   - The counting half is not the schema's job: `verification/branchCompletion.ts`
 *     counts each surviving case in the branch pass, and the runtime folds a
 *     case with no completion into a dead case. A schema may not run a search
 *     (`helpers/packingCapacity.ts` states the rule).
 *
 * Where this differs from the technique, deliberately: the technique only
 * answered when one hypothesis left *exactly one* solution and the other did
 * not. That reading assumes the board has a unique solution, and
 * `branchCompletion.ts` documents why it is not a sound deduction. This schema
 * answers on "no completion" alone, which is sound without that assumption, so
 * it fires on some states where the technique stayed silent (the moved case
 * `answers on isolation alone` in `tests/schemaG32ByAThreadAtSea.test.ts` is one
 * of them). The mark it reports is the technique's mark: a star on the sea cell,
 * with the quota contradiction as the reason instead of a search.
 * On a consistent board G16_byAThread already finds the same dead case for the
 * same cell, so the branch pass resolves it there first; this schema is the
 * rule's home, and the test suite pins that it reports no mark G16 does not.
 *
 * Tier 3, priority 32: the branch tier, after G16_byAThread and the other
 * branch schemas of the tier.
 */

import type {
  BranchSchema,
  SchemaApplication,
  SchemaBranch,
  SchemaContext,
} from '../types';
import type { PuzzleState } from '../../../types/puzzle';
import { propagateFixedPoint } from '../../propagation';
import { forcingChainBranchesToSchemaBranches } from '../branchAdapters';
import type { ForcingChainBranch } from '../branchAdapters';

/** Deepest propagation this rule runs; the same bound G16 uses. */
const MAX_ITERATIONS = 8;

/** How many sea cells one call may split before giving up. */
const MAX_CELLS = 60;

/**
 * Empty cells that sit in a tight unit: a unit with at least one star still to
 * place and exactly as many empty cells as stars left. Row-major order, so the
 * same board always yields the same cell.
 */
function seaCells(state: PuzzleState): Array<{ row: number; col: number }> {
  const { size, starsPerUnit, regions } = state.def;
  const rowStars = new Array<number>(size).fill(0);
  const colStars = new Array<number>(size).fill(0);
  const rowEmpty = new Array<number>(size).fill(0);
  const colEmpty = new Array<number>(size).fill(0);
  const regionStars = new Map<number, number>();
  const regionEmpty = new Map<number, number>();

  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      const value = state.cells[row][col];
      const regionId = regions[row][col];
      if (value === 'star') {
        rowStars[row] += 1;
        colStars[col] += 1;
        regionStars.set(regionId, (regionStars.get(regionId) ?? 0) + 1);
      } else if (value === 'empty') {
        rowEmpty[row] += 1;
        colEmpty[col] += 1;
        regionEmpty.set(regionId, (regionEmpty.get(regionId) ?? 0) + 1);
      }
    }
  }

  const isTight = (stars: number, empty: number): boolean => {
    const remaining = starsPerUnit - stars;
    return remaining > 0 && empty === remaining;
  };

  const cells: Array<{ row: number; col: number }> = [];
  for (let row = 0; row < size && cells.length < MAX_CELLS; row += 1) {
    for (let col = 0; col < size && cells.length < MAX_CELLS; col += 1) {
      if (state.cells[row][col] !== 'empty') continue;
      const regionId = regions[row][col];
      const tight =
        isTight(rowStars[row], rowEmpty[row]) ||
        isTight(colStars[col], colEmpty[col]) ||
        isTight(regionStars.get(regionId) ?? 0, regionEmpty.get(regionId) ?? 0);
      if (tight) cells.push({ row, col });
    }
  }

  return cells;
}

/** Both cases of one sea cell: a star assumed first, then a cross. */
function splitCell(
  state: PuzzleState,
  cell: { row: number; col: number },
): SchemaBranch[] {
  const cases: ForcingChainBranch[] = (['star', 'cross'] as const).map((value) => ({
    cell,
    value,
    result: propagateFixedPoint(state, { cells: [cell], value }, MAX_ITERATIONS),
  }));

  return forcingChainBranchesToSchemaBranches(state.def.size, cases);
}

export const G32Schema: BranchSchema = {
  id: 'G32_byAThreadAtSea',
  kind: 'core',
  priority: 32,
  tier: 3,
  async apply(_ctx: SchemaContext): Promise<SchemaApplication[]> {
    // A branch schema reasons through `branch()`; see G16_byAThread.
    return [];
  },
  async branch(ctx: SchemaContext): Promise<SchemaBranch[]> {
    const state = ctx.puzzleState;
    if (!state) return [];

    for (const cell of seaCells(state)) {
      const branches = splitCell(state, cell);
      // A sea cell's cross case breaks its unit's quota in the first propagation
      // step, so a dead case is the rule's conclusion. A split where nothing
      // dies is not a sea deduction: this schema reports the mark the sea
      // condition forces, not an intersection between two live cases.
      if (branches.some((branch) => branch.contradiction)) return branches;
    }

    return [];
  },
};
