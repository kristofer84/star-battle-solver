/**
 * Runtime schema application system
 * Integrates with the existing solver hint system
 */

import type { PuzzleState } from '../../types/puzzle';
import type { HintHighlight } from '../../types/hints';
import { puzzleStateToBoardState } from './model/state';
import type { BoardState } from './model/types';
import { getAllSchemas, getBranchSchemas } from './registry';
import type { Deduction, SchemaApplication, SchemaBranch, SchemaContext, SchemaDeduction } from './types';
import { commonDeductions, deadHypothesisDeductions } from './branchResolver';
import { judgeCellSplit } from './verification/branchCompletion';
import { renderClaims } from './explanation/render';
import type { CellClaim } from './explanation/claims';
import { validateClaims } from './explanation/validate';
import { recheckClaims } from './explanation/recheck';
import { claimHighlights } from './explanation/highlights';
import { clearPackingCache } from './helpers/blockPacking';
import {
  EXHAUSTIVE_COMPLETION_CAP,
  EXHAUSTIVE_TIMEOUT_MS,
  applicationFromAgreement,
  enumeratedAgreement,
} from './schemas/H1_allCompletions';
import type { SolverContext } from '../solverContext';
import { contextNow, resolveSolverContext } from '../solverContext';

/**
 * Tier 3 gate: run branch-capable schemas when no plain schema fires.
 *
 * On since the first branch schema landed (`G16_byAThread`, the port of the
 * deleted `techniques/byAThread.ts`); `getBranchSchemas()` is no longer empty.
 * It stays a separate pass on purpose: a branch schema propagates every
 * hypothesis it enumerates, which is an order of magnitude more work than a
 * counting rule, so it only runs once the cheap tiers are exhausted.
 *
 * Measured on the published example board (complete solve, 67 hints), flag off
 * vs flag on in the same tree: the hint sequence is byte-identical, same
 * techniques and same cells, because a plain schema fires first on every
 * position there. The pass itself costs a median 5 ms and at most 54 ms per
 * position (69 positions, 0.66 s total) when it is called on every position;
 * the pipeline only calls it when the plain pass found nothing.
 */
export const BRANCH_SCHEMAS_ENABLED = true;

/** Budget for the branch pass, same order of magnitude as the plain pass. */
const BRANCH_BUDGET_MS = 10_000;

/**
 * Plain-pass time held back so tier 3 has a turn.
 *
 * Without it the reservation is nominal: at the example board's stall the plain
 * pass spent 516-620 ms against a 500 ms budget, `Math.max(0, start + 500 - now)`
 * evaluated to 0, and the one mark tier 3 could prove (a star at R3C6, in 19 ms)
 * never got asked for, so the hint was null.
 */
const BRANCH_RESERVE_MS = 200;

/**
 * Extra wall time one branch pass may spend on completion verdicts
 * (`verification/branchCompletion.ts`), on top of what the schema spent
 * propagating its cases. Separate from {@link BRANCH_BUDGET_MS} because it is
 * search time, not schema time: the schema is done when this starts, and the
 * cap keeps a hard position from turning a 500 ms miss into a multi-second one.
 */
const VERDICT_BUDGET_MS = 5_000;

/**
 * Ceiling for one completion count. A count that hits it is `unknown`, never
 * evidence, so this trades hints on hard positions for a bounded pass.
 */
const VERDICT_CHECK_TIMEOUT_MS = 2_000;

/**
 * Wall-clock budget for the tier-4 exhaustive pass, measured from its own start.
 *
 * The plain pass holds back {@link BRANCH_RESERVE_MS} so the branch pass gets its
 * 500 ms, and the branch pass measures its slice from its own start; this pass
 * does the same. Adding it cannot starve the branch pass (that pass is untouched)
 * and the branch pass cannot starve it (this budget starts when the branch pass
 * is done), which is the accounting `tests/regressions/branchPassBudget.test.ts`
 * pins for tier 3.
 *
 * The number is far above the measured cost, on purpose: an enumeration of the
 * shipped boards is 0.02-16 ms at the completion cap (see
 * `schemas/H1_allCompletions.ts` for the measurements). The budget exists for a
 * board where 200 completions are expensive, and a pass that runs out of it emits
 * nothing, so it trades hints for a bounded attempt instead of an unbounded one.
 */
const EXHAUSTIVE_BUDGET_MS = 400;

/**
 * Wall-clock valve for one plain pass over the schema list.
 *
 * It is a valve, not a budget. It was 500 ms, which made *which schema answered*
 * a property of the machine: under load the pass stopped at 37 of 53 schemas and a
 * different rule answered, so hint sequences (and every test that pins one) moved.
 * A full pass costs about 0.6 s on this host, so 10 s cannot bind in normal play
 * while still stopping a pathological position.
 */
const PLAIN_PASS_BUDGET_MS = 10_000;

export interface SchemaSearchOptions {
  /**
   * Override {@link BRANCH_SCHEMAS_ENABLED}. Production callers pass nothing;
   * tests use it to exercise the branch path while the flag is still off.
   */
  branchSchemasEnabled?: boolean;
  /**
   * Absolute `performance.now()` deadline shared by the plain pass, the branch
   * pass and the collection pass of a single hint attempt. The technique wrapper
   * sets one so an attempt cannot spend one budget per pass; without it each
   * pass had its own, and the collection pass had none at all.
   */
  deadline?: number;
  /**
   * The host context: progress label, clock, solve signal. Resolved from the
   * active scope when omitted, so a caller that only wants a deadline keeps
   * working.
   */
  context?: SolverContext;
}

/**
 * Build schema narrative (explanation + visual highlights), without forcing moves.
 *
 * The only source of hint prose is the application's typed claims: every schema
 * states each mark as a `CellClaim`, and `renderClaims` writes one sentence per
 * claim. An application whose claims disagree with its deductions (or which
 * carries no claims at all) narrates nothing, because the alternative - a
 * second, untyped description - is what let six wrong explanations ship in
 * 2026-11.
 */
export function buildSchemaNarrative(
  app: SchemaApplication,
  state: PuzzleState
): { baseExplanation: string; baseHighlights?: HintHighlight } {
  const ctx: SchemaContext = { state: puzzleStateToBoardState(state), puzzleState: state };
  if (!app.claims || app.claims.length === 0) {
    return { baseExplanation: '', baseHighlights: undefined };
  }
  if (claimProblems(app, ctx.state).length > 0) {
    return { baseExplanation: '', baseHighlights: undefined };
  }

  return {
    baseExplanation: renderClaims(app.claims, ctx.state),
    baseHighlights: claimHighlights(app.claims, ctx.state),
  };
}

/**
 * Claims whose stated numbers disagree with the board, dropped by the last pass.
 *
 * `validateClaims` checks the shape of a claim; `recheckClaims` recomputes the
 * numbers the sentence puts in a clause. An application that fails either is
 * dropped, because a hint that misstates its own premise is the failure this
 * layer exists to prevent (the 2026-11 reports: a band figure that ignored
 * placed stars, a lower bound stated as an exact quota). The list is a signal,
 * not a log: `tests/schemaSoundness.test.ts` asserts it stays empty on the
 * corpus, so a schema that starts lying shows up as a named entry.
 */
export const lastRecheckDrops: Array<{ schemaId: string; problems: string[] }> = [];

/** Why an application must not be narrated, from its claims and the board. */
export function claimProblems(app: SchemaApplication, board: BoardState): string[] {
  if (!app.claims || app.claims.length === 0) return [];
  const problems = validateClaims(app.claims, app.deductions, board).map(
    (problem) => `validate: ${problem.problem}`,
  );
  const markedStars = new Set(
    app.claims.filter((claim) => claim.context !== true && claim.value === 'star').map((claim) => claim.cell),
  );
  for (const problem of recheckClaims(board, app.claims, markedStars)) {
    problems.push(`recheck: ${problem.field} ${problem.problem}`);
  }
  return problems;
}

/**
 * Per-schema timing of the last plain schema pass, in milliseconds, keyed by
 * schema id. Filled by {@link findBestSchemaApplication}; read by
 * `scripts/schemaPerf.mts` and by the `SCHEMA_DEBUG=1` dump below. Mutated in
 * place so importers keep a live view; cleared at the start of each pass.
 */
export const lastSchemaTimings: Record<string, number> = {};

/** How the last plain pass ended: wall time, schemas tried, budget state. */
export const lastSchemaPass: {
  totalMs: number;
  /** The plain schema loop alone, without the tier-3 branch pass. */
  plainMs: number;
  schemasChecked: number;
  stoppedByBudget: boolean;
  hit: string | null;
} = { totalMs: 0, plainMs: 0, schemasChecked: 0, stoppedByBudget: false, hit: null };

/**
 * How the last branch pass ended, including what the completion verdicts said.
 *
 * `outcomes` is the only place a `unique-case` verdict is visible: the branch
 * pass does not turn that reading into a mark (see
 * `verification/branchCompletion.ts`), so without this record there would be no
 * trace that the counting half of the old by-a-thread technique ran and what it
 * found. Read by the tests and by `SCHEMA_DEBUG=1`.
 */
export const lastBranchPass: {
  totalMs: number;
  /** Cases counted by the completion verdicts in this pass. */
  counted: number;
  /** Per-schema verdict outcomes, e.g. `G16_byAThread:no-completion`. */
  outcomes: string[];
  stoppedByBudget: boolean;
  hit: string | null;
  /**
   * Budget the pass was given. Recorded because it is exactly the quantity that
   * used to be computed from the plain pass's start time: a plain pass that ran
   * past its own 500 ms left this pass 0 ms, so a provable mark was never asked
   * for and `findNextHint` returned null over a solvable position.
   */
  budgetMs: number;
} = { totalMs: 0, counted: 0, outcomes: [], stoppedByBudget: false, hit: null, budgetMs: 0 };

/**
 * How the last tier-4 exhaustive pass ended.
 *
 * The pass is silent in three very different situations (not exhaustive, no
 * completion, nothing agreed) and they are indistinguishable from the outside,
 * which is exactly the kind of silence that used to hide this layer's bugs. The
 * record is what the tests read to tell them apart.
 */
export const lastExhaustivePass: {
  totalMs: number;
  /** Completions enumerated; `0` when the pass did not get an answer. */
  completions: number;
  /** True only when the enumeration terminated on its own. */
  exhaustive: boolean;
  /** Marks the enumeration proved. */
  marks: number;
  /** Why the pass emitted nothing, when it did not. */
  silentBecause: 'not-exhaustive' | 'no-completion' | 'nothing-agreed' | 'budget' | null;
  hit: string | null;
  budgetMs: number;
} = {
  totalMs: 0,
  completions: 0,
  exhaustive: false,
  marks: 0,
  silentBecause: null,
  hit: null,
  budgetMs: 0,
};

function resetExhaustivePass(): void {
  lastExhaustivePass.totalMs = 0;
  lastExhaustivePass.completions = 0;
  lastExhaustivePass.exhaustive = false;
  lastExhaustivePass.marks = 0;
  lastExhaustivePass.silentBecause = null;
  lastExhaustivePass.hit = null;
  lastExhaustivePass.budgetMs = 0;
}

function resetBranchPass(): void {
  lastBranchPass.totalMs = 0;
  lastBranchPass.counted = 0;
  lastBranchPass.outcomes = [];
  lastBranchPass.stoppedByBudget = false;
  lastBranchPass.hit = null;
  lastBranchPass.budgetMs = 0;
}

function resetSchemaTimings(): void {
  for (const key of Object.keys(lastSchemaTimings)) delete lastSchemaTimings[key];
}

function dumpSchemaTimings(): void {
  if (typeof process === 'undefined' || process.env?.SCHEMA_DEBUG !== '1') return;
  const rows = Object.entries(lastSchemaTimings).sort((a, b) => b[1] - a[1]);
  console.debug(
    `[schema] pass ${lastSchemaPass.totalMs.toFixed(1)}ms (plain ${lastSchemaPass.plainMs.toFixed(1)}ms) ` +
    `over ${lastSchemaPass.schemasChecked} schemas, ` +
    `budget stop: ${lastSchemaPass.stoppedByBudget}, hit: ${lastSchemaPass.hit ?? 'none'}`,
  );
  for (const [id, ms] of rows) console.debug(`[schema]   ${id} ${ms.toFixed(2)}ms`);
}

/**
 * Keep only the claims whose mark survived deduction filtering, plus the context
 * claims.
 *
 * The passes below drop a deduction for a cell that is already settled, so the
 * application they return marks fewer cells than the schema originally stated.
 * Leaving the claims untouched makes `validateClaims` reject the application
 * ("mark claim has no deduction") and the hint falls back to the generic
 * technique sentence; this keeps the two lists describing the same marks.
 */
function filterClaims(app: SchemaApplication): SchemaApplication {
  if (!app.claims || app.claims.length === 0) return app;
  const marks = new Set(
    app.deductions
      .filter((deduction): deduction is Deduction => !('kind' in deduction))
      .map((deduction) => deduction.cell),
  );
  return {
    ...app,
    claims: app.claims.filter((claim) => claim.context === true || marks.has(claim.cell)),
  };
}

/**
 * Whether any cell on this board is still undecided.
 *
 * Every application this pass can return carries at least one cell deduction,
 * and a cell deduction is only interesting where the cell is undecided: the
 * filter below drops marks on cells that already hold a value. So a board with
 * no undecided cell cannot produce an application here, and the pass can skip
 * the whole schema list.
 */
function hasUndecidedCell(state: PuzzleState): boolean {
  for (const row of state.cells) {
    for (const cell of row) {
      if (cell === 'empty') return true;
    }
  }
  return false;
}

/**
 * Find the best schema application (candidate deductions + narrative).
 *
 * IMPORTANT: This does NOT emit forced moves directly. The technique wrapper
 * must verify forcedness before returning a user hint.
 */
export async function findBestSchemaApplication(
  state: PuzzleState,
  options: SchemaSearchOptions = {},
): Promise<{ app: SchemaApplication; baseExplanation: string; baseHighlights?: HintHighlight } | null> {
  // A complete board has nothing left to mark, and this pass only returns
  // applications that mark a cell (see the filter below), so the answer is null
  // without touching a schema. This is not just a shortcut: before it, a
  // finished board paid the whole pass, including G29's combinatorial matching
  // (3.2 s) and the tier-3 branch pass, on every hint attempt that reached the
  // end of a solve.
  if (!hasUndecidedCell(state)) {
    lastSchemaPass.totalMs = 0;
    lastSchemaPass.plainMs = 0;
    lastSchemaPass.schemasChecked = 0;
    lastSchemaPass.stoppedByBudget = false;
    lastSchemaPass.hit = null;
    return null;
  }

  const host = resolveSolverContext(options.context);
  const now = () => contextNow(host);
  const startTime = now();
  const schemaTimings = lastSchemaTimings;
  const schemaApplicationCounts: Record<string, number> = {};
  let totalSchemasChecked = 0;
  const sharedDeadline = options.deadline ?? Number.POSITIVE_INFINITY;
  // The plain pass may stop anywhere between two schemas, so one slow schema can
  // run it past its own budget (measured at the example board's stall: 516 ms of
  // a 500 ms budget, 38 of 53 schemas). Reserving the branch pass's slice here is
  // what keeps that overshoot from starving tier 3, which is where the only
  // available mark was on that position.
  const deadline = Math.min(startTime + PLAIN_PASS_BUDGET_MS, sharedDeadline - BRANCH_RESERVE_MS);
  const signal = host.signal ?? null;

  resetSchemaTimings();
  lastSchemaPass.schemasChecked = 0;
  lastSchemaPass.plainMs = 0;
  lastSchemaPass.stoppedByBudget = false;
  lastSchemaPass.hit = null;

  // Clear packing cache at start of each schema application
  // (state has changed, so previous cache entries are invalid)
  clearPackingCache();

  // Convert to board state
  const boardState = puzzleStateToBoardState(state);
  // Create schema context
  const ctx: SchemaContext = {
    state: boardState,
    puzzleState: state,
  };

  // Apply schemas with timing + hard global budget
  const allSchemas = getAllSchemas();

  // The label the caller was showing, restored when the pass ends so the
  // spinner goes back to the technique name after a partial schema label.
  const originalProgress = host.progress?.() ?? null;

  const finish = <T>(value: T): T => {
    host.onProgress?.(originalProgress);
    lastSchemaPass.totalMs = now() - startTime;
    // The plain loop is the whole pass unless the branch pass ran after it.
    if (lastSchemaPass.plainMs === 0) lastSchemaPass.plainMs = lastSchemaPass.totalMs;
    lastSchemaPass.schemasChecked = totalSchemasChecked;
    dumpSchemaTimings();
    return value;
  };

  for (const schema of allSchemas) {
    // The exhaustive tier is not a plain rule: it answers almost every position
    // (a unique puzzle has one completion, so every undecided cell is decided),
    // and running it here would shadow the branch pass and every rule below it.
    // See `findExhaustiveApplication` for where it does run.
    if (schema.exhaustiveOnly) continue;
    if (signal?.aborted) {
      return finish(null);
    }
    // Checked before the schema runs, not only after it: the old check let one
    // more schema start once the budget was already spent.
    if (now() > deadline) {
      lastSchemaPass.stoppedByBudget = true;
      break;
    }
    totalSchemasChecked++;
    const schemaStartTime = now();

    // Update UI to show current schema being tested
    host.onProgress?.(`Schema: ${schema.id}`);
    
    // No frame yield per schema. This loop used to await two `requestAnimationFrame`
    // turns every third schema; on a full pass that is 24 macrotasks of latency in
    // the middle of a synchronous enumeration, and none of them buys a paint the
    // technique-level yield in `findNextHint` does not already give. Cancellation
    // is checked below and inside `schema.apply` through the solve signal.
    if (signal?.aborted) {
      return finish(null);
    }
    
    try {
      let applications = await schema.apply(ctx);
      const schemaTime = now() - schemaStartTime;
      schemaTimings[schema.id] = schemaTime;
      schemaApplicationCounts[schema.id] = applications.length;

      // Drop an application whose deductions are not all still new. A partially
      // satisfied application keeps its full explanation while only the surviving
      // cells are marked, so the hint says "both cells must be stars: R1C7 and
      // R1C9" and then marks one. If any cell in the application is already
      // settled, the explanation no longer describes the position; the schema can
      // produce it intact on a later call.
      applications = applications.filter(app =>
        app.deductions.every(ded => {
          if ('kind' in ded) return true;
          const row = Math.floor(ded.cell / state.def.size);
          const col = ded.cell % state.def.size;
          return state.cells[row][col] === 'empty';
        })
      );

      // Filter deductions immediately (so we can early-exit on real work)
      applications = applications
        .map(app => filterClaims({
          ...app,
          deductions: app.deductions.filter(ded => {
            if ('kind' in ded) return true;
            const row = Math.floor(ded.cell / state.def.size);
            const col = ded.cell % state.def.size;
            const cur = state.cells[row][col];
            if (ded.type === 'forceStar' && (cur === 'star' || cur === 'cross')) return false;
            if (ded.type === 'forceEmpty' && (cur === 'cross' || cur === 'star')) return false;
            return true;
          }),
        }))
        .filter(app => app.deductions.length > 0)
        // This pass exists to produce one verified cell mark, and the verifier
        // can only prove a cell. An application that states bounds over cells
        // and no cell mark (G3_lockedLine's area relation, G4_adjacentUnits'
        // exclusive set, G35_forcedPlacement's projections) cannot become a
        // hint here, so it must not stop the pass: before this guard such a
        // schema shadowed every later schema *and* the tier-3 branch pass,
        // which is where its facts get used (G28_lineCaseSplit reads G35's
        // projections directly). Those applications still reach the collection
        // pass, `getAllSchemaApplications`, unfiltered.
        .filter(app => app.deductions.some(ded => !('kind' in ded)));

      if (applications.length > 0) {
        const app = applications[0];
        const { baseExplanation, baseHighlights } = buildSchemaNarrative(app, state);
        lastSchemaPass.hit = schema.id;
        return finish({ app, baseExplanation, baseHighlights });
      }
    } catch (error) {
      const schemaTime = now() - schemaStartTime;
      schemaTimings[schema.id] = schemaTime;
      schemaApplicationCounts[schema.id] = 0;
      console.warn(`Error applying schema ${schema.id}:`, error);
    }

  }

  // Tier 3: no plain schema fired, so give branch schemas a turn.
  lastSchemaPass.plainMs = now() - startTime;
  if (options.branchSchemasEnabled ?? BRANCH_SCHEMAS_ENABLED) {
    // Measured from the branch pass's own start, not the plain pass's: anchoring
    // it at `startTime` meant a plain pass that used its whole budget left this
    // pass 0 ms, and a provable star was dropped because nobody asked for it
    // (`findBranchSchemaApplication` answers that position in 19-26 ms).
    const branchStart = now();
    const budgetMs = Math.max(0, Math.min(sharedDeadline - branchStart, BRANCH_BUDGET_MS));
    const branchApp = await findBranchSchemaApplication(state, ctx, { signal, budgetMs, context: host });
    if (branchApp) {
      const { baseExplanation, baseHighlights } = buildSchemaNarrative(branchApp, state);
      lastSchemaPass.hit = branchApp.schemaId;
      return finish({ app: branchApp, baseExplanation, baseHighlights });
    }
  }

  // Tier 4: the capped exhaustive tier. Last, because it is the strongest and the
  // least explanatory: every rule that reasons locally has already declined the
  // position, and what is left can only be decided by enumerating the board's
  // completions. Its budget is measured from this pass's own start, so a branch
  // pass that used its whole slice cannot zero it (the tier-3 bug, one tier down).
  const exhaustiveStart = now();
  const exhaustiveBudget = Math.max(
    0,
    Math.min(sharedDeadline - exhaustiveStart, EXHAUSTIVE_BUDGET_MS),
  );
  const exhaustiveApp = await findExhaustiveApplication(state, {
    signal,
    budgetMs: exhaustiveBudget,
    context: host,
  });
  if (exhaustiveApp) {
    const { baseExplanation, baseHighlights } = buildSchemaNarrative(exhaustiveApp, state);
    lastSchemaPass.hit = exhaustiveApp.schemaId;
    return finish({ app: exhaustiveApp, baseExplanation, baseHighlights });
  }

  // Restore original technique name
  return finish(null);
}

/**
 * Run the branch-capable schemas and resolve their cases into plain cell marks.
 *
 * Each `SchemaBranch[]` goes through the two resolvers in `branchResolver.ts`:
 *
 * - `commonDeductions` — a fact forced in every surviving case; here the
 *   technique-independent version of `G28_lineCaseSplit`'s cross-case
 *   intersection.
 * - `deadHypothesisDeductions` — the negation of a case that only dies; here
 *   the technique-independent version of `G27_forcingChains`' cell mark.
 *
 * A case may also carry the trace it died with (`SchemaBranch.steps`, set by
 * G27/G28) and, for a line split, the placement it assumed
 * (`SchemaBranch.placement`); {@link branchClaims} copies both into the claim and
 * `explanation/chain.ts` writes the sentence from them.
 *
 * Only cell deductions become marks. Block, area, exclusive-set and
 * area-relation facts need the deduction pool that tier 4 installs; emitting
 * them from here would be the `as any` shim §2.1 removes. The marks are handed
 * to the caller as a `SchemaApplication`, so the existing verifier
 * (`verifyAndBuildSchemaHint`) checks them exactly like a plain schema's.
 *
 * Between resolving and emitting, the split goes through
 * {@link judgeCellSplit}: for a two-case split of one cell it asks the verifier
 * layer how many completions each case has. A case with none becomes a dead
 * case here, so `deadHypothesisDeductions` negates it exactly as it does for a
 * case that died in propagation — that is the counting half of the deleted
 * `techniques/byAThread.ts`, and it is the reason the pass asks at all. A split
 * where one case completes to exactly one board and the other to more is
 * recorded in {@link lastBranchPass} and *not* turned into a mark: that reading
 * assumes the board is unique, and `verifyForcedCell` (which proves a mark only
 * from an opposite case with no completion) would decline it anyway.
 *
 * First application with marks wins, mirroring the plain loop's ordering
 * (`getBranchSchemas()` is tier-then-priority sorted).
 */
export async function findBranchSchemaApplication(
  state: PuzzleState,
  ctx: SchemaContext = { state: puzzleStateToBoardState(state), puzzleState: state },
  options: { signal?: AbortSignal | null; budgetMs?: number; context?: SolverContext } = {},
): Promise<SchemaApplication | null> {
  const host = resolveSolverContext(options.context);
  const now = () => contextNow(host);
  const signal = options.signal ?? (host.signal ?? null);
  const budgetMs = options.budgetMs ?? BRANCH_BUDGET_MS;
  const startTime = now();

  // Reset the telemetry for this pass; the fields are read by the tests and by
  // `SCHEMA_DEBUG=1`, and they are the only place a `unique-case` verdict lands
  // because it deliberately produces no mark.
  resetBranchPass();
  // After the reset, never before: `resetBranchPass` clears the field.
  lastBranchPass.budgetMs = budgetMs;

  for (const schema of getBranchSchemas()) {
    if (signal?.aborted) break;

    try {
      const branches = await schema.branch(ctx);
      if (branches.length === 0) continue;

      const judged = await judgeCellSplit(state, branches, {
        // The verdicts belong to this pass, so they share its remaining budget
        // and never push the pass past its own deadline.
        budgetMs: Math.max(0, Math.min(VERDICT_BUDGET_MS, budgetMs - (now() - startTime))),
        perCheckTimeoutMs: VERDICT_CHECK_TIMEOUT_MS,
        signal,
      });
      lastBranchPass.counted += judged.counted;
      if (judged.outcome) lastBranchPass.outcomes.push(`${schema.id}:${judged.outcome}`);

      const resolved: SchemaDeduction[] = [
        ...commonDeductions(judged.branches),
        ...deadHypothesisDeductions(judged.branches),
      ];
      const deductions = cellMarks(resolved, state);
      if (deductions.length === 0) continue;

      lastBranchPass.hit = schema.id;
      lastBranchPass.totalMs = now() - startTime;
      return {
        schemaId: schema.id,
        params: {
          branches: branches.length,
          completionStatuses: judged.statuses,
          completionOutcome: judged.outcome,
        },
        deductions,
        claims: branchClaims(judged.branches, deductions),
      };
    } catch (error) {
      console.warn(`Error branching schema ${schema.id}:`, error);
    }

    if (now() - startTime > budgetMs) {
      lastBranchPass.stoppedByBudget = true;
      break;
    }
  }

  lastBranchPass.totalMs = now() - startTime;
  return null;
}

/**
 * The capped exhaustive tier: enumerate the board's completions and emit what all
 * of them agree on.
 *
 * The last thing tried, and the only pass that searches rather than reasons.
 * Everything local has already declined the position by the time this runs
 * (`findBestSchemaApplication` calls it after the branch pass), and the sweep in
 * `specs/soundness-gate.md` §6 measured that on the two bundled boards that used to stall no
 * local family reaches them while one enumeration decides every undecided cell.
 *
 * Silent in four situations, and the difference matters:
 *
 * - `not-exhaustive` — the completion cap, the clock or cancellation stopped the
 *   enumeration. It saw a sample of the boards, so nothing it observed is a
 *   deduction. This is the case the pass must never guess around.
 * - `no-completion` — the position is already inconsistent, so there is no board
 *   to agree over and a star claim would be vacuously forced.
 * - `nothing-agreed` — the board has several completions that disagree on every
 *   undecided cell (a genuinely ambiguous position).
 * - `budget` — the pass had no time left to ask.
 *
 * The application is narrowed to one mark before it is handed back. That is not
 * a loss of proof: the enumeration proved the whole set, and the hint layer marks
 * one cell per hint (the verifier proves that one cell again). Leaving 98 claims
 * in the narrative would describe cells the hint does not mark, which is the
 * drift `narrowClaimsToCell` in the verifier exists to prevent. A star is
 * preferred when one was proved, because a star is the more informative half of
 * the same enumeration.
 */
export async function findExhaustiveApplication(
  state: PuzzleState,
  options: { signal?: AbortSignal | null; budgetMs?: number; context?: SolverContext } = {},
): Promise<SchemaApplication | null> {
  const host = resolveSolverContext(options.context);
  const now = () => contextNow(host);
  const startTime = now();
  const budgetMs = options.budgetMs ?? EXHAUSTIVE_BUDGET_MS;
  const signal = options.signal ?? host.signal ?? null;

  resetExhaustivePass();
  // After the reset, never before: `resetExhaustivePass` clears the field.
  lastExhaustivePass.budgetMs = budgetMs;

  if (!hasUndecidedCell(state)) {
    lastExhaustivePass.silentBecause = 'nothing-agreed';
    lastExhaustivePass.totalMs = now() - startTime;
    return null;
  }

  const remaining = budgetMs - (now() - startTime);
  if (signal?.aborted || remaining <= 0) {
    lastExhaustivePass.silentBecause = 'budget';
    lastExhaustivePass.totalMs = now() - startTime;
    return null;
  }

  const agreement = enumeratedAgreement(state, {
    maxCount: EXHAUSTIVE_COMPLETION_CAP,
    // The per-call ceiling and the remaining pass budget are both bounds; the
    // smaller one is the one that holds.
    timeoutMs: Math.min(EXHAUSTIVE_TIMEOUT_MS, remaining),
    signal,
  });
  lastExhaustivePass.completions = agreement.completions;
  lastExhaustivePass.exhaustive = agreement.exhaustive;
  lastExhaustivePass.marks = agreement.marks.length;

  const app = applicationFromAgreement(agreement);
  if (!app) {
    lastExhaustivePass.silentBecause = !agreement.exhaustive
      ? 'not-exhaustive'
      : agreement.completions === 0
        ? 'no-completion'
        : 'nothing-agreed';
    lastExhaustivePass.totalMs = now() - startTime;
    return null;
  }

  const narrowed = narrowExhaustiveToMark(app);
  lastExhaustivePass.hit = narrowed.schemaId;
  lastExhaustivePass.totalMs = now() - startTime;
  return narrowed;
}

/**
 * Keep one mark, star first, and the claims that describe it.
 *
 * `filterClaims` drops every claim whose cell is no longer a deduction, so the
 * application that stays behind describes exactly the cell the hint marks.
 */
function narrowExhaustiveToMark(app: SchemaApplication): SchemaApplication {
  const marks = app.deductions.filter((deduction): deduction is Deduction => !('kind' in deduction));
  if (marks.length <= 1) return app;
  const chosen = marks.find((mark) => mark.type === 'forceStar') ?? marks[0];
  return filterClaims({ ...app, deductions: [chosen] });
}

/**
 * The typed reasons for the marks a resolved split produced.
 *
 * A mark whose cell is the negation of a dead case's hypothesis is explained by
 * that case: the assumption, the contradiction and, when the rule kept one
 * (G27/G28), the propagation trace the case died with. The sentence is not
 * written here: `explanation/chain.ts` renders it from those fields. A mark no
 * dead case reaches came from the cross-case intersection - every surviving case
 * forces it - and is stated as that, with the number of cases.
 *
 * Only the cases that produced an emitted mark are used when any did: a split
 * can kill several placements and the ones whose crosses are already on the
 * board, or that resolve to the same cell, would pad the explanation with
 * reasoning the hint does not act on.
 */
export function branchClaims(branches: SchemaBranch[], marks: Deduction[] = []): CellClaim[] {
  const dead = branches.filter((branch) => branch.contradiction);
  const markKeys = new Set(marks.map((mark) => `${mark.cell}|${mark.type}`));
  const actedOn = dead.filter((branch) =>
    branch.hypothesis.some((hypothesis) => {
      if ('kind' in hypothesis) return false;
      const negation = hypothesis.type === 'forceStar' ? 'forceEmpty' : 'forceStar';
      return markKeys.has(`${hypothesis.cell}|${negation}`);
    }),
  );
  const explained = actedOn.length > 0 ? actedOn : dead;
  const survivingCases = branches.filter((branch) => !branch.contradiction).length;

  const claims: CellClaim[] = [];
  const unresolved: Deduction[] = [];
  for (const mark of marks) {
    const branch = explained.find((candidate) => candidate.hypothesis.some((hypothesis) => {
      if ('kind' in hypothesis) return false;
      const negation = hypothesis.type === 'forceStar' ? 'forceEmpty' : 'forceStar';
      return hypothesis.cell === mark.cell && negation === mark.type;
    }));
    const hypothesis = branch?.hypothesis.find(
      (entry): entry is Deduction => !('kind' in entry) && entry.cell === mark.cell,
    );
    if (!branch || !hypothesis || !branch.contradiction) {
      unresolved.push(mark);
      continue;
    }
    claims.push({
      cell: mark.cell,
      value: mark.type === 'forceStar' ? 'star' : 'cross',
      reason: {
        kind: 'exhaustedCase',
        assumption: {
          cell: mark.cell,
          value: hypothesis.type === 'forceStar' ? 'star' : 'cross',
        },
        contradiction: branch.contradiction,
        steps: branch.steps,
        placement: branch.placement,
      },
    });
  }

  if (unresolved.length > 0) {
    // The cross-case intersection: the same cell is forced in every case that
    // survives, so it does not depend on which one holds.
    const cells = unresolved.map((mark) => mark.cell);
    for (const mark of unresolved) {
      claims.push({
        cell: mark.cell,
        value: mark.type === 'forceStar' ? 'star' : 'cross',
        reason: { kind: 'caseCommon', cases: survivingCases, cells },
      });
    }
  }

  return claims;
}

/**
 * Keep the cell deductions that still change the board, deduplicated by
 * cell+value. Facts about cells that are already marked are dropped for the
 * same reason the plain loop drops them: the verifier only sees real work.
 */
function cellMarks(
  deductions: SchemaDeduction[],
  state: PuzzleState,
): Deduction[] {
  const size = state.def.size;
  const marks: Deduction[] = [];
  const seen = new Set<string>();

  for (const deduction of deductions) {
    if ('kind' in deduction) continue;
    const row = Math.floor(deduction.cell / size);
    const col = deduction.cell % size;
    if (state.cells[row][col] !== 'empty') continue;
    const key = `${deduction.cell}|${deduction.type}`;
    if (seen.has(key)) continue;
    seen.add(key);
    marks.push(deduction);
  }

  return marks;
}

/**
 * Per-position memo of {@link getAllSchemaApplications}, keyed by the shared
 * BoardState object (`model/state.ts` hands out one per definition and cell
 * signature, and nothing mutates it).
 *
 * A hint attempt asks the same position for this list twice in practice: the
 * walk in `tests/testExampleBoard.test.ts` applies one hint and asks again, the
 * UI asks again after a rejected hint, and the deduction pool is re-read when
 * the solver re-runs. The enumeration is 55 schemas and ~600 applications on a
 * mid-solve 10x10 (measured: 520-1140 ms), and it is the single most expensive
 * thing a hint attempt does after a search. It is a pure function of the
 * position, so the second ask should not pay for it.
 *
 * Small on purpose: four positions, evicted oldest first. Invalidation is the
 * BoardState identity, which is what `model/state.ts` already keys its own cache
 * on, so a changed mark can never read another board's list. A `Map` rather than
 * a `WeakMap` because the size has to be bounded; the board cache itself holds at
 * most eight positions, so four lists cannot outlive much.
 */
const collectionCache = new Map<BoardState, SchemaApplication[]>();
const MAX_CACHED_COLLECTIONS = 4;

/**
 * Collect every schema application, for the deduction pool.
 *
 * This is the unbounded sibling of {@link findBestSchemaApplication}: it does
 * not stop at the first application, because the caller verifies several and
 * merges what survives. It used to await two animation frames per schema (72
 * macrotasks for a 36-schema pass), which on a loaded machine cost more than
 * the enumeration itself. The solve signal is still honoured, and the deadline
 * bounds the pass when the caller supplies one.
 *
 * The result is memoized per position (see {@link collectionCache}).
 */
export async function getAllSchemaApplications(
  state: PuzzleState,
  options: { deadline?: number; context?: SolverContext } = {},
): Promise<SchemaApplication[]> {
  // A complete board cannot produce a mark, and the deduction pool exists to
  // produce one; the wide facts a schema may still state here (G35's row and
  // column projections) are bounds on where stars go, which is not something a
  // finished board can act on. Skipping the pass is what keeps the last hint
  // attempt of a solve from enumerating every schema twice.
  if (!hasUndecidedCell(state)) return [];

  // The position, not the PuzzleState object: `puzzleStateToBoardState` hands
  // back one BoardState per (definition, cell signature) and nothing mutates it,
  // so the enumeration of a position is the same every time it is asked for.
  const boardState = puzzleStateToBoardState(state);
  const cached = collectionCache.get(boardState);
  if (cached) return cached;

  clearPackingCache();
  const ctx: SchemaContext = { state: boardState, puzzleState: state };
  const allSchemas = getAllSchemas();
  const allApplications: SchemaApplication[] = [];
  const host = resolveSolverContext(options.context);
  const now = () => contextNow(host);
  const signal = host.signal ?? null;
  const deadline = options.deadline ?? Number.POSITIVE_INFINITY;
  let complete = true;

  // The label the caller was showing, restored when the pass ends.
  const originalProgress = host.progress?.() ?? null;

  for (const schema of allSchemas) {
    // The exhaustive tier is not part of the deduction pool: it marks one cell
    // per hint through its own pass, and running it here would add an
    // enumeration to every position whose first schema application had to be
    // verified, for a list the pool reads as "what do the rules state".
    if (schema.exhaustiveOnly) continue;
    if (signal?.aborted) {
      complete = false;
      break;
    }
    if (now() > deadline) {
      complete = false;
      break;
    }
    try {
      // Update UI to show current schema being tested
      host.onProgress?.(`Schema: ${schema.id}`);

      const applications = await schema.apply(ctx);
      allApplications.push(...applications);
    } catch (error) {
      complete = false;
      console.warn(`Error applying schema ${schema.id}:`, error);
    }
  }

  // Restore the caller's label (or null if it had none)
  host.onProgress?.(originalProgress);

  // Filter out applications with no valid deductions
  const applications = allApplications.map(app => {
    const validDeductions = app.deductions.filter(ded => {
      if ('kind' in ded) return true;
      const row = Math.floor(ded.cell / state.def.size);
      const col = ded.cell % state.def.size;
      const currentValue = state.cells[row][col];

      if (ded.type === 'forceStar' && currentValue === 'star') return false;
      if (ded.type === 'forceEmpty' && currentValue === 'cross') return false;
      if (ded.type === 'forceStar' && currentValue === 'cross') return false;
      if (ded.type === 'forceEmpty' && currentValue === 'star') return false;

      return true;
    });

    return filterClaims({
      ...app,
      deductions: validDeductions,
    });
  }).filter(app => app.deductions.length > 0);

  // Only a pass that ran to the end describes the position. A truncated one (a
  // deadline, the stop button, a schema that threw) is a partial list, and
  // caching it would turn "ran out of time this once" into "this board has no
  // applications" for the rest of the session.
  if (complete) {
    if (collectionCache.size >= MAX_CACHED_COLLECTIONS) {
      const oldest = collectionCache.keys().next().value;
      if (oldest !== undefined) collectionCache.delete(oldest);
    }
    collectionCache.set(boardState, applications);
  }

  return applications;
}

/**
 * Apply schema deductions to puzzle state
 * Returns new state with deductions applied
 */
export function applySchemaDeductions(
  state: PuzzleState,
  applications: SchemaApplication[]
): PuzzleState {
  const newCells = state.cells.map(row => [...row]);

  for (const app of applications) {
    for (const deduction of app.deductions) {
      if ('kind' in deduction) continue;
      const row = Math.floor(deduction.cell / state.def.size);
      const col = deduction.cell % state.def.size;

      if (deduction.type === 'forceStar') {
        newCells[row][col] = 'star';
      } else {
        newCells[row][col] = 'cross';
      }
    }
  }

  return {
    ...state,
    cells: newCells,
  };
}

