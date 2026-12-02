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
import { findBestSchemaApplication, lastBranchPass } from '../../src/logic/schemas/runtime';
import { initSchemas } from '../../src/logic/schemas';
import { createEmptyPuzzleState } from '../../src/types/puzzle';
import type { PuzzleState } from '../../src/types/puzzle';
import { EXAMPLE_REGIONS } from '../fixtures/exampleBoard';

/** The published example board, walked to the position where it used to stall. */
async function stallPosition(): Promise<PuzzleState> {
  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: EXAMPLE_REGIONS });
  for (let i = 0; i < 39; i += 1) {
    const hint = await findNextHint(state);
    if (!hint) break;
    for (const cell of hint.resultCells) {
      state.cells[cell.row][cell.col] = hint.kind === 'place-star' ? 'star' : 'cross';
    }
  }
  return state;
}

describe('branch pass budget', () => {
  initSchemas();

  it('is not zeroed by a plain pass that overran its own budget', async () => {
    const state = await stallPosition();

    // A clock that advances 50 ms per read: the plain pass exhausts its 500 ms
    // reservation in ten reads, exactly like the loaded machine that produced the
    // original 620 ms measurement, while the shared attempt deadline stays far away.
    let clock = 0;
    const now = () => {
      clock += 50;
      return clock;
    };

    await findBestSchemaApplication(state, {
      deadline: 100_000,
      context: { now },
    });

    // The old formula yields 0 here; the fix yields the branch pass's own slice.
    expect(lastBranchPass.budgetMs).toBeGreaterThan(0);
    expect(lastBranchPass.budgetMs).toBe(500);
  });

  it('answers the stall position with the star tier 3 can prove', async () => {
    const state = await stallPosition();
    const hint = await findNextHint(state);

    expect(hint).not.toBeNull();
    expect(hint!.kind).toBe('place-star');
    expect(hint!.resultCells).toEqual([{ row: 2, col: 5 }]);
    // The sentence is the branch pass's own: a dead hypothesis, not a rule.
    expect(hint!.explanation).toContain('R3C6');
  });
});
