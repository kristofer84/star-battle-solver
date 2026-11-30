/**
 * G27 – Forcing Chains (branch schema)
 *
 * Depth-1 forcing chains, expressed as a case split. For a candidate empty cell
 * there are two cases: it holds a star, or it holds a cross. Assume one,
 * propagate the four sound rules in `src/logic/propagation.ts` to a fixed point,
 * and read the result:
 *
 *   - the assumed mark dies in propagation, so `deadHypothesisDeductions`
 *     negates it into the opposite mark (this is the whole of what
 *     `techniques/forcingChains.ts` reported);
 *   - neither dies, so the split carries no conclusion and this rule stays
 *     silent, exactly as the technique did.
 *
 * This is the split half of the deleted technique, moved onto the branch shape
 * of `specs/schema-engine.md` §2.3. The propagation kernel is unchanged: same
 * four rules, same `MAX_ITERATIONS` bound (10, the technique's own), same scan
 * (row-major over cells that sit in a unit with at most
 * `CONSTRAINT_THRESHOLD` empty cells), same first dead hypothesis wins. No
 * behaviour was folded into the port.
 *
 * What the port adds is the explanation. The deleted technique wrote its cases
 * up with `describeChain`: "If R3C4 were a cross, then R3C8 and R3C9 must be
 * stars (row 3 has 2 empty cells left and needs 2 more stars), but the stars at
 * R3C8 and R3C9 are adjacent, so R3C4 cannot be a cross." That sentence is the
 * best copy the app has for a case split, so the case carries it
 * (`SchemaBranch.explanation`) and the runtime renders it through the
 * `branchChain` step instead of re-deriving a generic "Assuming R3C4 is a cross
 * is impossible" line from the contradiction alone. The formatter stays in
 * `src/logic/propagation.ts`; the schema does not own a second one.
 *
 * Ordering, and why the priority is not the schema number. G16_byAThread is a
 * branch schema over the same split and is the port of `by-a-thread`, the
 * technique that used to run *last*; `forcing-chains` ran before it. The branch
 * pass asks schemas in tier-then-priority order, so this one takes priority 15
 * to keep that order: a split that propagation decides is answered here, with
 * the chain prose, and G16 takes the positions propagation leaves open, where
 * its completion count is the only thing that can decide. Putting this schema
 * after G16 would make the prose unreachable, since G16 answers the same splits
 * first, and would not buy G16 a single extra count. `specs/schema-engine.md` §3
 * lists forcing-chains before by-a-thread for the same reason.
 *
 * Tier 3, priority 15: after the projection rows, before the counting split.
 */

import type {
  BranchSchema,
  SchemaApplication,
  SchemaBranch,
  SchemaContext,
} from '../types';
import type { PuzzleState } from '../../../types/puzzle';
import { describeChain, propagateFixedPoint } from '../../propagation';
import { cellLabel } from '../../helpers';
import { forcingChainBranchesToSchemaBranches } from '../branchAdapters';
import type { ForcingChainBranch } from '../branchAdapters';

/** Deepest propagation this rule runs; the bound the deleted technique used. */
const MAX_ITERATIONS = 10;

/** A candidate cell must sit in a unit with at most this many empty cells. */
const CONSTRAINT_THRESHOLD = 4;

/**
 * Empty cells worth a split, in the technique's scan order: row-major over cells
 * with a row, column or region at or below the constraint threshold. Position
 * decides the order and nothing else, so the same board always yields the same
 * split.
 */
function candidateCells(state: PuzzleState): Array<{ row: number; col: number }> {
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

  const candidates: Array<{ row: number; col: number }> = [];
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (state.cells[row][col] !== 'empty') continue;
      const regionId = regions[row][col];
      const constrained =
        rowEmpty[row] <= CONSTRAINT_THRESHOLD ||
        colEmpty[col] <= CONSTRAINT_THRESHOLD ||
        (regionEmpty.get(regionId) ?? 0) <= CONSTRAINT_THRESHOLD;
      if (!constrained) continue;
      candidates.push({ row, col });
    }
  }

  return candidates;
}

/** The technique's own sentence for one assumption: hypothesis to conclusion. */
function explain(
  row: number,
  col: number,
  hypothesis: 'star' | 'cross',
  result: ReturnType<typeof propagateFixedPoint>,
): string {
  const label = cellLabel({ row, col });
  const hypothesisWord = hypothesis === 'star' ? 'a star' : 'a cross';
  return describeChain({
    hypothesis: `If ${label} were ${hypothesisWord}`,
    conclusion: `${label} cannot be ${hypothesisWord}`,
    result,
  });
}

/**
 * The cases of one cell: a star assumed first, then a cross, but only when it is
 * still worth asking. The deleted technique skipped the cross hypothesis once the
 * star hypothesis had died ("cross hypothesis moot if star already ruled out"),
 * and that skip is load-bearing: on a state where neither mark fits, testing both
 * would negate both and report a cell as both star and cross.
 */
function splitCell(
  state: PuzzleState,
  cell: { row: number; col: number },
): SchemaBranch[] {
  const starCase: ForcingChainBranch = {
    cell,
    value: 'star',
    result: propagateFixedPoint(
      state,
      { cells: [{ row: cell.row, col: cell.col }], value: 'star' },
      MAX_ITERATIONS,
    ),
  };

  const cases: ForcingChainBranch[] = [starCase];
  if (starCase.result.ok) {
    cases.push({
      cell,
      value: 'cross',
      result: propagateFixedPoint(
        state,
        { cells: [{ row: cell.row, col: cell.col }], value: 'cross' },
        MAX_ITERATIONS,
      ),
    });
  }

  const branches = forcingChainBranchesToSchemaBranches(state.def.size, cases);
  cases.forEach((branch, index) => {
    const prose = explain(cell.row, cell.col, branch.value, branch.result);
    if (prose) branches[index].explanation = prose;
  });

  return branches;
}

export const G27Schema: BranchSchema = {
  id: 'G27_forcingChains',
  kind: 'core',
  priority: 15,
  tier: 3,
  async apply(_ctx: SchemaContext): Promise<SchemaApplication[]> {
    // A branch schema reasons through `branch()`; resolving the same split here
    // too would propagate every candidate twice per hint. The runtime's branch
    // pass is the only caller.
    return [];
  },
  async branch(ctx: SchemaContext): Promise<SchemaBranch[]> {
    const state = ctx.puzzleState;
    if (!state) return [];

    for (const cell of candidateCells(state)) {
      const branches = splitCell(state, cell);
      // The first cell with a dead case is the technique's answer: it collected
      // one deduction per dead hypothesis and the resolver took the first, which
      // is the same cell in the same scan order.
      if (branches.some((branch) => branch.contradiction)) return branches;
    }

    return [];
  },
};
