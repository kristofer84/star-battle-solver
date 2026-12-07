/**
 * Schema-Based Technique
 * 
 * Uses the schema-based logical engine to find hints.
 * This integrates the new schema system with the existing technique framework.
 */

import type { PuzzleState } from '../../types/puzzle';
import type { Hint } from '../../types/hints';
import type { TechniqueResult, Deduction, CellDeduction } from '../../types/deductions';
import type { SchemaApplication } from '../schemas/types';
import {
  findBestSchemaApplication,
  getAllSchemaApplications,
  buildSchemaNarrative,
  claimProblems,
  lastRecheckDrops,
} from '../schemas/runtime';
import { puzzleStateToBoardState } from '../schemas/model/state';
import { verifyAndBuildSchemaHint, verifyForcedCell } from '../schemas/verification/schemaHintVerifier';
import { toCanonicalDeductions } from '../schemas/deductionBridge';
import { validateState } from '../validation';
import type { SolverContext } from '../solverContext';
import { contextNow, resolveSolverContext } from '../solverContext';
// Ensure schemas are registered when this technique is loaded
import { initSchemas } from '../schemas/index';
initSchemas();

/**
 * Wall-clock ceiling for one whole schema-hint attempt: plain pass, first
 * application verification, collection pass and the deduction verification
 * after it.
 *
 * The three passes used to carry three unrelated budgets, and the collection
 * pass (`getAllSchemaApplications`) carried none, so a failing first application
 * could cost a plain pass (up to 500 ms) plus a full re-enumeration plus ten
 * deduction proofs, with nothing bounding the sum. One shared deadline bounds
 * the sum instead. It binds on a pathological position, never on a normal one:
 * the slowest attempt measured on the example board is 634 ms, in a
 * `tests/regressions` run with one fork per CPU. An earlier 1500 ms sat too
 * close to that and started dropping hints on a loaded machine (the walk then
 * stopped one hint short), so this number is several times the measured worst
 * case.
 *
 * Truncation costs hints, not soundness: every deduction that is still emitted
 * is proof-checked by `verifyAndBuildSchemaHint` or `verifyForcedCell` before a
 * hint is shown, so a truncated pass can find nothing where a full one would
 * have found something, but cannot emit a mark that is not forced.
 *
 * Raised from 5000 to 9000 with port 35. Until that port the cheap rows
 * (`trivial-marks`, `cross-empty-patterns`) answered most positions without a
 * search, so a truncated attempt usually cost a hint the walk could get another
 * way. The schema pass is the only live row now, so a truncated attempt is a
 * dropped hint and the app shows "no technique applies" on a position that has
 * work in it. The 10 s per-technique cap in `techniques.ts` is the ceiling this
 * number can be raised to; measured under a full `tests/regressions` run on four
 * cores, a starved attempt reached 6.5 s.
 */
const SCHEMA_ATTEMPT_BUDGET_MS = 9000;

/**
 * Find hint using schema-based system
 */
export async function findSchemaBasedHint(
  state: PuzzleState,
  deadline?: number,
  context?: SolverContext,
): Promise<Hint | null> {
  const ctx = resolveSolverContext(context);
  const now = () => contextNow(ctx);
  const attemptDeadline = deadline ?? Math.min(
    now() + SCHEMA_ATTEMPT_BUDGET_MS,
    ctx.deadlineMs ?? Number.POSITIVE_INFINITY,
  );
  const startTime = now();
  const best = await findBestSchemaApplication(state, { deadline: attemptDeadline, context: ctx });

  if (process.env?.SCHEMA_DEBUG === '1') {
    console.debug(`[SCHEMA-BASED DEBUG] Total time: ${(now() - startTime).toFixed(2)}ms`);
    console.debug(`[SCHEMA-BASED DEBUG] Best application found: ${best ? 'YES' : 'NO'}`);
  }

  if (!best) return null;

  const verifyStart = now();
  const verified = await verifyAndBuildSchemaHint(
    state,
    best.app,
    best.baseExplanation,
    best.baseHighlights,
    {
      perCheckTimeoutMs: 5_000,
      maxSolutionsToFind: 1,
      signal: ctx.signal ?? undefined,
    }
  );

  if (process.env?.SCHEMA_DEBUG === '1') {
    console.debug(
      `[SCHEMA-BASED DEBUG] verify ${(now() - verifyStart).toFixed(2)}ms -> ${verified.kind}`,
    );
  }

  if (verified.kind !== 'verified-hint') {
    return null;
  }

  // Keep the existing defensive validateState block as a final guard.
  // It should almost never filter out a proved hint, but it is fine as a safety net.
  const hint = verified.hint;
  if (hint.resultCells.length !== 1) return null;

  const { row, col } = hint.resultCells[0];
  const targetValue = hint.kind === 'place-star' ? 'star' : 'cross';
  const currentValue = state.cells[row][col];
  if (currentValue !== 'empty' && currentValue !== targetValue) return null;

  const candidateCells = state.cells.map(r => [...r]);
  candidateCells[row][col] = targetValue;
  if (validateState({ ...state, cells: candidateCells }).length > 0) {
    return null;
  }

  // IMPORTANT: Do not reintroduce multi-cell schema hints until you also verify
  // multi-cell forcedness cell-by-cell.
  return hint;
}

/**
 * Verify a limited number of schema deductions and return them
 */
async function verifySchemaDeductions(
  state: PuzzleState,
  applications: SchemaApplication[],
  maxDeductions: number = 10,
  deadline: number = Number.POSITIVE_INFINITY,
  context?: SolverContext,
): Promise<Deduction[]> {
  const ctx = resolveSolverContext(context);
  const now = () => contextNow(ctx);
  const verifiedDeductions: Deduction[] = [];
  const signal = ctx.signal ?? undefined;

  for (const app of applications) {
    if (verifiedDeductions.length >= maxDeductions) break;
    if (signal?.aborted) break;
    if (now() > deadline) break;

    // A claim whose numbers do not match the board is refused here, before any
    // mark of the application is verified: the verifier proves the cell, not the
    // sentence, so a false premise would otherwise reach the screen with a true
    // mark under it (2026-11: "region B must place exactly 1 star" when it had to
    // place 2, "row 1 must contain 2 stars" when one was already placed).
    const problems = claimProblems(app, puzzleStateToBoardState(state));
    if (problems.length > 0) {
      lastRecheckDrops.push({ schemaId: app.schemaId, problems });
      continue;
    }

    // Build explanation once per app — all deductions share the same narrative.
    const { baseExplanation } = buildSchemaNarrative(app, state);

    // Same preference as the hint path: the pool is capped at ten deductions, so
    // a star that this application also proves should not be pushed out by its
    // crosses. Stable, so within a kind the schema's order is untouched.
    type AppDeduction = SchemaApplication['deductions'][number];
    const rank = (deduction: AppDeduction): number =>
      'kind' in deduction ? 2 : deduction.type === 'forceStar' ? 0 : 1;
    const ordered = [...app.deductions].sort((a, b) => rank(a) - rank(b));

    // Try to verify each deduction in this application
    for (const ded of ordered) {
      if (verifiedDeductions.length >= maxDeductions) break;
      if (signal?.aborted) break;
      if (now() > deadline) break;
      // Only cell deductions become marks here; wider facts travel through the
      // deduction bridge once the resolver consumes them.
      if ('kind' in ded) continue;

      const row = Math.floor(ded.cell / state.def.size);
      const col = ded.cell % state.def.size;
      const currentValue = state.cells[row][col];

      // Skip if cell is already filled
      if (currentValue !== 'empty') continue;

      const assignment = {
        row,
        col,
        value: ded.type === 'forceStar' ? 'star' as const : 'cross' as const,
      };

      // Verify this deduction
      const verified = await verifyForcedCell(state, assignment, {
        perCheckTimeoutMs: 5_000, // Valve only: the node budget is the bound
        maxSolutionsToFind: 1,
        signal,
      });

      if (verified.status === 'proved') {
        verifiedDeductions.push({
          kind: 'cell',
          technique: 'schema-based',
          cell: { row, col },
          type: ded.type === 'forceStar' ? 'forceStar' : 'forceEmpty',
          explanation: baseExplanation,
        });
      }
    }
  }

  return verifiedDeductions;
}

/**
 * `SCHEMA_DEBUG=1` phase report for one attempt, in the same shape as the
 * `[PERF]` line: where the wall time went when the hint path missed. Off by
 * default; every timer below is skipped unless the flag is set.
 */
function debugPhase(label: string, fields: Record<string, number | string | boolean>): void {
  if (process.env?.SCHEMA_DEBUG !== '1') return;
  const parts = Object.entries(fields).map(([key, value]) => {
    if (typeof value !== 'number') return `${key}=${value}`;
    return `${key}=${Number.isInteger(value) ? value : value.toFixed(1)}ms`;
  });
  console.debug(`[schema-phase] ${label} ${parts.join(' ')}`);
}

/**
 * Find result with deductions support
 */
export async function findSchemaBasedResult(
  state: PuzzleState,
  context?: SolverContext,
): Promise<TechniqueResult> {
  const ctx = resolveSolverContext(context);
  const now = () => contextNow(ctx);
  const debug = process.env?.SCHEMA_DEBUG === '1';
  const started = debug ? now() : 0;
  const deadline = Math.min(
    now() + SCHEMA_ATTEMPT_BUDGET_MS,
    ctx.deadlineMs ?? Number.POSITIVE_INFINITY,
  );

  // Try to find a verified hint first (this only returns verified deductions)
  const hint = await findSchemaBasedHint(state, deadline, ctx);
  if (hint) {
    if (debug) debugPhase('hint', { total: now() - started, hit: true });
    // Only return verified hints - don't pass unverified deductions to main solver
    return { type: 'hint', hint };
  }
  const hintPhaseMs = debug ? now() - started : 0;

  // If no single verified hint, try to verify a limited number of deductions
  // This allows the main solver to combine verified deductions from multiple schemas
  const collectStart = debug ? now() : 0;
  const applications = await getAllSchemaApplications(state, { deadline, context: ctx });
  const collectMs = debug ? now() - collectStart : 0;
  if (applications.length === 0) {
    if (debug) {
      debugPhase('miss', { total: now() - started, hint: hintPhaseMs, collect: collectMs, apps: 0 });
    }
    return { type: 'none' };
  }

  // Verify up to 10 deductions (main solver has a limit of 10 cells per hint)
  const verifyStart = debug ? now() : 0;
  const verifiedDeductions = await verifySchemaDeductions(state, applications, 10, deadline, ctx);
  const verifyMs = debug ? now() - verifyStart : 0;

  // Projections join the pool beside them: bounds over cells are not marks, so
  // the verifier has nothing to prove for them, and `mainSolver` is what turns
  // them into one. See `projectionDeductions`.
  const projections = projectionDeductions(state, applications);
  const deductions = [...verifiedDeductions, ...projections];

  if (debug) {
    debugPhase('pool', {
      total: now() - started,
      hint: hintPhaseMs,
      collect: collectMs,
      verify: verifyMs,
      apps: applications.length,
      verified: verifiedDeductions.length,
      projections: projections.length,
    });
  }

  if (deductions.length > 0) {
    return { type: 'deductions', deductions };
  }

  return { type: 'none' };
}

/**
 * Wide facts from the applications that state nothing else, in the solver's
 * canonical deduction vocabulary.
 *
 * `techniques/forcedPlacement.ts` used to put its row and column projections
 * into this pool, where `mainSolver`'s line saturation resolved them into
 * crosses. Port 35 moved the rule to `G35_forcedPlacement`, which emits the same
 * facts as `area` deductions — but this pass forwarded cell marks only, so the
 * projections silently left the pool and strategy 8 stopped seeing them. They
 * come back here through `deductionBridge`, which is the boundary the migration
 * documents (`specs/schema-engine.md` §2.1).
 *
 * The filter is "this application states no cell". A schema that states cells
 * already reaches the user through the verified-hint path, and re-reading its
 * wide facts here would be a second interpretation of one rule. Only projection
 * rules (G35 today) are cell-free, and their bounds are sound by construction:
 * every quota-respecting placement of the region's stars satisfies them, which
 * is the direction both resolvers use.
 */
function projectionDeductions(state: PuzzleState, applications: SchemaApplication[]): Deduction[] {
  const out: Deduction[] = [];
  for (const app of applications) {
    if (app.deductions.some((deduction) => !('kind' in deduction))) continue;
    out.push(...toCanonicalDeductions(app.deductions, state, 'schema-based'));
  }
  return out;
}

