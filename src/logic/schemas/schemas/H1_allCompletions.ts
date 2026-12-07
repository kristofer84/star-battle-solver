/**
 * H1 – Capped exhaustive enumeration.
 *
 * The last tier, and the only rule in the solver that is not local. Every rule
 * above it argues from a unit, a band, a block or a pattern; this one enumerates
 * the board's completions and keeps what *all of them* agree on. It exists
 * because two bundled boards stall with provable cells left and the subsystem
 * sweep in the handoff (`specs/soundness-gate.md` §6/§7) measured that no local family reaches
 * them: a rule-shaped fragment needs 84 cells and 0.3-18 s, while one completion
 * enumeration is 1.6 ms.
 *
 * ## The soundness rule, stated once
 *
 * A mark is emitted only when the enumeration **terminated** (did not hit the
 * completion cap, the clock or cancellation) **and** every completion it found
 * agrees on that cell. A truncated enumeration is a sample of the completions,
 * and agreement inside a sample says nothing about the boards it did not see, so
 * a capped run emits *nothing* — not the agreement it observed, not "probably".
 * That is why `enumeratedAgreement` reports `exhaustive` separately from the
 * marks: the flag is the premise, and the emitter refuses to use the marks
 * without it.
 *
 * ## What the sentence says
 *
 * Not a rule name. Each claim's sentence is "all N completions of this board
 * place a star at RrCc" (or "leave it without a star"), because that is exactly
 * what was checked. A user reading it is told the board was enumerated and how
 * many boards there were, which is a stronger and more honest statement than
 * "a counting rule applies".
 *
 * ## Why the cap is 200
 *
 * Measured, not hoped for (`scripts/probeEnumCost.mts`, and the numbers are
 * restated in `tests/allCompletions.test.ts`):
 *
 *   - all 707 positions of the seven bundled hint walks (seven boards, every
 *     step), all nine soundness-corpus positions, and the empty example board
 *     have exactly **one** completion. The cap never binds there: the cost is
 *     0.02-16 ms at cap 200, and identical at cap 32;
 *   - the two stall positions have 1 completion each, and caps 32, 64, 128, 256
 *     and 512 all agree on every one of the 99 (Maho Yokota) and 74 (Puzzle 5)
 *     cells, so a larger cap buys nothing on the boards we ship;
 *   - on a board built to have thousands of completions (every column its own
 *     region), enumerating 200 boards costs 2.3 ms and 1000 costs 6.4 ms, so 200
 *     is ~100x inside the pass's 400 ms budget even at the cap; on that board the
 *     cap binds and the pass stays silent instead of guessing, which is the
 *     trade: hints on ambiguous boards, bounded cost everywhere.
 *
 * The cap is therefore several times more than any shipped board needs, and the
 * wall-clock ceiling ({@link EXHAUSTIVE_TIMEOUT_MS}) is the second bound for a
 * board where even 200 completions are expensive.
 *
 * ## Where it runs
 *
 * Not in the plain pass. A plain schema is asked at every position, and this one
 * would answer almost every position (a unique puzzle has one completion, so all
 * of its undecided cells are agreed) — it would shadow the branch pass and every
 * rule below it, turning a step-by-step solve into a dump of proved cells. It is
 * registered (`exhaustiveOnly`) so the soundness gate sees it through
 * `schema.apply`, but the plain and collection passes skip it and
 * `findExhaustiveApplication` in `runtime.ts` runs it as tier 4, after the branch
 * pass has declined the position.
 */

import type { PuzzleState } from '../../../types/puzzle';
import type { CellId } from '../model/types';
import type { CellClaim } from '../explanation/claims';
import type { Schema, SchemaApplication, SchemaContext } from '../types';
import { enumerateCompletions } from '../../search';

export const H1_SCHEMA_ID = 'H1_allCompletions';

/**
 * Completions enumerated before the pass gives up.
 *
 * See the module comment: shipped boards have one, and 32..512 agree on the same
 * cells at both stalls, so this is headroom rather than a tuning knob. A run that
 * reaches it emits nothing.
 */
export const EXHAUSTIVE_COMPLETION_CAP = 200;

/**
 * Deterministic work budget for one enumeration, in search nodes.
 *
 * The real bound. It replaced a 250 ms ceiling that decided whether the tier
 * emitted anything: under load the enumeration did not finish, the run counted as
 * non-exhaustive, and the marks disappeared. Nodes are a property of the position,
 * so the same position answers the same way on a busy box and an idle one.
 */
export const EXHAUSTIVE_NODE_BUDGET = 200_000;

/**
 * Wall-clock valve for one enumeration, far above what a bounded run costs. The
 * tier-4 pass also clamps this to its own remaining budget.
 */
export const EXHAUSTIVE_TIMEOUT_MS = 5_000;

/** One cell the enumeration decided, with the value every completion agrees on. */
export interface AgreedMark {
  cell: CellId;
  value: 'star' | 'cross';
}

/** What one enumeration proved, and whether it may be believed. */
export interface EnumeratedAgreement {
  /** Completions found. Zero means the position has none (an inconsistent board). */
  completions: number;
  /** True only when the enumeration stopped on its own. */
  exhaustive: boolean;
  /** Cells every completion agrees on, in row-major cell order. */
  marks: AgreedMark[];
  timedOut: boolean;
  cappedAtMax: boolean;
  aborted: boolean;
}

export interface EnumerateMarksOptions {
  /** Completions to enumerate. Defaults to {@link EXHAUSTIVE_COMPLETION_CAP}. */
  maxCount?: number;
  /** Defaults to {@link EXHAUSTIVE_TIMEOUT_MS}. A valve, not the bound. */
  timeoutMs?: number;
  /** Defaults to {@link EXHAUSTIVE_NODE_BUDGET}. The bound that decides. */
  maxNodes?: number;
  signal?: AbortSignal | null;
}

/**
 * Enumerate the board's completions and return what every one of them agrees on.
 *
 * Pure and verifier-free, so the soundness gate can call the same code the
 * runtime does. The marks are only meaningful when `exhaustive` is true; callers
 * that emit must read both.
 */
export function enumeratedAgreement(
  state: PuzzleState,
  options: EnumerateMarksOptions = {},
): EnumeratedAgreement {
  const size = state.def.size;
  const cellCount = size * size;
  const result = enumerateCompletions(state, {
    maxCount: options.maxCount ?? EXHAUSTIVE_COMPLETION_CAP,
    timeoutMs: options.timeoutMs ?? EXHAUSTIVE_TIMEOUT_MS,
    maxNodes: options.maxNodes ?? EXHAUSTIVE_NODE_BUDGET,
    signal: options.signal ?? null,
  });

  // A cell is a star in every completion or in none. Counting star occurrences
  // over the enumerated boards is that test, and it needs no per-cell search.
  const starCounts = new Int32Array(cellCount);
  for (const completion of result.completions) {
    for (const cell of completion) starCounts[cell] += 1;
  }

  const marks: AgreedMark[] = [];
  const total = result.completions.length;
  if (result.exhaustive && total > 0) {
    for (let cell = 0; cell < cellCount; cell += 1) {
      const row = Math.floor(cell / size);
      const col = cell % size;
      if (state.cells[row][col] !== 'empty') continue;
      if (starCounts[cell] === total) marks.push({ cell, value: 'star' });
      else if (starCounts[cell] === 0) marks.push({ cell, value: 'cross' });
    }
  }

  return {
    completions: total,
    exhaustive: result.exhaustive,
    marks,
    timedOut: result.timedOut,
    cappedAtMax: result.cappedAtMax,
    aborted: result.aborted,
  };
}

/**
 * The schema application for one enumeration, or `null` when there is nothing
 * that may be emitted: not exhaustive, no completion, or nothing agreed.
 */
export function allCompletionsApplication(
  state: PuzzleState,
  options: EnumerateMarksOptions = {},
): SchemaApplication | null {
  return applicationFromAgreement(enumeratedAgreement(state, options));
}

/**
 * Build the application from an agreement that has already been computed.
 *
 * Split from {@link allCompletionsApplication} so a caller that needs the raw
 * flags (the runtime records why the pass stayed silent) does not pay for a
 * second enumeration to get the marks.
 */
export function applicationFromAgreement(
  agreement: EnumeratedAgreement,
): SchemaApplication | null {
  if (!agreement.exhaustive) return null;
  // A board with no completion has nothing to agree over. A star claim there
  // would be vacuously forced (every cell is "forced" in an inconsistent
  // position), which is the vacuous-proof trap `verifyForcedCell` guards
  // separately; declining here is the same rule at the source.
  if (agreement.completions === 0) return null;
  if (agreement.marks.length === 0) return null;

  const cells = agreement.marks.map((mark) => mark.cell);
  const claims: CellClaim[] = agreement.marks.map((mark) => ({
    cell: mark.cell,
    value: mark.value,
    reason: { kind: 'allCompletions', completions: agreement.completions, cells },
  }));

  return {
    schemaId: H1_SCHEMA_ID,
    params: { completions: agreement.completions, marks: agreement.marks.length },
    deductions: agreement.marks.map((mark) => ({
      cell: mark.cell,
      type: mark.value === 'star' ? ('forceStar' as const) : ('forceEmpty' as const),
    })),
    claims,
  };
}

/**
 * The registered schema. `apply` is the gate's entry point (it is skipped by the
 * plain and collection passes; see the module comment); the runtime calls
 * {@link allCompletionsApplication} directly so it can pass its own budget.
 */
export const H1Schema: Schema = {
  id: H1_SCHEMA_ID,
  kind: 'core',
  // Tier 5 is the guide's "Uniqueness" tier, which is what this rule is: it
  // reasons about the board's completions, not about a unit.
  tier: 5,
  priority: 0,
  exhaustiveOnly: true,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    // Enumeration needs the puzzle-level state; a context without one cannot be
    // enumerated and must not guess.
    if (!ctx.puzzleState) return [];
    const app = allCompletionsApplication(ctx.puzzleState);
    return app ? [app] : [];
  },
};
