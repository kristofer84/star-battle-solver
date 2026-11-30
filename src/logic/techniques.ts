import type { PuzzleState } from '../types/puzzle';
import type { Hint, TechniqueId } from '../types/hints';
import type { TechniqueResult, Deduction } from '../types/deductions';
import type { SolverContext } from './solverContext';
import { contextNow, contextYield, resolveSolverContext, setActiveSolverContext } from './solverContext';
import { analyzeDeductionsWithContext } from './mainSolver';
import { filterValidDeductions, mergeDeductions } from './deductionUtils';
import { buildPuzzleCache, setActivePuzzleCache, clearActivePuzzleCache } from './puzzleCache';
import { findSchemaBasedResult } from './techniques/schemaBased';
import { techniqueNameById } from './techniqueNames';

export interface Technique {
  id: TechniqueId;
  name: string;
  /** When true, a single RAF yield is inserted before running so the UI can paint. */
  expensive?: boolean;
  /**
   * Registered but not run: the body returns null pending a rewrite. Kept in the
   * list so the guide, the technique manager and the ordering stay honest about
   * what exists. `liveTechniques` filters them out. No row carries it today;
   * the two bodies that did (finned-counts, set-differentials) were deleted
   * rather than kept as null stubs.
   */
  disabled?: boolean;
  /**
   * The technique's one entry point. Returns a ready hint, deductions the main
   * solver can resolve into a hint, or nothing. `findNextHint` calls only this.
   * The context is the one `findNextHint` was given (or resolved); a technique
   * that needs nothing from the host ignores it.
   */
  findResult(state: PuzzleState, context?: SolverContext): TechniqueResult | Promise<TechniqueResult>;
}

/**
 * Techniques in difficulty order.
 *
 * Ordering principles, as they were when the rules were separate rows:
 *   1. Basics (trivial, cheap, always applicable) first.
 *   2. Exclusion-family before counting — they're still O(n²) and very effective.
 *   3. Counting techniques in the middle.
 *   4. Shape/pattern idiosyncrasies after counting.
 *   5. The schema engine last, which by now carries every search-shaped rule.
 *
 * The entanglement rules were previously at position 9, before the exclusion family.
 * That was wrong: the exclusion-family rules are O(n²) and must-fire first; entanglement
 * is O(n³+) and should only run when simpler deductions are exhausted.
 *
 * After port 35 the basics, the exclusion family and the projection row are all
 * schemas, so the registry holds one row: the schema pass. The last non-schema
 * row, the disabled `finned-counts` counting body, was deleted (it returned null
 * unconditionally; finned counting is not implemented, and its counting ground
 * is G5_undercount / G6_overcount).
 */
export const techniquesInOrder: Technique[] = [
  // ── Basics ──────────────────────────────────────────────────────────────────
  //    trivial-marks is G34_trivialMarks, cross-empty-patterns is
  //    G33_crossEmptyPatterns and forced-placement is G35_forcedPlacement (a
  //    projection schema that emits area deductions only); simple-shapes is
  //    G13_simpleShapes. All of them live in src/logic/schemas/schemas/.
  // ── Exclusion family ────────────────────────────────────────────────────────
  //    exclusion itself is G7_exclusion; see src/logic/schemas/schemas/.
  //    adjacent-exclusion is G17_adjacentExclusion; see src/logic/schemas/schemas/.
  //    band-block-deficit is G21_bandBlockDeficit; see src/logic/schemas/schemas/.
  //    shared-row-column is G18_sharedRowColumn; see src/logic/schemas/schemas/.
  //    line-case-split is G28_lineCaseSplit, a branch schema with a plain-pass
  //    saturation step; forcing-chains is G27_forcingChains, a branch schema.
  //    region-candidates is G19_regionCandidates; see src/logic/schemas/schemas/.
  // ── Counting (ordered by win rate from benchmark; locked-outside-footprint,
  //    square-counting, undercounting and overcounting are G15/G12/G5/G6
  //    schemas now) ──────────────────────────────────────────────────────────
  //    partial-undercounting is G20_partialUndercount; see src/logic/schemas/schemas/.
  //    finned-counts had a row here; the body returned null and was deleted.
  //    composite-shapes is G14_compositeShapes, a tier-3 schema now.
  //    at-sea is G31_atSea, a tier-3 schema now.
  // ── Shape / pattern idiosyncrasies ──────────────────────────────────────────
  {
    id: 'schema-based',
    name: techniqueNameById['schema-based'],
    expensive: true,
    findResult: findSchemaBasedResult,
  },
  // ── Uniqueness (most expensive — backtracking solvers) ──────────────────────
  //    by-a-thread is G16_byAThread and by-a-thread-at-sea is
  //    G32_byAThreadAtSea, branch schemas now. The two entanglement rules are
  //    G29_entanglementPatterns and G30_entanglement, the last tier-3 schemas.
];

/**
 * One hint attempt.
 *
 * Everything this function used to read from the store or from the DOM — the
 * solve signal, the disabled technique list, the progress label, the deduction
 * pool, the developer log, the spinner and the frame yield — comes in through
 * `context`. Without one, the attempt runs headless: no callbacks fire and
 * `yield` resolves immediately, which is why the benchmark and the node tests
 * need neither a browser nor a `requestAnimationFrame` shim.
 */
export async function findNextHint(state: PuzzleState, context?: SolverContext): Promise<Hint | null> {
  const ctx = resolveSolverContext(context);
  const now = () => contextNow(ctx);
  const yieldControl = (reason: 'frame' | 'tick') => contextYield(ctx, reason);

  // Scope the context for helpers that cannot take a parameter (the solve
  // signal is read inside `schemas/helpers/bandHelpers.ts`' search loop).
  const previousContext = setActiveSolverContext(ctx);

  const startTime = now();
  const testedTechniques: Array<{ technique: string; timeMs: number }> = [];
  let accumulatedDeductions: Deduction[] = [];
  const allGeneratedDeductions: Deduction[] = [];
  const signal = ctx.signal ?? null;

  const MAX_TOTAL_TIME_MS = 30000;
  const MAX_TECHNIQUE_TIME_MS = 10000;

  ctx.onThinking?.(true);
  ctx.onProgress?.(null);
  ctx.onDeductions?.([]);

  // One initial yield so the UI can paint "thinking" state before we start.
  await yieldControl('tick');

  // Build shared cache once and install it as ambient — techniques retrieve it
  // via getPuzzleCache(state) without needing to thread a param.
  setActivePuzzleCache(state, buildPuzzleCache(state));

  function logAndReturn(hint: Hint, techName: string, techTimeMs: number, deductionList: Deduction[]): Hint {
    ctx.onDeductions?.(deductionList, allGeneratedDeductions);
    const n = hint.resultCells.length;
    const kind = hint.kind === 'place-star' ? (n !== 1 ? 'stars' : 'star') : (n !== 1 ? 'crosses' : 'cross');
    const contributingTechniques = deductionList.length > 0
      ? [...new Set(deductionList.map(d => techniqueNameById[d.technique] ?? d.technique).filter(t => t !== techName))]
      : undefined;
    ctx.onLog?.({
      timestamp: Date.now(),
      technique: techName,
      timeMs: techTimeMs,
      message: `${hint.explanation || `Found hint via ${techName}`} (${n} ${kind})`,
      testedTechniques,
      contributingTechniques,
    });
    return hint;
  }

  try {
    // Two tiers, run in order: every live cheap technique, then — only if the
    // cheap tier found nothing — every expensive one. `cheapTier` and
    // `expensiveTier` carry that split; their concatenation is
    // `hintSelectionOrder`, which is what the ordering tests assert on. The
    // outer loop is the escalation, spelled out rather than flattened so the
    // two passes stay visible.
    //
    // What the user sees when the total budget runs out: `break tiers` and a
    // null return, whether or not the cheap tier was already exhausted. The
    // caller (App.vue) then asks `probeSolvability`, and `solvabilityFromProbe`
    // turns "no hint found" into the `stuck` verdict, whose message is
    // "No technique in the list applies to this position...". So a budget
    // timeout and a genuinely stuck board look the same to the user; the
    // `[TIMEOUT]` log line is the only thing that tells them apart.
    tiers: for (const tier of [cheapTier, expensiveTier]) {
      for (const tech of tier) {
        if (signal?.aborted) return null;

        const elapsedTotal = now() - startTime;
        if (elapsedTotal > MAX_TOTAL_TIME_MS) {
          console.error(`[TIMEOUT] findNextHint exceeded ${MAX_TOTAL_TIME_MS}ms`);
          break tiers;
        }

        if (ctx.disabledTechniques?.includes(tech.id)) continue;

        ctx.onProgress?.(tech.name);

        // Yield one animation frame before expensive techniques so the UI can
        // paint the technique name and stay responsive. Fast techniques (the
        // basics) skip this to avoid ~32 ms of unnecessary frame-wait per step.
        if (tech.expensive) {
          await yieldControl('frame');
          if (signal?.aborted) return null;
        }

        const techStartTime = now();
        let result: TechniqueResult;

        try {
          const r = tech.findResult(state, ctx);
          result = r instanceof Promise ? await r : r;

          if (signal?.aborted) return null;

          const duration = now() - techStartTime;
          if (duration > MAX_TECHNIQUE_TIME_MS) {
            console.error(`[TIMEOUT] ${tech.name} took ${duration.toFixed(0)}ms`);
            result = { type: 'none' };
          }
        } catch (err) {
          console.error(`[ERROR] ${tech.name} failed:`, err);
          result = { type: 'none' };
        }

        const techTimeMs = now() - techStartTime;
        testedTechniques.push({ technique: tech.name, timeMs: techTimeMs });

        if (techTimeMs > 200) {
          console.warn(`[PERF] ${tech.name} took ${techTimeMs.toFixed(0)}ms`);
        }

        // First hint of any kind wins. There is no star-over-cross hoist: a star
        // held back the cross the user could have had in 5 ms (review P1-5), and
        // "a star is more informative" is not a rule the ordering can express.
        if (result.type === 'hint') {
          const deductionList = result.deductions ?? [];
          allGeneratedDeductions.push(...deductionList);
          return logAndReturn(result.hint, tech.name, techTimeMs, deductionList);
        }

        if (result.type === 'deductions') {
          allGeneratedDeductions.push(...result.deductions);
          accumulatedDeductions = mergeDeductions(accumulatedDeductions, result.deductions);

          const analysis = analyzeDeductionsWithContext(accumulatedDeductions, state);
          ctx.onDeductions?.(analysis.hint ? analysis.supportingDeductions : analysis.validDeductions);

          if (analysis.hint) {
            return logAndReturn(analysis.hint, tech.name, techTimeMs, analysis.supportingDeductions);
          }
        }
      }
    }

    const totalTimeMs = now() - startTime;
    const remainingDeductions = filterValidDeductions(accumulatedDeductions, state);
    ctx.onDeductions?.(remainingDeductions, allGeneratedDeductions);
    ctx.onLog?.({
      timestamp: Date.now(),
      technique: 'None',
      timeMs: totalTimeMs,
      message: 'No hint found',
      testedTechniques,
    });

    return null;
  } finally {
    clearActivePuzzleCache();
    ctx.onThinking?.(false);
    ctx.onProgress?.(null);
    setActiveSolverContext(previousContext);
  }
}

/** Techniques that actually run. `techniquesInOrder` also carries disabled rows. */
export const liveTechniques: Technique[] = techniquesInOrder.filter((t) => !t.disabled);

/**
 * The cheap tier: every live technique without `expensive`, in registry order.
 * This is the pass that must stay under a frame budget; it holds the whole
 * basics/exclusion/counting core.
 */
export const cheapTier: Technique[] = liveTechniques.filter((t) => !t.expensive);

/**
 * The escalation tier: the rest, in registry order. Runs only when the cheap
 * tier produced no hint at all, so its cost is paid once per step at worst.
 */
export const expensiveTier: Technique[] = liveTechniques.filter((t) => t.expensive);

/**
 * Selection order for one hint: `[...cheapTier, ...expensiveTier]`.
 *
 * The key is (tier, registry index), not kind and not cost: a cheaper tier
 * always wins over an earlier expensive row, and inside a tier the earlier
 * registry row wins. If two techniques in the same tier both fire, the first
 * one in this array returns and the later one is never asked, so the order is
 * deterministic and does not depend on Map/Set iteration.
 */
export const hintSelectionOrder: Technique[] = [...cheapTier, ...expensiveTier];

export { techniqueNameById } from './techniqueNames';
