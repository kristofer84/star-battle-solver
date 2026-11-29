/**
 * G16 – By a Thread (branch schema)
 *
 * For a cell C the board has not decided, two cases are possible: C is a star,
 * or C is a cross. Assume one, propagate the four sound rules in
 * `src/logic/propagation.ts` to a fixed point, and see whether the case dies.
 * A case that dies cannot be the case, so the opposite mark holds.
 *
 * That is the whole rule, and it is the branch shape of
 * `specs/schema-engine.md` §2.3: `branch()` returns the cases, and the runtime's
 * branch pass (`runtime.ts`) resolves them with `branchResolver.ts`:
 *
 *   - `deadHypothesisDeductions` negates a hypothesis that no surviving case
 *     allows — here, the mark on the cell whose assumed value contradicts.
 *   - `commonDeductions` keeps a fact forced in every surviving case, which the
 *     technique could not report at all: with both cases alive it stayed silent.
 *
 * What the port does *not* keep on its own: the deleted
 * `techniques/byAThread.ts` also decided by counting solutions — one hypothesis
 * completing to exactly one solution and the other to none or to several. A
 * schema may not run that search; the verifier is the one caller allowed to
 * `countSolutions` (`helpers/packingCapacity.ts` states the rule,
 * `verification/schemaHintVerifier.ts` is the implementation). So the schema
 * reports cases only, and the counting half lives in the branch pass instead:
 * `verification/branchCompletion.ts` counts each surviving case of this split,
 * and `runtime.ts` turns a case with no completion into a dead case exactly
 * like the ones below (a sound deduction even with no propagation
 * contradiction), while a case that leaves exactly one completion against
 * several is reported and left alone. The propagation half stays here, and it is
 * the half that gives a *reason* the explanation can spell out: the propagation
 * trace ends at a named contradiction.
 *
 * Measured on the published example board: the technique never fired there (see
 * the port report), so the hint sequence is unchanged.
 *
 * Cost bound, carried from `techniques/forcingChains.ts`: only cells that sit in
 * a unit with at most `CONSTRAINT_THRESHOLD` empty cells are tested, cheapest
 * unit first, at most `MAX_CELLS` of them. Both bounds are deterministic, so the
 * same board always yields the same hint, and the first dead hypothesis found
 * ends the scan — the branch array is one complete split of one cell, never a
 * mixture of different cells' cases.
 *
 * Tier 3, priority 16: the branch tier, after the projection schemas.
 */

import type {
  BranchSchema,
  SchemaApplication,
  SchemaBranch,
  SchemaContext,
} from '../types';
import { propagateFixedPoint } from '../../propagation';
import { forcingChainBranchesToSchemaBranches } from '../branchAdapters';
import type { ForcingChainBranch } from '../branchAdapters';

/** Deepest propagation this rule runs; the same bound forcing-chains used. */
const MAX_ITERATIONS = 8;

/** A candidate cell must sit in a unit with at most this many empty cells. */
const CONSTRAINT_THRESHOLD = 4;

/** How many candidate cells one call may propagate before giving up. */
const MAX_CELLS = 40;

interface CandidateCell {
  row: number;
  col: number;
  /** Empties in the tightest of the cell's row, column and region. */
  tightest: number;
}

/**
 * Empty cells worth a split, tightest unit first, then row-major so the order is
 * a total one. Ties are broken by position, never by anything computed later.
 */
function candidateCells(state: NonNullable<SchemaContext['puzzleState']>): CandidateCell[] {
  const { size, regions } = state.def;
  const rowEmpty = new Array<number>(size).fill(0);
  const colEmpty = new Array<number>(size).fill(0);
  const regionEmpty = new Map<number, number>();

  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (state.cells[row][col] !== 'empty') continue;
      rowEmpty[row] += 1;
      colEmpty[col] += 1;
      const regionId = regions[row][col];
      regionEmpty.set(regionId, (regionEmpty.get(regionId) ?? 0) + 1);
    }
  }

  const candidates: CandidateCell[] = [];
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (state.cells[row][col] !== 'empty') continue;
      const regionId = regions[row][col];
      const tightest = Math.min(
        rowEmpty[row],
        colEmpty[col],
        regionEmpty.get(regionId) ?? 0,
      );
      if (tightest > CONSTRAINT_THRESHOLD) continue;
      candidates.push({ row, col, tightest });
    }
  }

  candidates.sort((a, b) => {
    if (a.tightest !== b.tightest) return a.tightest - b.tightest;
    if (a.row !== b.row) return a.row - b.row;
    return a.col - b.col;
  });

  return candidates.slice(0, MAX_CELLS);
}

/** Both cases of one cell: a star assumed first, then a cross. */
function splitCell(
  state: NonNullable<SchemaContext['puzzleState']>,
  cell: CandidateCell,
): SchemaBranch[] {
  const cases: ForcingChainBranch[] = (['star', 'cross'] as const).map((value) => ({
    cell: { row: cell.row, col: cell.col },
    value,
    result: propagateFixedPoint(
      state,
      { cells: [{ row: cell.row, col: cell.col }], value },
      MAX_ITERATIONS,
    ),
  }));

  return forcingChainBranchesToSchemaBranches(state.def.size, cases);
}

export const G16Schema: BranchSchema = {
  id: 'G16_byAThread',
  kind: 'core',
  priority: 16,
  tier: 3,
  async apply(_ctx: SchemaContext): Promise<SchemaApplication[]> {
    // A branch schema reasons through `branch()`. Resolving the same split here
    // as well would propagate every cell twice per hint, once in the plain pass
    // and once in the branch pass; the runtime's branch pass is the only caller.
    return [];
  },
  async branch(ctx: SchemaContext): Promise<SchemaBranch[]> {
    const state = ctx.puzzleState;
    if (!state) return [];

    let firstSplit: SchemaBranch[] | null = null;

    for (const cell of candidateCells(state)) {
      const branches = splitCell(state, cell);
      // A split that kills a case needs no other cell: the negation of the dead
      // hypothesis is a forced mark, whatever the rest of the board does.
      if (branches.some((branch) => branch.contradiction)) return branches;
      firstSplit = firstSplit ?? branches;
    }

    // Nothing died: hand back one complete split so the cross-case intersection
    // can still find a fact that holds whether or not the cell holds a star.
    return firstSplit ?? [];
  },
};
