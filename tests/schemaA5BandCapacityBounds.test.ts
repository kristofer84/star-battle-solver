/**
 * A5 — band capacity bounds.
 *
 * The board these cases are built on is Maho Yokota at the position the hint walk
 * reaches after its first move (R9C2 a cross), which is where a person solves two
 * cells in a minute and the rule set could solve none: R7C2 and R7C9 are crosses
 * by capacity arguments about rows 9-10, not by search. `specs/soundness-gate.md` section 16
 * records the arguments; these cases pin the rule, its sentences and the premise
 * checks that keep the bounds honest.
 *
 * The position is written down here rather than re-derived by walking, because a
 * walk is `findNextHint` and would change with the rule set: a case whose board
 * depends on the rules cannot say anything stable about them.
 */
import { describe, expect, it } from 'vitest';
import { samplePuzzles } from '../src/specs/samplePuzzles';
import { parsePuzzleString } from './helpers/parsePuzzleString';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { checkEntailment } from './helpers/soundnessOracle';
import {
  assumptionIsInconsistent,
  bandCapacityCap,
  bandCapacityMarks,
  derivationFor,
  lastBandCapacityRun,
  valueOf,
} from '../src/logic/schemas/helpers/bandCapacity';
import type { BandCapacityMark } from '../src/logic/schemas/helpers/bandCapacity';
import { A5_SCHEMA_ID, A5Schema } from '../src/logic/schemas/schemas/A5_bandCapacityBounds';
import { validateClaims } from '../src/logic/schemas/explanation/validate';
import { recheckClaims, type RecheckProblem } from '../src/logic/schemas/explanation/recheck';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import { initSchemas } from '../src/logic/schemas';
import { findNextHint } from '../src/logic/techniques';
import { lastSchemaPass } from '../src/logic/schemas/runtime';
import type { PuzzleState } from '../src/types/puzzle';
import { CellState, cellIdToCoord } from '../src/logic/schemas/model/types';
import type { BoardState, CellId } from '../src/logic/schemas/model/types';

initSchemas();

const label = (cell: CellId): string => {
  const { row, col } = cellIdToCoord(cell, 10);
  return `R${row + 1}C${col + 1}`;
};
const id = (row: number, col: number): CellId => row * 10 + col;

/** Maho Yokota after its first hint: R9C2 marked as a cross. */
function mahoAfterFirstMove(): PuzzleState {
  const puzzle = samplePuzzles.find((entry) => entry.name === 'Maho Yokota');
  if (!puzzle) throw new Error('Maho Yokota is not in the bundled puzzles');
  const state = parsePuzzleString(puzzle.data);
  state.cells[8][1] = 'cross';
  return state;
}

function marksOf(state: PuzzleState, options?: Parameters<typeof bandCapacityMarks>[1]): BandCapacityMark[] {
  return bandCapacityMarks(puzzleStateToBoardState(state), { budgetMs: 2000, ...options });
}

function findMark(state: PuzzleState, row: number, col: number, kind: BandCapacityMark['kind']): BandCapacityMark | undefined {
  return marksOf(state).find((mark) => mark.cell === id(row, col) && mark.kind === kind);
}

describe('the capacity arguments on Maho Yokota, hint 2', () => {
  it('crosses R7C2 because a star there would strand region H outside rows 9-10', () => {
    const state = mahoAfterFirstMove();
    const mark = findMark(state, 6, 1, 'blocksOutside');
    expect(mark).toBeDefined();
    if (!mark || mark.kind !== 'blocksOutside') return;
    // Region H (id 7) may keep at most one star in rows 9-10, so it needs one
    // outside; its outside candidates are the three cells a star at R7C2 touches.
    expect(mark.region).toBe(7);
    expect(mark.inBandCap).toBe(1);
    expect(mark.outsideNeed).toBe(1);
    expect(mark.outside.map(label).sort()).toEqual(['R6C1', 'R7C1', 'R8C1']);
    expect(checkEntailment(state, mark.cell, 'cross').kind).toBe('entailed');
  });

  it('crosses R7C9 because at least one of R8C9, R7C10, R8C10 must be a star', () => {
    const state = mahoAfterFirstMove();
    const mark = findMark(state, 6, 8, 'setAssumption');
    expect(mark).toBeDefined();
    if (!mark || mark.kind !== 'setAssumption') return;
    expect(mark.assumedCells.map(label).sort()).toEqual(['R7C10', 'R8C10', 'R8C9']);
    expect(checkEntailment(state, mark.cell, 'cross').kind).toBe('entailed');
  });

  it('never marks a cell that is itself one of the region\'s out-of-band stars', () => {
    // The first version of the rule marked R7C1: a star there *is* the star region
    // H needs outside the band, so the argument does not apply. The gate rejected
    // it; this case keeps it rejected.
    const state = mahoAfterFirstMove();
    const marks = marksOf(state);
    for (const mark of marks) {
      if (mark.kind !== 'blocksOutside') continue;
      expect(mark.outside).not.toContain(mark.cell);
    }
    expect(marks.map((mark) => mark.cell)).not.toContain(id(6, 0));
  });
});

describe('the rule under the soundness oracle', () => {
  // Every hint-walk position of two boards and the corpus positions, checked one
  // mark at a time. The gate does the same over the corpus; this sweeps positions
  // the corpus does not contain, which is where a geometry error would show.
  const boards = ['Maho Yokota', 'Puzzle 2'];
  for (const name of boards) {
    it(`every mark is entailed across a walk of ${name}`, async () => {
      const puzzle = samplePuzzles.find((entry) => entry.name === name)!;
      const state = parsePuzzleString(puzzle.data);
      let checked = 0;
      for (let step = 0; step < 60; step += 1) {
        if (step % 3 === 0) {
          const marks = marksOf(state);
          for (const mark of marks) {
            const value = valueOf(mark)!;
            const verdict = checkEntailment(state, mark.cell, value);
            expect(
              verdict.kind,
              `${name} step ${step}: ${mark.kind} marks ${label(mark.cell)} ${value}`,
            ).toBe('entailed');
            checked += 1;
          }
        }
        const hint = await findNextHint(state);
        if (!hint) break;
        for (const cell of hint.resultCells) {
          state.cells[cell.row][cell.col] = hint.kind === 'place-star' ? 'star' : 'cross';
        }
      }
      expect(checked).toBeGreaterThan(20);
    }, 120_000);
  }
});

describe('the claims state what the bounds actually are', () => {
  it('passes validateClaims and recheckClaims on the Maho position', async () => {
    const state = mahoAfterFirstMove();
    const board = puzzleStateToBoardState(state);
    const apps = await A5Schema.apply({ state: board, puzzleState: state });
    expect(apps.length).toBeGreaterThan(0);
    for (const app of apps) {
      const structural = validateClaims(app.claims ?? [], app.deductions, board);
      expect(structural, `validateClaims on ${app.params.kind}`).toEqual([]);
      const markedStars = new Set(
        (app.claims ?? []).filter((claim) => claim.value === 'star' && claim.context !== true).map((claim) => claim.cell),
      );
      const premise = recheckClaims(board, app.claims ?? [], markedStars);
      expect(premise.map((problem) => `${problem.field}: ${problem.problem}`)).toEqual([]);
    }
  }, 60_000);

  it('states the band bound the argument rests on, not just the verdict', () => {
    // The reader's complaint, verbatim: the first version said "at least one of
    // R3C7 and R3C8 is a star ... assuming none is leaves region G with 1 cell",
    // which is a non sequitur — it never said why A and B's stars bear on G. The
    // sentence now walks the argument: what the band needs, what that forces the
    // group to place inside it, what the assumption costs, and what the mark is.
    const state = mahoAfterFirstMove();
    const board = puzzleStateToBoardState(state);
    const mark = findMark(state, 1, 6, 'setAssumption');
    expect(mark).toBeDefined();
    if (!mark || mark.kind !== 'setAssumption') return;
    const sentence = renderClaims(
      [
        {
          cell: mark.cell,
          value: 'cross',
          reason: {
            kind: 'setAssumption',
            band: mark.band,
            assumed: mark.assumedCells,
            regions: mark.regions,
            need: mark.need,
            groupRem: mark.groupRem,
            groupLower: mark.groupLower,
            outsideCap: mark.outsideCap,
            witness: mark.witness ?? undefined,
            chain: mark.chain,
          },
        },
      ],
      board,
    );

    // The band and its need.
    expect(sentence).toMatch(/Rows 1.2 need 4 stars/);
    // The group's own stars and the capacity of its out-of-band cells.
    expect(sentence).toMatch(/regions A and B hold 4 stars between them/);
    expect(sentence).toMatch(/outside rows 1.2 are R3C7 and R3C8/);
    expect(sentence).toMatch(/can take at most 1/);
    // The step that was missing: the share of the band the group must supply.
    expect(sentence).toMatch(/at least 3 of the band's 4 must be inside it/);

    // Numbered steps, lettered sub-steps, blank line between them.
    expect(sentence).toMatch(/^1\. Rows 1.2 need 4 stars/m);
    expect(sentence).toMatch(/^2\. Assume none of R3C7 and R3C8 is a star\.$/m);
    expect(sentence).toMatch(/^3\. /m);
    expect(sentence).toMatch(/\na\) /);
    expect(sentence).toMatch(/\n\nb\) /);

    // Each sub-step states the premise it uses: the region's remaining stars, the
    // band's need, or the others' stars and what their out-of-band cells can hold.
    expect(sentence).toMatch(/still need \d+ stars? and /);
    expect(sentence).toMatch(/can hold at most \d+ of them/);
    expect(sentence).toMatch(/has to fit exactly \d+ star/);
    expect(sentence).toMatch(/and must be a cross/);
  });

  it('never states a remaining count that the steps above it have changed', () => {
    // The reader's complaint about the first version: a step said "region G still
    // needs 1 star" after an earlier step had placed it. The narration now comes
    // from a per-mark derivation, so every count is computed on the position the
    // preceding marks produce. This replays that derivation and checks the
    // arithmetic of every `rem` the explanation quotes.
    const state = mahoAfterFirstMove();
    const board = puzzleStateToBoardState(state);
    const mark = findMark(state, 1, 6, 'setAssumption');
    if (!mark || mark.kind !== 'setAssumption') throw new Error('expected a setAssumption mark');
    const derivation = derivationFor(board, mark.assumedCells);
    expect(derivation.steps.length).toBeGreaterThan(3);

    // Stars already on the board, per region: the derivation is applied on top.
    const stars = new Map<number, number>();
    for (const region of board.regions) {
      stars.set(
        region.id,
        region.cells.filter((cell) => {
          const row = Math.floor(cell / 10);
          const col = cell % 10;
          return state.cells[row][col] === 'star';
        }).length,
      );
    }
    for (const step of derivation.steps) {
      if (step.kind === 'bandTaken') continue;
      const placed = stars.get(step.region) ?? 0;
      expect(step.rem, `step for region ${step.region} quotes a stale count`).toBe(
        board.starsPerRegion - placed,
      );
      if (step.kind === 'forced' && step.value === 'star') {
        stars.set(step.region, placed + step.cells.length);
      }
    }
  }, 60_000);

  it('stops at the first contradiction, and the conclusion names that unit', () => {
    const state = mahoAfterFirstMove();
    const board = puzzleStateToBoardState(state);
    const mark = findMark(state, 1, 6, 'setAssumption');
    if (!mark || mark.kind !== 'setAssumption') throw new Error('expected a setAssumption mark');
    const derivation = derivationFor(board, mark.assumedCells);
    expect(derivation.inconsistent).toBe(true);
    expect(derivation.witness).not.toBeNull();
    // The unit it names cannot be filled: fewer packable cells than stars needed.
    expect(derivation.witness!.capacity).toBeLessThan(derivation.witness!.needed);

    // And the rendered conclusion is that unit, not some other region.
    const sentence = renderClaims(
      [
        {
          cell: mark.cell,
          value: 'cross',
          reason: {
            kind: 'setAssumption',
            band: mark.band,
            assumed: mark.assumedCells,
            regions: mark.regions,
            need: mark.need,
            groupRem: mark.groupRem,
            groupLower: mark.groupLower,
            outsideCap: mark.outsideCap,
            witness: mark.witness ?? undefined,
            chain: mark.chain,
          },
        },
      ],
      board,
    );
    const witness = derivation.witness!;
    const unit =
      witness.kind === 'row'
        ? `row ${(witness.index ?? 0) + 1}`
        : witness.kind === 'column'
          ? `column ${(witness.index ?? 0) + 1}`
          : witness.kind === 'band'
            ? 'rows'
            : `region ${String.fromCharCode(65 + witness.region)}`;
    expect(sentence).toContain(unit);
    expect(sentence).toMatch(/can (hold|place) only (\d+)|can place at most/);
  }, 60_000);

  it('recheck rejects a bound whose numbers do not add up', () => {
    const state = mahoAfterFirstMove();
    const board = puzzleStateToBoardState(state);
    const mark = findMark(state, 1, 6, 'setAssumption');
    if (!mark || mark.kind !== 'setAssumption') throw new Error('expected a setAssumption mark');
    const claim = {
      cell: mark.cell,
      value: 'cross' as const,
      reason: {
        kind: 'setAssumption' as const,
        band: mark.band,
        assumed: mark.assumedCells,
        regions: mark.regions,
        need: mark.need,
        groupRem: mark.groupRem,
        // One star more than the cells can take: the sentence would claim a
        // stronger bound than the position supports.
        groupLower: mark.groupLower + 1,
        outsideCap: mark.outsideCap - 1,
        witness: mark.witness ?? undefined,
        chain: mark.chain,
      },
    };
    const problems: RecheckProblem[] = recheckClaims(board, [claim], new Set());
    expect(problems.map((problem) => problem.field)).toEqual(
      expect.arrayContaining(['setAssumption.outsideCap']),
    );
  });

  it('recheck rejects a bound that the board does not support', async () => {
    const state = mahoAfterFirstMove();
    const board = puzzleStateToBoardState(state);
    const marks = marksOf(state);
    const blocked = marks.find((mark) => mark.kind === 'blocksOutside');
    expect(blocked).toBeDefined();
    if (!blocked || blocked.kind !== 'blocksOutside') return;

    const claims = [
      {
        cell: blocked.cell,
        value: 'cross' as const,
        reason: {
          kind: 'bandOutside' as const,
          unit: { kind: 'region' as const, index: blocked.region },
          band: blocked.band,
          // One more star than the bound allows: the sentence would claim a
          // stronger premise than the position carries.
          inBandCap: blocked.inBandCap + 1,
          needed: blocked.outsideNeed - 1,
          outside: blocked.outside,
        },
      },
    ];
    const problems: RecheckProblem[] = recheckClaims(board, claims, new Set());
    expect(problems.map((problem) => problem.field)).toContain('bandOutside.inBandCap');
  }, 60_000);

  it('recomputes the same bound the mark states', () => {
    const state = mahoAfterFirstMove();
    const board: BoardState = puzzleStateToBoardState(state);
    const mark = findMark(state, 6, 1, 'blocksOutside');
    if (!mark || mark.kind !== 'blocksOutside') throw new Error('expected a blocksOutside mark');
    expect(bandCapacityCap(board, mark.band, mark.region)).toBe(mark.inBandCap);
  });
});

describe('the rule in the pipeline', () => {
  it('answers Maho Yokota hint 2 with a capacity bound, not with uniqueness', async () => {
    const state = mahoAfterFirstMove();
    const hint = await findNextHint(state);
    expect(hint).not.toBeNull();
    expect(lastSchemaPass.hit).toBe(A5_SCHEMA_ID);
    expect(hint!.id).toContain(A5_SCHEMA_ID);
    // The tier-5 fallback is what this replaces; it must not be what answers.
    expect(hint!.id).not.toContain('H1_allCompletions');
    expect(hint!.explanation).not.toMatch(/completion of this board/);
  }, 60_000);

  it('leaves the other tiers reachable: the walk still completes', async () => {
    const state = mahoAfterFirstMove();
    let exhaustive = 0;
    let hints = 0;
    for (let step = 0; step < 200; step += 1) {
      const hint = await findNextHint(state);
      if (!hint) break;
      hints += 1;
      if (hint.id.includes('H1_allCompletions')) exhaustive += 1;
      for (const cell of hint.resultCells) {
        state.cells[cell.row][cell.col] = hint.kind === 'place-star' ? 'star' : 'cross';
      }
    }
    // 99 marks remain after the first move: 20 stars plus the 79 crosses that
    // complete the board.
    expect(hints).toBe(99);
    expect(exhaustive).toBeLessThanOrEqual(1);
  }, 120_000);
});

describe('budget telemetry', () => {
  it('records what the run did, so silence can be told apart', () => {
    const state = mahoAfterFirstMove();
    marksOf(state);
    expect(lastBandCapacityRun.bands).toBeGreaterThan(0);
    expect(lastBandCapacityRun.bandsAnalysed).toBeGreaterThan(0);
    expect(lastBandCapacityRun.rounds).toBe(1);
    expect(lastBandCapacityRun.stoppedByBudget).toBe(false);
  });

  it('is silent under a budget it cannot meet, and says so', () => {
    const state = mahoAfterFirstMove();
    const board = puzzleStateToBoardState(state);
    let clock = 0;
    const marks = bandCapacityMarks(board, { budgetMs: 1, now: () => (clock += 1) });
    expect(marks).toEqual([]);
    expect(lastBandCapacityRun.stoppedByBudget).toBe(true);
  });

  it('confirms the assumption is inconsistent only where the position says so', () => {
    const state = mahoAfterFirstMove();
    const board = puzzleStateToBoardState(state);
    expect(assumptionIsInconsistent(board, [id(7, 8), id(6, 9), id(7, 9)])).toBe(true);
    // Two cells that are not both needed: assuming them to be crosses is fine.
    expect(assumptionIsInconsistent(board, [id(4, 0), id(4, 1)])).toBe(false);
  });
});
