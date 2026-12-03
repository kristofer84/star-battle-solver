/**
 * A capability regression over generated boards.
 *
 * The fixture is a set of boards with proven uniqueness (`scripts/buildGeneratedFixture.mts`),
 * and its purpose is the failure this branch kept hitting: a position where the solver
 * stops, or where a hint's mark is not entailed, on a board nobody had thought to try.
 * The bundled boards are eight layouts chosen for the app; these are generated, so their
 * region shapes are not the ones the rules were written against.
 *
 * Two things are asserted here that nothing else checks together:
 *
 *  - **every board in the set is a puzzle**: unique by the exact counter, and its
 *    recorded completion satisfies the rules. Cheap (one count each), so it runs over
 *    the whole set.
 *  - **the set has a difficulty profile**: some board needs the search tier, some are
 *    carried by local reasoning. A set that quietly becomes all-easy stops testing
 *    anything, and that would not show up as a failure anywhere else.
 *
 * The full walk (one hint at a time, every mark proved by the oracle) runs on the
 * hardest boards only: a walk costs 0.2–2.7 s each, so the whole set would dominate the
 * suite. `specs/soundness-gate.md` section 17 has the measurements.
 */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/generatedBoards.json';
import { parsePuzzleString } from './helpers/parsePuzzleString';
import { verifyCompletion } from './helpers/boardGenerator';
import { checkEntailment } from './helpers/soundnessOracle';
import { countSolutions } from '../src/logic/search';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleState } from '../src/types/puzzle';
import { findNextHint } from '../src/logic/techniques';
import { validateState } from '../src/logic/validation';

interface FixtureBoard {
  seed: number;
  puzzle: string;
  solution: string;
  regionSizes: number[];
  unique: true;
  hints: number;
  stars: number;
  capacityHints: number;
  searchHints: number;
  walkMs: number;
}

const boards = fixture.boards as FixtureBoard[];

describe('the generated fixture is a set of real puzzles', () => {
  it('has enough boards to be a set, with sizes down to three cells', () => {
    expect(boards.length).toBeGreaterThanOrEqual(8);
    const sizes = boards.flatMap((board) => board.regionSizes);
    // Ten equal blocks was the old construction; the band is 3..16 now, and a board
    // with only large regions would not exercise the small-region geometry.
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(3);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(16);
    expect(Math.min(...sizes)).toBeLessThanOrEqual(4);
    expect(Math.max(...sizes)).toBeGreaterThanOrEqual(14);
  });

  it('has a difficulty profile, not a uniform set', () => {
    // Some board must need the search tier, and some must be finishable by local
    // reasoning — otherwise the set stops distinguishing anything.
    expect(boards.some((board) => board.searchHints > 0)).toBe(true);
    expect(Math.max(...boards.map((board) => board.capacityHints))).toBeGreaterThanOrEqual(20);
    const localOnly = boards.filter((board) => board.capacityHints <= 6 && board.searchHints === 0);
    expect(localOnly.length).toBeGreaterThan(0);
  });

  for (const board of boards) {
    it(`seed ${board.seed}: legal completion and exactly one of them`, () => {
      const state = parsePuzzleString(board.puzzle);
      const completion = parsePuzzleString(board.solution);

      // The completion the fixture records is a puzzle solution.
      expect(verifyCompletion(state.def, completion)).toBe(true);
      expect(completion.cells.flat().filter((cell) => cell === 'star')).toHaveLength(20);

      // And it is the only one: the count has to finish, not merely not-time-out.
      const count = countSolutions(createEmptyPuzzleState(state.def), { maxCount: 2, timeoutMs: 10_000 });
      expect(count.timedOut, `seed ${board.seed} count timed out`).toBe(false);
      expect(count.count, `seed ${board.seed} completions`).toBe(1);

      // Regions are what the generator builds; the size profile is the fixture's.
      const regionIds = new Set(state.def.regions.flat());
      expect(regionIds.size).toBe(10);
    });
  }
});

describe('the hardest generated boards solve with every mark proved', () => {
  // Hardest by the recorded profile: the ones the search tier answered, then the
  // capacity-heaviest. Three walks keep the suite affordable.
  const hardest = [...boards]
    .sort((a, b) => b.searchHints - a.searchHints || b.capacityHints - a.capacityHints)
    .slice(0, 3);

  for (const board of hardest) {
    it(`seed ${board.seed}: completes in 100 proved hints`, async () => {
      const state: PuzzleState = parsePuzzleString(board.puzzle);
      let hints = 0;
      for (let step = 0; step < 200; step += 1) {
        const hint = await findNextHint(state);
        if (!hint) break;
        hints += 1;
        expect(hint.resultCells).toHaveLength(1);
        const [cell] = hint.resultCells;
        const value = hint.kind === 'place-star' ? 'star' : 'cross';
        expect(state.cells[cell.row][cell.col]).toBe('empty');

        // The hint's own claim, checked against the board rather than trusted: this
        // is the oracle the corpus uses, applied to a board no rule was tuned on.
        const verdict = checkEntailment(state, cell.row * state.def.size + cell.col, value);
        expect(
          verdict.kind,
          `seed ${board.seed} hint ${hints} marks R${cell.row + 1}C${cell.col + 1} ${value} ` +
            `(${hint.technique}): ${JSON.stringify(verdict).slice(0, 160)}`,
        ).toBe('entailed');

        state.cells[cell.row][cell.col] = value;
        expect(validateState(state)).toEqual([]);
      }

      expect(hints).toBe(100);
      expect(state.cells.flat().filter((cell) => cell === 'star')).toHaveLength(20);
      expect(state.cells.flat().filter((cell) => cell === 'empty')).toHaveLength(0);
      // The walk must not have taken absurdly long; the recorded figure is what the
      // fixture was built on, so a large drift means the rule set changed character.
      expect(hints).toBe(board.hints);
    }, 180_000);
  }
});
