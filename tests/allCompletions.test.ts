/**
 * The capped exhaustive tier (`H1_allCompletions`).
 *
 * This is the only rule in the solver that enumerates the board's completions
 * instead of arguing from a unit, a band or a pattern, so it is the only one
 * whose conclusion can be wrong in a new way: agreement inside a *truncated*
 * enumeration looks exactly like agreement in an exhaustive one, and the
 * difference is the whole proof. The cases below pin both halves:
 *
 *   - what it proves on a position where the enumeration terminates (and that
 *     the soundness oracle agrees with every mark it emits);
 *   - that it emits nothing when the cap binds, on a board where the marks it
 *     would have emitted are sitting right there in the completions it did see;
 *   - that the two bundled boards which used to stall now finish.
 *
 * The stall used to stop the pipeline at 1 and 26 hints respectively, with 99 and
 * 74 undecided cells that only counting could decide (`specs/soundness-gate.md` §6/§7). The
 * numbers in the last cases are those before/after values.
 */
import { describe, expect, it } from 'vitest';
import type { PuzzleDef, PuzzleState } from '../src/types/puzzle';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import {
  EXHAUSTIVE_COMPLETION_CAP,
  allCompletionsApplication,
  applicationFromAgreement,
  enumeratedAgreement,
} from '../src/logic/schemas/schemas/H1_allCompletions';
import { findExhaustiveApplication, lastExhaustivePass } from '../src/logic/schemas/runtime';
import { enumerateCompletions } from '../src/logic/search';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { findNextHint } from '../src/logic/techniques';
import { samplePuzzles } from '../src/specs/samplePuzzles';
import { parsePuzzleString } from './helpers/parsePuzzleString';
import { checkEntailment } from './helpers/soundnessOracle';

function undecidedCells(state: PuzzleState): number[] {
  const cells: number[] = [];
  const size = state.def.size;
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (state.cells[row][col] === 'empty') cells.push(row * size + col);
    }
  }
  return cells;
}

function countMarks(state: PuzzleState): { stars: number; crosses: number } {
  let stars = 0;
  let crosses = 0;
  for (const row of state.cells) {
    for (const cell of row) {
      if (cell === 'star') stars += 1;
      else if (cell === 'cross') crosses += 1;
    }
  }
  return { stars, crosses };
}

/** A board with no unique solution: every column is its own region. */
function ambiguousBoard(): PuzzleDef {
  return {
    size: 10,
    starsPerUnit: 2,
    // region id = column index, so the column quota and the region quota are the
    // same constraint twice and rows are free: thousands of completions.
    regions: Array.from({ length: 10 }, () => Array.from({ length: 10 }, (_, col) => col)),
  };
}

/**
 * Take `steps` hints, which is how the stall positions are reproduced: the tier
 * is live now, so walking "until the pipeline says nothing" passes straight
 * through them (it finishes the board). The stall is the position after the last
 * hint the local rules could prove.
 */
async function walkHints(state: PuzzleState, steps: number): Promise<number> {
  for (let i = 0; i < steps; i += 1) {
    const hint = await findNextHint(state);
    if (!hint) return i;
    for (const cell of hint.resultCells) {
      state.cells[cell.row][cell.col] = hint.kind === 'place-star' ? 'star' : 'cross';
    }
  }
  return steps;
}

/** The whole walk, to the end of the board. */
async function walkToEnd(state: PuzzleState): Promise<number> {
  let hints = 0;
  for (; hints < 200; hints += 1) {
    const hint = await findNextHint(state);
    if (!hint) break;
    for (const cell of hint.resultCells) {
      state.cells[cell.row][cell.col] = hint.kind === 'place-star' ? 'star' : 'cross';
    }
  }
  return hints;
}

/** The two bundled stall positions, as measured before the tier existed. */
async function mahoYokotaStall(): Promise<PuzzleState> {
  const state = parsePuzzleString(samplePuzzles[2].data);
  await walkHints(state, 1);
  return state;
}

async function puzzleFiveStall(): Promise<PuzzleState> {
  const state = parsePuzzleString(samplePuzzles[4].data);
  await walkHints(state, 26);
  return state;
}

describe('completion enumeration', () => {
  it('reports the cap instead of pretending the sample was everything', () => {
    const empty = createEmptyPuzzleState(ambiguousBoard());
    const run = enumerateCompletions(empty, { maxCount: 8, timeoutMs: 400 });
    expect(run.completions.length).toBe(8);
    expect(run.cappedAtMax).toBe(true);
    expect(run.exhaustive).toBe(false);

    // The same board with a cap it never reaches is a proof of the count.
    const whole = enumerateCompletions(createEmptyPuzzleState(ambiguousBoard()), {
      maxCount: EXHAUSTIVE_COMPLETION_CAP,
      timeoutMs: 400,
    });
    expect(whole.exhaustive).toBe(false);
    expect(whole.cappedAtMax).toBe(true);
  }, 60_000);

  it('is exhaustive on a board whose completions it can finish', async () => {
    const state = await mahoYokotaStall();
    const run = enumerateCompletions(state, { maxCount: 2, timeoutMs: 400 });
    expect(run.exhaustive).toBe(true);
    expect(run.completions.length).toBe(1);
  }, 120_000);
});

describe('capped exhaustive marks', () => {
  it('proves every undecided cell of the Maho Yokota stall, and only proves', async () => {
    const state = await mahoYokotaStall();
    const left = undecidedCells(state);
    expect(left.length).toBe(99);

    const agreement = enumeratedAgreement(state, { maxCount: 200, timeoutMs: 400 });
    expect(agreement.exhaustive).toBe(true);
    expect(agreement.completions).toBe(1);
    expect(agreement.marks.length).toBe(99);

    // Every mark is entailed. The gate in `tests/schemaSoundness.test.ts` checks
    // this for the corpus; this is the position the tier exists for, and it is
    // not in that corpus under this name.
    for (const mark of agreement.marks) {
      const verdict = checkEntailment(state, mark.cell, mark.value);
      expect(verdict.kind, `cell ${mark.cell} as ${mark.value}`).toBe('entailed');
    }
  }, 120_000);

  it('proves every undecided cell of the Puzzle 5 stall too', async () => {
    const state = await puzzleFiveStall();
    expect(undecidedCells(state).length).toBe(74);
    const agreement = enumeratedAgreement(state);
    expect(agreement.exhaustive).toBe(true);
    expect(agreement.completions).toBe(1);
    expect(agreement.marks.length).toBe(74);
  }, 120_000);

  it('emits nothing when the cap binds, even though the completions it saw agree', async () => {
    const state = await mahoYokotaStall();

    // One completion is all this board has. Asked for one board it stops on the
    // cap, which is exactly the situation the tier must not guess around: the 99
    // cells that the exhaustive run proves are already "agreed" inside the one
    // completion it did see.
    const capped = enumeratedAgreement(state, { maxCount: 1, timeoutMs: 400 });
    expect(capped.completions).toBe(1);
    expect(capped.exhaustive).toBe(false);
    expect(capped.marks).toEqual([]);
    expect(applicationFromAgreement(capped)).toBeNull();
    expect(allCompletionsApplication(state, { maxCount: 1 })).toBeNull();

    // The same board, one cap higher: the enumeration terminates and the marks
    // are emitted. The only difference between the two runs is whether it stopped
    // on its own, which is the premise the sentence does not have to state
    // because the pass refuses to speak without it.
    const whole = enumeratedAgreement(state, { maxCount: 2, timeoutMs: 400 });
    expect(whole.exhaustive).toBe(true);
    expect(whole.marks.length).toBe(99);
  }, 120_000);

  it('stays silent on an ambiguous board through the pass itself', async () => {
    const empty = createEmptyPuzzleState(ambiguousBoard());
    const app = await findExhaustiveApplication(empty, { budgetMs: 400 });
    expect(app).toBeNull();
    expect(lastExhaustivePass.hit).toBeNull();
    expect(lastExhaustivePass.silentBecause).toBe('not-exhaustive');
    expect(lastExhaustivePass.completions).toBe(EXHAUSTIVE_COMPLETION_CAP);
    expect(lastExhaustivePass.budgetMs).toBe(400);
  }, 60_000);

  it('narrates the count, not a rule name', async () => {
    const state = await mahoYokotaStall();
    const app = allCompletionsApplication(state);
    expect(app).not.toBeNull();
    const board = puzzleStateToBoardState(state);
    const first = app!.claims![0];
    const sentence = renderClaims([first], board);
    const label = `R${Math.floor(first.cell / 10) + 1}C${(first.cell % 10) + 1}`;
    expect(sentence).toContain('completion');
    expect(sentence).toContain(label);
    // Nothing about a unit, a band or a case: this argument has none.
    expect(sentence).not.toMatch(/region|row|column|cases of the split/i);
  }, 120_000);
});

describe('the tier is one hint at a time', () => {
  it('narrows the application to a single star and lets the local rules carry on', async () => {
    const state = await mahoYokotaStall();
    const app = await findExhaustiveApplication(state);
    expect(app).not.toBeNull();
    expect(lastExhaustivePass.hit).toBe('H1_allCompletions');
    expect(lastExhaustivePass.exhaustive).toBe(true);
    expect(lastExhaustivePass.marks).toBe(99);
    expect(app!.deductions.length).toBe(1);
    expect(app!.claims?.length).toBe(1);
    expect(app!.deductions[0]).toMatchObject({ type: 'forceStar' });

    // The pipeline used to answer this position with the tier's star. It does not
    // any more: `A5_bandCapacityBounds` (tier 2) reaches it with a capacity
    // bound now, which is cheaper and more teachable, and that is the ordering the
    // engine wants. What stays pinned here is H1's own contract — one mark, never
    // the whole board — and that the position is answered at all.
    const hint = await findNextHint(state);
    expect(hint).not.toBeNull();
    expect(hint!.id).not.toContain('H1_allCompletions');
  }, 120_000);
});

describe('the two stalls now resolve', () => {
  // Before this tier: Maho Yokota stopped at 1 hint with 99 undecided cells (all
  // proved by the counter), Puzzle 5 at 26 hints with 74. Both have exactly one
  // completion, so one enumeration decides every remaining cell and the local
  // rules clean up after each mark.
  for (const [index, before] of [[2, 1], [4, 26]] as const) {
    const puzzle = samplePuzzles[index];
    it(`completes ${puzzle.name} (stalled at ${before} hints)`, async () => {
      const state = parsePuzzleString(puzzle.data);
      const hints = await walkToEnd(state);
      expect(undecidedCells(state)).toEqual([]);
      expect(countMarks(state)).toEqual({ stars: 20, crosses: 80 });
      expect(hints).toBeGreaterThan(before);
      expect(hints).toBeLessThanOrEqual(100);
    }, 180_000);
  }
});
