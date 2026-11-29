/**
 * Runtime schema application system
 * Integrates with the existing solver hint system
 */

import type { PuzzleState } from '../../types/puzzle';
import type { HintHighlight } from '../../types/hints';
import { puzzleStateToBoardState } from './model/state';
import { getAllSchemas, getBranchSchemas } from './registry';
import type { Deduction, ExplanationInstance, SchemaApplication, SchemaBranch, SchemaContext, SchemaDeduction } from './types';
import { commonDeductions, deadHypothesisDeductions } from './branchResolver';
import { judgeCellSplit } from './verification/branchCompletion';
import { renderExplanation } from './explanations/templates';
import { clearPackingCache } from './helpers/blockPacking';
import { store } from '../../store/puzzleStore';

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
const BRANCH_BUDGET_MS = 500;

/**
 * Extra wall time one branch pass may spend on completion verdicts
 * (`verification/branchCompletion.ts`), on top of what the schema spent
 * propagating its cases. Separate from {@link BRANCH_BUDGET_MS} because it is
 * search time, not schema time: the schema is done when this starts, and the
 * cap keeps a hard position from turning a 500 ms miss into a multi-second one.
 */
const VERDICT_BUDGET_MS = 400;

/**
 * Ceiling for one completion count. A count that hits it is `unknown`, never
 * evidence, so this trades hints on hard positions for a bounded pass.
 */
const VERDICT_CHECK_TIMEOUT_MS = 120;

/**
 * Wall-clock budget for one plain pass over the schema list. The pass checks it
 * before it starts another schema and stops when it is gone; the check is a
 * stop-at-the-next-schema check, not a preemption, so one slow schema can still
 * run past it. Chosen so the early-exit path (first application found) never
 * reaches it: on the published example board the first application is found
 * after 4-10 ms at every position.
 */
const PLAIN_PASS_BUDGET_MS = 500;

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
}

/**
 * Convert schema application to hint format
 */
function pushUnitHighlight(highlights: HintHighlight, unit: { kind?: string; areaId?: number }): void {
  if (unit.areaId === undefined) return;
  if (unit.kind === 'row') highlights.rows?.push(unit.areaId);
  else if (unit.kind === 'column') highlights.cols?.push(unit.areaId);
  else if (unit.kind === 'region') highlights.regions?.push(unit.areaId);
}

function schemaApplicationToHint(app: SchemaApplication, state: PuzzleState): {
  id: string;
  technique: 'schema-based';
  explanation: string;
  forcedStars: Array<{ row: number; col: number }>;
  forcedCrosses: Array<{ row: number; col: number }>;
  highlights?: HintHighlight;
} {
  const { def } = state;


  // Convert deductions to hint format
  const forcedStars: Array<{ row: number; col: number }> = [];
  const forcedCrosses: Array<{ row: number; col: number }> = [];

  for (const deduction of app.deductions) {
    // Only cell deductions turn into marks here. Area, block, exclusive-set and
    // area-relation facts need the deduction pool, and mainSolver reads them
    // through src/logic/schemas/deductionBridge.ts.
    if ('kind' in deduction) continue;
    const row = Math.floor(deduction.cell / def.size);
    const col = deduction.cell % def.size;

    if (deduction.type === 'forceStar') {
      forcedStars.push({ row, col });
    } else {
      forcedCrosses.push({ row, col });
    }
  }

  // Build explanation text using templates
  const ctx: SchemaContext = {
    state: puzzleStateToBoardState(state),
    puzzleState: state,
  };
  const explanationLines = renderExplanation(app.explanation, ctx);

  // Extract highlights from explanation entities
  const highlights: HintHighlight = {
    cells: [],
    rows: [],
    cols: [],
    regions: [],
  };

  for (const step of app.explanation.steps) {
    if (step.entities.band) {
      if (step.entities.band.rows) {
        highlights.rows?.push(...step.entities.band.rows);
      }
      if (step.entities.band.cols) {
        highlights.cols?.push(...step.entities.band.cols);
      }
    }
    // G1 names the 2×2 window it reasons about; highlight all four cells.
    if (step.entities.block?.cells) {
      for (const cellId of step.entities.block.cells as number[]) {
        highlights.cells?.push({ row: Math.floor(cellId / def.size), col: cellId % def.size });
      }
    }
    // G2 names the unit whose quota fills exactly; highlight that row/column/region.
    if (step.entities.unit) {
      pushUnitHighlight(highlights, step.entities.unit);
    }
    // G4 names the contiguous run it reasons about; highlight those cells too.
    if (Array.isArray(step.entities.runCells)) {
      for (const cellId of step.entities.runCells as number[]) {
        highlights.cells?.push({ row: Math.floor(cellId / def.size), col: cellId % def.size });
      }
    }
    // G9 names the unit cells it reasons about; highlight those too.
    if (Array.isArray(step.entities.unitCells)) {
      for (const cellId of step.entities.unitCells as number[]) {
        highlights.cells?.push({ row: Math.floor(cellId / def.size), col: cellId % def.size });
      }
    }
    // G12-G14 name the cells their rule reads; highlight them.
    if (Array.isArray(step.entities.cells)) {
      for (const cellId of step.entities.cells as number[]) {
        highlights.cells?.push({ row: Math.floor(cellId / def.size), col: cellId % def.size });
      }
    }
    // G7 names the units a hypothetical star would break; highlight each one.
    if (Array.isArray(step.entities.units)) {
      for (const unit of step.entities.units as Array<{ kind?: string; areaId?: number }>) {
        pushUnitHighlight(highlights, unit);
      }
    }
    if (step.entities.regions) {
      const regionIds = (step.entities.regions as any[])
        .map((r: any) => r.regionId)
        .filter((id: any) => id !== undefined);
      highlights.regions?.push(...regionIds);
    }
    if (step.entities.region) {
      highlights.regions?.push((step.entities.region as any).regionId);
    }
  }

  // Add deduction cells to highlights (cell deductions only; wider facts carry
  // their own candidate lists through the deduction bridge).
  for (const deduction of app.deductions) {
    if ('kind' in deduction) continue;
    const row = Math.floor(deduction.cell / def.size);
    const col = deduction.cell % def.size;
    highlights.cells?.push({ row, col });
  }

  return {
    id: `schema-${app.schemaId}-${Date.now()}`,
    technique: 'schema-based',
    explanation: explanationLines.join(' ') || `Schema ${app.schemaId} found ${app.deductions.length} deduction(s)`,
    forcedStars,
    forcedCrosses,
    highlights: highlights.cells?.length || highlights.rows?.length || highlights.cols?.length || highlights.regions?.length
      ? highlights
      : undefined,
  };
}

/**
 * Build schema narrative (explanation + visual highlights), without forcing moves.
 */
export function buildSchemaNarrative(
  app: SchemaApplication,
  state: PuzzleState
): { baseExplanation: string; baseHighlights?: HintHighlight } {
  const ctx: SchemaContext = { state: puzzleStateToBoardState(state), puzzleState: state };
  const explanationLines = renderExplanation(app.explanation, ctx);

  const highlights: HintHighlight = { cells: [], rows: [], cols: [], regions: [] };

  for (const step of app.explanation.steps) {
    if (step.entities.band) {
      if (step.entities.band.rows) highlights.rows?.push(...step.entities.band.rows);
      if (step.entities.band.cols) highlights.cols?.push(...step.entities.band.cols);
    }
    // G1 names the 2×2 window it reasons about; highlight all four cells.
    if (step.entities.block?.cells) {
      for (const cellId of step.entities.block.cells as number[]) {
        highlights.cells?.push({ row: Math.floor(cellId / state.def.size), col: cellId % state.def.size });
      }
    }
    // G2 names the unit whose quota fills exactly; highlight that row/column/region.
    if (step.entities.unit) {
      pushUnitHighlight(highlights, step.entities.unit);
    }
    // G4 names the contiguous run it reasons about; highlight those cells too.
    if (Array.isArray(step.entities.runCells)) {
      for (const cellId of step.entities.runCells as number[]) {
        highlights.cells?.push({ row: Math.floor(cellId / state.def.size), col: cellId % state.def.size });
      }
    }
    // G9 names the unit cells it reasons about; highlight those too.
    if (Array.isArray(step.entities.unitCells)) {
      for (const cellId of step.entities.unitCells as number[]) {
        highlights.cells?.push({ row: Math.floor(cellId / state.def.size), col: cellId % state.def.size });
      }
    }
    // G12-G14 name the cells their rule reads; highlight them.
    if (Array.isArray(step.entities.cells)) {
      for (const cellId of step.entities.cells as number[]) {
        highlights.cells?.push({ row: Math.floor(cellId / state.def.size), col: cellId % state.def.size });
      }
    }
    // G7 names the units a hypothetical star would break; highlight each one.
    if (Array.isArray(step.entities.units)) {
      for (const unit of step.entities.units as Array<{ kind?: string; areaId?: number }>) {
        pushUnitHighlight(highlights, unit);
      }
    }
    if (step.entities.regions) {
      const regionIds = (step.entities.regions as any[])
        .map((r: any) => r.regionId)
        .filter((id: any) => id !== undefined);
      highlights.regions?.push(...regionIds);
    }
    if (step.entities.region) {
      highlights.regions?.push((step.entities.region as any).regionId);
    }
  }

  // Do NOT add deduction cells here; the verifier will add the final result cell.
  const baseHighlights =
    (highlights.cells?.length || highlights.rows?.length || highlights.cols?.length || highlights.regions?.length)
      ? highlights
      : undefined;

  return {
    baseExplanation: explanationLines.join(' ') || `Schema ${app.schemaId} found ${app.deductions.length} candidate deduction(s).`,
    baseHighlights,
  };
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
  schemasChecked: number;
  stoppedByBudget: boolean;
  hit: string | null;
} = { totalMs: 0, schemasChecked: 0, stoppedByBudget: false, hit: null };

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
} = { totalMs: 0, counted: 0, outcomes: [], stoppedByBudget: false, hit: null };

function resetBranchPass(): void {
  lastBranchPass.totalMs = 0;
  lastBranchPass.counted = 0;
  lastBranchPass.outcomes = [];
  lastBranchPass.stoppedByBudget = false;
  lastBranchPass.hit = null;
}

function resetSchemaTimings(): void {
  for (const key of Object.keys(lastSchemaTimings)) delete lastSchemaTimings[key];
}

function dumpSchemaTimings(): void {
  if (typeof process === 'undefined' || process.env?.SCHEMA_DEBUG !== '1') return;
  const rows = Object.entries(lastSchemaTimings).sort((a, b) => b[1] - a[1]);
  console.debug(
    `[schema] pass ${lastSchemaPass.totalMs.toFixed(1)}ms over ${lastSchemaPass.schemasChecked} schemas, ` +
    `budget stop: ${lastSchemaPass.stoppedByBudget}, hit: ${lastSchemaPass.hit ?? 'none'}`,
  );
  for (const [id, ms] of rows) console.debug(`[schema]   ${id} ${ms.toFixed(2)}ms`);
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
  const startTime = performance.now();
  const schemaTimings = lastSchemaTimings;
  const schemaApplicationCounts: Record<string, number> = {};
  let totalSchemasChecked = 0;
  const deadline = Math.min(
    startTime + PLAIN_PASS_BUDGET_MS,
    options.deadline ?? Number.POSITIVE_INFINITY,
  );
  const signal = store.solveAbortController?.signal ?? null;

  resetSchemaTimings();
  lastSchemaPass.schemasChecked = 0;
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

  // Store original technique name to restore later
  const originalTechnique = store.currentTechnique;

  const finish = <T>(value: T): T => {
    store.currentTechnique = originalTechnique;
    lastSchemaPass.totalMs = performance.now() - startTime;
    lastSchemaPass.schemasChecked = totalSchemasChecked;
    dumpSchemaTimings();
    return value;
  };

  for (const schema of allSchemas) {
    if (signal?.aborted) {
      return finish(null);
    }
    // Checked before the schema runs, not only after it: the old check let one
    // more schema start once the budget was already spent.
    if (performance.now() > deadline) {
      lastSchemaPass.stoppedByBudget = true;
      break;
    }
    totalSchemasChecked++;
    const schemaStartTime = performance.now();
    
    // Update UI to show current schema being tested
    store.currentTechnique = `Schema: ${schema.id}`;
    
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
      const schemaTime = performance.now() - schemaStartTime;
      schemaTimings[schema.id] = schemaTime;
      schemaApplicationCounts[schema.id] = applications.length;

      // Filter deductions immediately (so we can early-exit on real work)
      applications = applications
        .map(app => ({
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
      const schemaTime = performance.now() - schemaStartTime;
      schemaTimings[schema.id] = schemaTime;
      schemaApplicationCounts[schema.id] = 0;
      console.warn(`Error applying schema ${schema.id}:`, error);
    }

  }

  // Tier 3: no plain schema fired, so give branch schemas a turn.
  if (options.branchSchemasEnabled ?? BRANCH_SCHEMAS_ENABLED) {
    const budgetMs = Math.max(0, Math.min(deadline, startTime + BRANCH_BUDGET_MS) - performance.now());
    const branchApp = await findBranchSchemaApplication(state, ctx, { signal, budgetMs });
    if (branchApp) {
      const { baseExplanation, baseHighlights } = buildSchemaNarrative(branchApp, state);
      lastSchemaPass.hit = branchApp.schemaId;
      return finish({ app: branchApp, baseExplanation, baseHighlights });
    }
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
 * A case may also carry the prose it was reasoned with (`SchemaBranch.explanation`,
 * set by G27/G28 from the `describeChain` formatter); {@link branchExplanation}
 * renders it instead of the generic `branchCase` sentence.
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
  options: { signal?: AbortSignal | null; budgetMs?: number } = {},
): Promise<SchemaApplication | null> {
  const signal = options.signal ?? null;
  const budgetMs = options.budgetMs ?? BRANCH_BUDGET_MS;
  const startTime = performance.now();

  // Reset the telemetry for this pass; the fields are read by the tests and by
  // `SCHEMA_DEBUG=1`, and they are the only place a `unique-case` verdict lands
  // because it deliberately produces no mark.
  resetBranchPass();

  for (const schema of getBranchSchemas()) {
    if (signal?.aborted) break;

    try {
      const branches = await schema.branch(ctx);
      if (branches.length === 0) continue;

      const judged = await judgeCellSplit(state, branches, {
        // The verdicts belong to this pass, so they share its remaining budget
        // and never push the pass past its own deadline.
        budgetMs: Math.max(0, Math.min(VERDICT_BUDGET_MS, budgetMs - (performance.now() - startTime))),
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
      lastBranchPass.totalMs = performance.now() - startTime;
      return {
        schemaId: schema.id,
        params: {
          branches: branches.length,
          completionStatuses: judged.statuses,
          completionOutcome: judged.outcome,
        },
        deductions,
        explanation: branchExplanation(schema.id, judged.branches, deductions),
      };
    } catch (error) {
      console.warn(`Error branching schema ${schema.id}:`, error);
    }

    if (performance.now() - startTime > budgetMs) {
      lastBranchPass.stoppedByBudget = true;
      break;
    }
  }

  lastBranchPass.totalMs = performance.now() - startTime;
  return null;
}

/**
 * Explanation for a resolved split.
 *
 * A case that carries prose (G27/G28, where the chain rule assembled it from the
 * propagation trace) contributes that sentence verbatim through a `branchChain`
 * step. Every other dead case keeps the `branchCase` template, which names the
 * assumption and the contradiction.
 *
 * Only the cases that produced an emitted mark are explained when prose is
 * available: a split can kill several placements and the ones whose crosses are
 * already on the board, or that resolve to the same cell, would pad the
 * explanation with reasoning the hint does not act on. When no dead case
 * produced a mark (the mark came from the cross-case intersection), every dead
 * case is kept, which is what the pass did before prose existed.
 */
export function branchExplanation(
  schemaId: string,
  branches: SchemaBranch[],
  marks: Deduction[] = [],
): ExplanationInstance {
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

  return {
    schemaId,
    steps: explained.map((branch) =>
      branch.explanation
        ? {
            kind: 'branchChain' as const,
            entities: { text: branch.explanation },
          }
        : {
            kind: 'branchCase' as const,
            entities: {
              hypothesis: branch.hypothesis,
              contradiction: branch.contradiction,
            },
          },
    ),
  };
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
 * Collect every schema application, for the deduction pool.
 *
 * This is the unbounded sibling of {@link findBestSchemaApplication}: it does
 * not stop at the first application, because the caller verifies several and
 * merges what survives. It used to await two animation frames per schema (72
 * macrotasks for a 36-schema pass), which on a loaded machine cost more than
 * the enumeration itself. The solve signal is still honoured, and the deadline
 * bounds the pass when the caller supplies one.
 */
export async function getAllSchemaApplications(
  state: PuzzleState,
  options: { deadline?: number } = {},
): Promise<SchemaApplication[]> {
  clearPackingCache();
  const boardState = puzzleStateToBoardState(state);
  const ctx: SchemaContext = { state: boardState, puzzleState: state };
  const allSchemas = getAllSchemas();
  const allApplications: SchemaApplication[] = [];
  const signal = store.solveAbortController?.signal ?? null;
  const deadline = options.deadline ?? Number.POSITIVE_INFINITY;

  // Store original technique name to restore later
  const originalTechnique = store.currentTechnique;

  for (const schema of allSchemas) {
    if (signal?.aborted) {
      break;
    }
    if (performance.now() > deadline) break;
    try {
      // Update UI to show current schema being tested
      store.currentTechnique = `Schema: ${schema.id}`;

      const applications = await schema.apply(ctx);
      allApplications.push(...applications);
    } catch (error) {
      console.warn(`Error applying schema ${schema.id}:`, error);
    }
  }

  // Restore original technique name (or null if it was null)
  store.currentTechnique = originalTechnique;

  // Filter out applications with no valid deductions
  return allApplications.map(app => {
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

    return {
      ...app,
      deductions: validDeductions,
    };
  }).filter(app => app.deductions.length > 0);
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

