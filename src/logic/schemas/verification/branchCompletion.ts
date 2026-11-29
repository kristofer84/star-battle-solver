/**
 * Completion verdicts for one cell split — the counting half of the deleted
 * `techniques/byAThread.ts`, restored where counting is allowed to happen.
 *
 * `G16_byAThread` splits one cell into a star case and a cross case and
 * propagates each to a fixed point. Propagation is local: a case can be
 * globally impossible without any of its four rules breaking. The extra
 * question a caller may ask is "how many complete boards does this case have?",
 * and only this module (and `schemaHintVerifier.ts`) is allowed to answer it —
 * a schema may not run a search (`helpers/packingCapacity.ts` states the rule).
 * So the branch pass in `runtime.ts` asks here, after the schema has handed back
 * its cases and before anything is rendered or emitted.
 *
 * The two readings of one verdict pair, from the old technique:
 *
 * - **Zero completions** — the case cannot be the case, so the opposite mark
 *   holds. This is a sound deduction on its own: no assumption about the puzzle
 *   having a unique solution is involved, and `verifyForcedCell` proves the same
 *   thing a second time from the same kind of count (opposite case: 0).
 * - **Exactly one versus more** — the case that leaves exactly one completion is
 *   the only one that keeps a single-solution board single, so it is the one the
 *   old technique forced. That reading assumes the board *has* one solution, and
 *   a board where it fires has at least three, so it is not a sound deduction:
 *   `verifyForcedCell` declines it by design (it proves a mark only when the
 *   opposite case has no completion), and the branch pass therefore reports it
 *   through {@link CellSplitJudgement.outcome} without turning it into a mark.
 *   See `runtime.ts` for the gate.
 *
 * Both readings come from the same search and the same `maxCount`. The count is
 * capped at 2 rather than the 1 `verifyForcedCell` uses, because the second
 * reading has to tell "exactly one" from "more than one", and `maxCount: 1`
 * cannot: a `cappedAtMax` flag on a cap of one says "at least one", not "more".
 * One extra solution is one extra branch of the same search, not a second
 * counter.
 *
 * Budget and timeout policy: the caller passes a total ceiling for the pass and a
 * ceiling per hypothesis. A count that hits either ceiling is `unknown` and
 * `unknown` is never evidence: it is not "no completion", it is not "one", and
 * it is not "more". A pass that runs out of budget stops asking and reports what
 * it already knows, which is still enough to act on a zero.
 */

import type { PuzzleState } from '../../../types/puzzle';
import type { SchemaBranch } from '../types';
import { countSolutionsAsync } from '../../search';
import { applyAssumption } from './schemaHintVerifier';

/**
 * What one case's completion count says. `unknown` covers every way the answer
 * can be missing — timeout, abort, a ceiling — so no caller has to enumerate
 * them.
 */
export type CompletionStatus = 'none' | 'one' | 'many' | 'unknown';

export interface CompletionVerdict {
  status: CompletionStatus;
  /** Solutions counted before the search stopped; `0` when it stopped early. */
  count: number;
  /** The search hit its ceiling, so `count` is not evidence. */
  timedOut: boolean;
}

/** Assumed value for one cell: the hypothesis a case stands for. */
export interface CellAssumption {
  row: number;
  col: number;
  value: 'star' | 'cross';
}

export interface CompletionVerdictOptions {
  /** Ceiling for this one count. */
  timeoutMs: number;
  /** Cancellation (Stop button / abandoned solve). */
  signal?: AbortSignal;
}

/**
 * How a split reads: the cell, and which case assumes a star and which a cross.
 */
export interface CellSplit {
  row: number;
  col: number;
  starIndex: number;
  crossIndex: number;
}

/**
 * The split shape the rule is defined for: two cases, one cell, opposite marks.
 *
 * Anything else is not a cell split and is left alone. A schedule of cases on
 * different cells (a unit enumeration, say) has no single hypothesis whose two
 * values the counting rule could compare.
 */
export function cellSplitOf(branches: SchemaBranch[], size: number): CellSplit | null {
  if (branches.length !== 2) return null;
  const hypotheses = branches.map((branch) => {
    if (branch.hypothesis.length !== 1) return null;
    const [hypothesis] = branch.hypothesis;
    if ('kind' in hypothesis) return null;
    return hypothesis;
  });
  const [first, second] = hypotheses;
  if (!first || !second) return null;
  if (first.cell !== second.cell) return null;
  if (first.type === second.type) return null;

  return {
    row: Math.floor(first.cell / size),
    col: first.cell % size,
    starIndex: first.type === 'forceStar' ? 0 : 1,
    crossIndex: first.type === 'forceStar' ? 1 : 0,
  };
}

/**
 * Count the completions of one case, capped at 2.
 *
 * The state is not mutated: `applyAssumption` clones the grid, the same way
 * `verifyForcedCell` applies the opposite assumption it tests.
 */
export async function countCompletions(
  state: PuzzleState,
  assumption: CellAssumption,
  options: CompletionVerdictOptions,
): Promise<CompletionVerdict> {
  const assumed = applyAssumption(
    state,
    { row: assumption.row, col: assumption.col },
    assumption.value,
  );
  if (!assumed) {
    // The cell is already marked with the other value: the hypothesis is not the
    // board's, but counting cannot say why. Not evidence.
    return { status: 'unknown', count: 0, timedOut: false };
  }

  const result = await countSolutionsAsync(assumed, {
    maxCount: 2,
    timeoutMs: options.timeoutMs,
    signal: options.signal,
    yieldEveryMs: 16,
  });

  const timedOut = result.timedOut || result.aborted;
  if (timedOut) return { status: 'unknown', count: result.count, timedOut: true };

  const status: CompletionStatus =
    result.count === 0 ? 'none' : result.count === 1 ? 'one' : 'many';
  return { status, count: result.count, timedOut: false };
}

/** What the counting said about a split, and what the branch pass may do with it. */
export interface CellSplitJudgement {
  /**
   * The branches, with a case that has no completion marked dead so the
   * resolvers in `branchResolver.ts` treat it like a case that died in
   * propagation. Untouched for every other outcome.
   */
  branches: SchemaBranch[];
  /** Status per branch index; `unknown` where the count was not made. */
  statuses: CompletionStatus[];
  /** Cases actually counted (0, 1 or 2). */
  counted: number;
  /**
   * `no-completion` when a case cannot be the case, `unique-case` when one case
   * leaves exactly one completion and the other more (reported, not acted on),
   * `null` when the counting decided nothing.
   */
  outcome: 'no-completion' | 'unique-case' | null;
}

export interface CellSplitJudgeOptions {
  /** Wall-clock ceiling for the whole judgement, both counts included. */
  budgetMs: number;
  /** Ceiling for one count. */
  perCheckTimeoutMs: number;
  signal?: AbortSignal | null;
}

/**
 * Why a case is dead, in the words the `branchCase` explanation template expects
 * after its colon: a clause, not a sentence. The template already names the cell
 * and the assumed value before the colon, so this clause does not repeat them.
 */
function noCompletionReason(): string {
  return 'a full search finds no completion with that mark';
}

/**
 * Ask for a completion verdict per surviving case and fold a definitive one into
 * the branches.
 *
 * A case that already died in propagation is left exactly as the schema wrote
 * it: that contradiction names the rule that broke, which reads better than a
 * count, and the marks are the same either way, so nothing is counted.
 */
export async function judgeCellSplit(
  state: PuzzleState,
  branches: SchemaBranch[],
  options: CellSplitJudgeOptions,
): Promise<CellSplitJudgement> {
  const statuses: CompletionStatus[] = branches.map(() => 'unknown');
  const decidedNothing: CellSplitJudgement = {
    branches,
    statuses,
    counted: 0,
    outcome: null,
  };

  const split = cellSplitOf(branches, state.def.size);
  if (!split) return decidedNothing;
  if (branches.some((branch) => branch.contradiction)) return decidedNothing;

  const startTime = performance.now();
  let counted = 0;
  const cases: Array<[number, 'star' | 'cross']> = [
    [split.starIndex, 'star'],
    [split.crossIndex, 'cross'],
  ];

  for (const [index, value] of cases) {
    if (options.signal?.aborted) break;
    const remaining = options.budgetMs - (performance.now() - startTime);
    if (remaining <= 0) break;

    const verdict = await countCompletions(
      state,
      { row: split.row, col: split.col, value },
      { timeoutMs: Math.min(options.perCheckTimeoutMs, remaining), signal: options.signal ?? undefined },
    );
    statuses[index] = verdict.status;
    counted += 1;
  }

  // Zero completions is evidence by itself, and it is the only reading that is:
  // the case cannot be the case, whatever the other case does (including when
  // the other case is `unknown`, a timeout, or also empty).
  let annotated = branches;
  let outcome: CellSplitJudgement['outcome'] = null;

  branches.forEach((branch, index) => {
    if (statuses[index] !== 'none') return;
    if (annotated === branches) annotated = [...branches];
    annotated[index] = { ...branch, contradiction: noCompletionReason() };
    outcome = 'no-completion';
  });

  if (outcome === null) {
    const unique = statuses.findIndex((status) => status === 'one');
    const several = statuses.findIndex((status) => status === 'many');
    if (unique !== -1 && several !== -1) outcome = 'unique-case';
  }

  return { branches: annotated, statuses, counted, outcome };
}
