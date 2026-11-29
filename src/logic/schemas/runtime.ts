/**
 * Runtime schema application system
 * Integrates with the existing solver hint system
 */

import type { PuzzleState } from '../../types/puzzle';
import type { HintHighlight } from '../../types/hints';
import { puzzleStateToBoardState } from './model/state';
import { getAllSchemas, getBranchSchemas } from './registry';
import type { Deduction, SchemaApplication, SchemaContext, SchemaDeduction } from './types';
import { commonDeductions, deadHypothesisDeductions } from './branchResolver';
import { renderExplanation } from './explanations/templates';
import { clearPackingCache } from './helpers/blockPacking';
import { store } from '../../store/puzzleStore';

/**
 * Tier 3 gate: run branch-capable schemas when no plain schema fires.
 *
 * Off on purpose. `getBranchSchemas()` is empty today (no branch schema is
 * registered yet; `line-case-split` and `forcing-chains` are still technique
 * files, see `specs/schema-engine.md` tier 3), so this path would do nothing
 * but cost a registry walk. It is wired here so the first branch schema only
 * has to be registered, not also integrated. Flip to true in the commit that
 * registers a branch schema, together with the corpus check in
 * `specs/schema-engine.md` §3.
 */
export const BRANCH_SCHEMAS_ENABLED = false;

/** Budget for the branch pass, same order of magnitude as the plain pass. */
const BRANCH_BUDGET_MS = 500;

export interface SchemaSearchOptions {
  /**
   * Override {@link BRANCH_SCHEMAS_ENABLED}. Production callers pass nothing;
   * tests use it to exercise the branch path while the flag is still off.
   */
  branchSchemasEnabled?: boolean;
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
  const schemaTimings: Record<string, number> = {};
  const schemaApplicationCounts: Record<string, number> = {};
  let totalSchemasChecked = 0;
  const HARD_BUDGET_MS = 500;
  const signal = store.solveAbortController?.signal ?? null;

  // Clear packing cache at start of each schema application
  // (state has changed, so previous cache entries are invalid)
  clearPackingCache();
  console.log('[DEBUG] Starting schema application')

  // Convert to board state
  const boardState = puzzleStateToBoardState(state);
  console.log('[DEBUG] Board state created')
  // Create schema context
  const ctx: SchemaContext = {
    state: boardState,
    puzzleState: state,
  };

  // Apply schemas with timing + hard global budget
  const allSchemas = getAllSchemas();
  console.log('[DEBUG] All schemas created', allSchemas.length)

  // Store original technique name to restore later
  const originalTechnique = store.currentTechnique;

  for (const schema of allSchemas) {
    if (signal?.aborted) {
      store.currentTechnique = originalTechnique;
      return null;
    }
    totalSchemasChecked++;
    const schemaStartTime = performance.now();
    
    // Update UI to show current schema being tested
    store.currentTechnique = `Schema: ${schema.id}`;
    
    // Yield to allow UI to update (but only occasionally to avoid too much overhead)
    if (totalSchemasChecked % 3 === 0) {
      await new Promise(resolve => {
        requestAnimationFrame(() => {
          requestAnimationFrame(resolve);
        });
      });
    }
    if (signal?.aborted) {
      store.currentTechnique = originalTechnique;
      return null;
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
        .filter(app => app.deductions.length > 0);

      if (applications.length > 0) {
        const app = applications[0];
        const { baseExplanation, baseHighlights } = buildSchemaNarrative(app, state);
        console.log('[DEBUG] Best schema application found', schema.id, 'schema time', performance.now() - startTime)
        // Restore original technique name
        store.currentTechnique = originalTechnique;
        return { app, baseExplanation, baseHighlights };
      }
      console.log('[DEBUG] Schema application not found', schema.id, 'schema time', performance.now() - startTime)
    } catch (error) {
      const schemaTime = performance.now() - schemaStartTime;
      schemaTimings[schema.id] = schemaTime;
      schemaApplicationCounts[schema.id] = 0;
      console.warn(`Error applying schema ${schema.id}:`, error);
    }

    if (performance.now() - startTime > HARD_BUDGET_MS) {
      break;
    }
  }

  // Tier 3: no plain schema fired, so give branch schemas a turn.
  if (options.branchSchemasEnabled ?? BRANCH_SCHEMAS_ENABLED) {
    const budgetMs = Math.max(0, HARD_BUDGET_MS - (performance.now() - startTime));
    const branchApp = await findBranchSchemaApplication(state, ctx, { signal, budgetMs });
    if (branchApp) {
      const { baseExplanation, baseHighlights } = buildSchemaNarrative(branchApp, state);
      store.currentTechnique = originalTechnique;
      return { app: branchApp, baseExplanation, baseHighlights };
    }
  }

  // Restore original technique name
  store.currentTechnique = originalTechnique;
  return null;
}

/**
 * Run the branch-capable schemas and resolve their cases into plain cell marks.
 *
 * Each `SchemaBranch[]` goes through the two resolvers in `branchResolver.ts`:
 *
 * - `commonDeductions` — a fact forced in every surviving case; here the
 *   technique-independent version of `lineCaseSplit`'s cross-line intersection.
 * - `deadHypothesisDeductions` — the negation of a case that only dies; here
 *   the technique-independent version of `forcingChains`' cell mark.
 *
 * Only cell deductions become marks. Block, area, exclusive-set and
 * area-relation facts need the deduction pool that tier 4 installs; emitting
 * them from here would be the `as any` shim §2.1 removes. The marks are handed
 * to the caller as a `SchemaApplication`, so the existing verifier
 * (`verifyAndBuildSchemaHint`) checks them exactly like a plain schema's.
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
  const size = state.def.size;

  for (const schema of getBranchSchemas()) {
    if (signal?.aborted) return null;

    try {
      const branches = await schema.branch(ctx);
      if (branches.length === 0) continue;

      const resolved: SchemaDeduction[] = [
        ...commonDeductions(branches),
        ...deadHypothesisDeductions(branches),
      ];
      const deductions = cellMarks(resolved, state);
      if (deductions.length === 0) continue;

      return {
        schemaId: schema.id,
        params: { branches: branches.length },
        deductions,
        // The branch schemas carry no explanation instance yet: rendering the
        // cases (hypothesis → forced → contradiction) is part of porting
        // `lineCaseSplit`/`forcingChains` into `schemas/schemas/`.
        explanation: { schemaId: schema.id, steps: [] },
      };
    } catch (error) {
      console.warn(`Error branching schema ${schema.id}:`, error);
    }

    if (performance.now() - startTime > budgetMs) break;
  }

  return null;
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
 * Get all schema applications (for deduction collection)
 * Updates store.currentTechnique with schema IDs during testing
 */
export async function getAllSchemaApplications(state: PuzzleState): Promise<SchemaApplication[]> {
  clearPackingCache();
  const boardState = puzzleStateToBoardState(state);
  const ctx: SchemaContext = { state: boardState, puzzleState: state };
  const allSchemas = getAllSchemas();
  const allApplications: SchemaApplication[] = [];
  const signal = store.solveAbortController?.signal ?? null;

  // Store original technique name to restore later
  const originalTechnique = store.currentTechnique;

  for (const schema of allSchemas) {
    if (signal?.aborted) {
      break;
    }
    try {
      // Update UI to show current schema being tested
      store.currentTechnique = `Schema: ${schema.id}`;
      
      // Yield to allow UI to update
      await new Promise(resolve => {
        requestAnimationFrame(() => {
          requestAnimationFrame(resolve);
        });
      });
      if (signal?.aborted) {
        break;
      }

      console.log(`[SCHEMA] ${schema.id} starting`);
      const t0 = performance.now();
      const applications = await schema.apply(ctx);
      console.log(`[SCHEMA] ${schema.id} completed in ${(performance.now() - t0).toFixed(1)}ms`);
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

