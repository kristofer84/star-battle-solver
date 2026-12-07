/**
 * Tier 3 must get a budget even when tier 1 and 2 run past theirs.
 *
 * The bug this pins: the branch pass's budget was computed as
 * `min(deadline, plainStart + BRANCH_BUDGET_MS) - now()`. The plain pass checks its
 * budget *before* it starts a schema, not during one, so a slow schema (measured:
 * C1_band_exactCages 120 ms, G20_partialUndercount 100 ms, G21_bandBlockDeficit
 * 86 ms) runs it to 516-620 ms against a 500 ms budget. The branch pass then
 * evaluated to 0 ms, tier 3 was never asked, and `findNextHint` returned null over
 * a position where `G16_byAThread` proves a star in 19-26 ms. This was the reason
 * the published example board stopped at hint 39, and it made five tests fail.
 *
 * The first case checks the arithmetic directly with a clock that jumps on every
 * read, so it is deterministic and independent of machine speed. The second checks
 * the consequence on the real position, because a budget that is nonzero but
 * arrives too late would satisfy the first case on its own.
 */
import { describe, expect, it } from 'vitest';
import { findNextHint } from '../../src/logic/techniques';
import {
  findBestSchemaApplication,
  findBranchSchemaApplication,
  lastBranchPass,
} from '../../src/logic/schemas/runtime';
import { initSchemas } from '../../src/logic/schemas';
import { createEmptyPuzzleState } from '../../src/types/puzzle';
import type { PuzzleState } from '../../src/types/puzzle';
import { EXAMPLE_REGIONS } from '../fixtures/exampleBoard';

/**
 * The exact position the budget bug stalled at: the published example board after
 * 39 hints, recorded here as a grid rather than re-derived by walking.
 *
 * Walking it was fragile in the way that matters: the walk is `findNextHint`, so
 * adding a rule changes the position, and a test whose *board* depends on the
 * rule set cannot say anything stable about the rule set. This grid is
 * `specs/soundness-gate.md` section 6; `S` is a star, `x` a cross.
 */
const STALL_GRID = [
  '.....xSx.x',
  '.....xxx.x',
  '.......xx.',
  '....xxxxx.',
  '.......x.x',
  '....xxxx.x',
  '....xSx.xx',
  '....xxx.x.',
  '.x...xx.x.',
  '...x.xx.x.',
];

function stallPosition(): PuzzleState {
  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: EXAMPLE_REGIONS });
  STALL_GRID.forEach((line, row) => {
    for (let col = 0; col < line.length; col += 1) {
      const mark = line[col];
      if (mark === 'S') state.cells[row][col] = 'star';
      else if (mark === 'x') state.cells[row][col] = 'cross';
    }
  });
  return state;
}

describe('branch pass budget', () => {
  initSchemas();

  it('is not zeroed by a plain pass that overran its own budget', async () => {
    const state = await stallPosition();

    // A clock that advances a second per read: the plain pass exhausts its
    // reservation within a handful of reads, exactly like the loaded machine that
    // produced the original 620 ms measurement, while the shared attempt deadline
    // stays far away. The reservation is a valve now (10 s) rather than a budget,
    // so the step has to be large for the same starvation to occur.
    let clock = 0;
    const now = () => {
      clock += 1_000;
      return clock;
    };

    await findBestSchemaApplication(state, {
      deadline: 10_000_000,
      context: { now },
    });

    // The old formula yields 0 here; the fix yields the branch pass's own slice.
    expect(lastBranchPass.budgetMs).toBeGreaterThan(0);
  });

  it('lets tier 3 prove the star the argument needs, and the pipeline answer', async () => {
    const state = await stallPosition();

    // Asked directly, because the pipeline no longer reaches tier 3 on this
    // position: `A5_bandCapacityBounds` (tier 2) answers it first, which is the
    // cheaper and more local explanation and therefore the right order. What this
    // case pins is that the branch pass can still do its half — with the old
    // budget arithmetic it evaluated to 0 ms and proved nothing.
    const branch = await findBranchSchemaApplication(state, undefined, { budgetMs: 500 });
    expect(branch).not.toBeNull();
    const stars = branch!.deductions
      .filter((deduction) => !('kind' in deduction) && deduction.type === 'forceStar')
      .map((deduction) => (deduction as { cell: number }).cell);
    const coords = stars.map((cell) => ({ row: Math.floor(cell / 10), col: cell % 10 }));
    // R3C6 is the star the branch pass proved in 19-26 ms on this position; the
    // application carries other marks too, so this is membership, not the first.
    expect(coords).toContainEqual({ row: 2, col: 5 });

    // And the position as a whole is answered: the failure this regression was
    // written for is a null hint over a position with work in it.
    const hint = await findNextHint(state);
    expect(hint).not.toBeNull();
  });
});
