import type { PuzzleState } from '../types/puzzle';
import type { Hint, TechniqueId } from '../types/hints';
import type { TechniqueResult, Deduction } from '../types/deductions';
import { addLogEntry, store, updateDeductionStats } from '../store/puzzleStore';
import { analyzeDeductionsWithContext } from './mainSolver';
import { filterValidDeductions, mergeDeductions } from './deductionUtils';
import { buildPuzzleCache, setActivePuzzleCache, clearActivePuzzleCache } from './puzzleCache';
import { findTrivialMarksResult } from './techniques/trivialMarks';
import { findSquareCountingResult } from './techniques/squareCounting';
import { findCrossEmptyPatternsResult } from './techniques/crossEmptyPatterns';
import { findSharedRowColumnResult } from './techniques/sharedRowColumn';
import { findExclusionResult } from './techniques/exclusion';
import { findAdjacentExclusionResult } from './techniques/adjacentExclusion';
import { findBandBlockDeficitResult } from './techniques/bandBlockDeficit';
import { findForcedPlacementResult } from './techniques/forcedPlacement';
import { findLineCaseSplitResult } from './techniques/lineCaseSplit';
import { findSimpleShapesResult } from './techniques/simpleShapes';
import { findPartialUndercountingResult } from './techniques/partialUndercounting';
import { findLockedOutsideFootprintResult } from './techniques/lockedOutsideFootprint';
import { findFinnedCountsResult } from './techniques/finnedCounts';
import { findCompositeShapesResult } from './techniques/compositeShapes';
import { findSqueezeResult } from './techniques/squeeze';
import { findSetDifferentialsResult } from './techniques/setDifferentials';
import { findByAThreadResult } from './techniques/byAThread';
import { findAtSeaResult } from './techniques/atSea';
import { findByAThreadAtSeaResult } from './techniques/byAThreadAtSea';
import { findKissingLsResult } from './techniques/kissingLs';
import { findTheMResult } from './techniques/theM';
import { findPressuredTsResult } from './techniques/pressuredTs';
import { findFishResult } from './techniques/fish';
import { findNRooksResult } from './techniques/nRooks';
import { findEntanglementResult } from './techniques/entanglement';
import { findEntanglementPatternResult } from './techniques/entanglementPatterns';
import { findSchemaBasedResult } from './techniques/schemaBased';
import { findRegionCandidatesResult } from './techniques/regionCandidates';
import { findForcingChainsResult } from './techniques/forcingChains';
import { techniqueNameById } from './techniqueNames';

export interface Technique {
  id: TechniqueId;
  name: string;
  /** When true, a single RAF yield is inserted before running so the UI can paint. */
  expensive?: boolean;
  /**
   * Registered but not run: the body returns null pending a rewrite. Kept in the
   * list so the guide, the technique manager and the ordering stay honest about
   * what exists. `liveTechniques` filters them out.
   */
  disabled?: boolean;
  /**
   * The technique's one entry point. Returns a ready hint, deductions the main
   * solver can resolve into a hint, or nothing. `findNextHint` calls only this.
   */
  findResult(state: PuzzleState): TechniqueResult | Promise<TechniqueResult>;
}

/**
 * Techniques in difficulty order.
 *
 * Ordering principles:
 *   1. Basics (trivial, cheap, always applicable) first.
 *   2. Exclusion-family before counting — they're still O(n²) and very effective.
 *   3. Counting techniques (locked-outside-footprint→set-differentials) in middle.
 *   4. Shape/pattern idiosyncrasies after counting.
 *   5. Expensive search techniques (entanglement, by-a-thread) last.
 *
 * entanglement was previously at position 9, before exclusion (#15). That was wrong:
 * exclusion is O(n²) and must-fire first; entanglement is O(n³+) and should only run
 * when simpler deductions are exhausted.
 */
export const techniquesInOrder: Technique[] = [
  // ── Basics ──────────────────────────────────────────────────────────────────
  {
    id: 'trivial-marks',
    name: techniqueNameById['trivial-marks'],
    findResult: findTrivialMarksResult,
  },
  {
    id: 'simple-shapes',
    name: techniqueNameById['simple-shapes'],
    findResult: findSimpleShapesResult,
  },
  // ── Exclusion family ────────────────────────────────────────────────────────
  {
    id: 'exclusion',
    name: techniqueNameById['exclusion'],
    findResult: findExclusionResult,
  },
  {
    id: 'adjacent-exclusion',
    name: techniqueNameById['adjacent-exclusion'],
    expensive: true,
    findResult: findAdjacentExclusionResult,
  },
  {
    id: 'band-block-deficit',
    name: techniqueNameById['band-block-deficit'],
    findResult: findBandBlockDeficitResult,
  },
  {
    id: 'shared-row-column',
    name: techniqueNameById['shared-row-column'],
    expensive: true,
    findResult: findSharedRowColumnResult,
  },
  {
    id: 'cross-empty-patterns',
    name: techniqueNameById['cross-empty-patterns'],
    findResult: findCrossEmptyPatternsResult,
  },
  {
    id: 'forced-placement',
    name: techniqueNameById['forced-placement'],
    findResult: findForcedPlacementResult,
  },
  {
    id: 'line-case-split',
    name: techniqueNameById['line-case-split'],
    expensive: true,
    findResult: findLineCaseSplitResult,
  },
  {
    id: 'region-candidates',
    name: techniqueNameById['region-candidates'],
    expensive: true,
    findResult: findRegionCandidatesResult,
  },
  {
    id: 'forcing-chains',
    name: techniqueNameById['forcing-chains'],
    expensive: true,
    findResult: findForcingChainsResult,
  },
  // ── Counting (ordered by win rate from benchmark; undercounting and
  //    overcounting are G5/G6 schemas now) ──────────────────────────────────
  {
    id: 'locked-outside-footprint',
    name: techniqueNameById['locked-outside-footprint'],
    expensive: true,
    findResult: findLockedOutsideFootprintResult,
  },
  {
    id: 'square-counting',
    name: techniqueNameById['square-counting'],
    expensive: true,
    findResult: findSquareCountingResult,
  },
  {
    id: 'partial-undercounting',
    name: techniqueNameById['partial-undercounting'],
    expensive: true,
    findResult: findPartialUndercountingResult,
  },
  {
    id: 'finned-counts',
    name: techniqueNameById['finned-counts'],
    disabled: true,
    expensive: true,
    findResult: findFinnedCountsResult,
  },
  {
    id: 'composite-shapes',
    name: techniqueNameById['composite-shapes'],
    expensive: true,
    findResult: findCompositeShapesResult,
  },
  {
    id: 'squeeze',
    name: techniqueNameById['squeeze'],
    expensive: true,
    findResult: findSqueezeResult,
  },
  {
    id: 'set-differentials',
    name: techniqueNameById['set-differentials'],
    disabled: true,
    expensive: true,
    findResult: findSetDifferentialsResult,
  },
  // ── Shape / pattern idiosyncrasies ──────────────────────────────────────────
  {
    id: 'at-sea',
    name: techniqueNameById['at-sea'],
    expensive: true,
    findResult: findAtSeaResult,
  },
  {
    id: 'kissing-ls',
    name: techniqueNameById['kissing-ls'],
    expensive: true,
    findResult: findKissingLsResult,
  },
  {
    id: 'the-m',
    name: techniqueNameById['the-m'],
    expensive: true,
    findResult: findTheMResult,
  },
  {
    id: 'pressured-ts',
    name: techniqueNameById['pressured-ts'],
    expensive: true,
    findResult: findPressuredTsResult,
  },
  {
    id: 'fish',
    name: techniqueNameById['fish'],
    expensive: true,
    findResult: findFishResult,
  },
  {
    id: 'n-rooks',
    name: techniqueNameById['n-rooks'],
    expensive: true,
    findResult: findNRooksResult,
  },
  {
    id: 'schema-based',
    name: techniqueNameById['schema-based'],
    expensive: true,
    findResult: findSchemaBasedResult,
  },
  {
    id: 'entanglement-patterns',
    name: techniqueNameById['entanglement-patterns'],
    expensive: true,
    findResult: findEntanglementPatternResult,
  },
  // ── Expensive search (moved from position 9 to here) ────────────────────────
  {
    id: 'entanglement',
    name: techniqueNameById['entanglement'],
    expensive: true,
    findResult: findEntanglementResult,
  },
  // ── Uniqueness (most expensive — backtracking solvers) ──────────────────────
  {
    id: 'by-a-thread',
    name: techniqueNameById['by-a-thread'],
    expensive: true,
    findResult: findByAThreadResult,
  },
  {
    id: 'by-a-thread-at-sea',
    name: techniqueNameById['by-a-thread-at-sea'],
    expensive: true,
    findResult: findByAThreadAtSeaResult,
  },
];

/** Single requestAnimationFrame yield — lets the browser paint one frame. */
function yieldFrame(): Promise<void> {
  return new Promise(resolve => requestAnimationFrame(() => resolve()));
}

export async function findNextHint(state: PuzzleState): Promise<Hint | null> {
  const startTime = performance.now();
  const testedTechniques: Array<{ technique: string; timeMs: number }> = [];
  let accumulatedDeductions: Deduction[] = [];
  const allGeneratedDeductions: Deduction[] = [];
  const signal = store.solveAbortController?.signal ?? null;

  const MAX_TOTAL_TIME_MS = 30000;
  const MAX_TECHNIQUE_TIME_MS = 10000;

  store.isThinking = true;
  store.currentTechnique = null;
  store.filteredDeductions = [];

  // One initial yield so the UI can paint "thinking" state before we start.
  await new Promise(resolve => setTimeout(resolve, 0));

  // Build shared cache once and install it as ambient — techniques retrieve it
  // via getPuzzleCache(state) without needing to thread a param.
  setActivePuzzleCache(state, buildPuzzleCache(state));

  function logAndReturn(hint: Hint, techName: string, techTimeMs: number, deductionList: Deduction[]): Hint {
    store.filteredDeductions = deductionList;
    updateDeductionStats(allGeneratedDeductions, deductionList);
    const n = hint.resultCells.length;
    const kind = hint.kind === 'place-star' ? (n !== 1 ? 'stars' : 'star') : (n !== 1 ? 'crosses' : 'cross');
    const contributingTechniques = deductionList.length > 0
      ? [...new Set(deductionList.map(d => techniqueNameById[d.technique] ?? d.technique).filter(t => t !== techName))]
      : undefined;
    addLogEntry({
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

        const elapsedTotal = performance.now() - startTime;
        if (elapsedTotal > MAX_TOTAL_TIME_MS) {
          console.error(`[TIMEOUT] findNextHint exceeded ${MAX_TOTAL_TIME_MS}ms`);
          break tiers;
        }

        if (store.disabledTechniques.includes(tech.id)) continue;

        store.currentTechnique = tech.name;

        // Yield one animation frame before expensive techniques so the UI can
        // paint the technique name and stay responsive. Fast techniques (the
        // basics) skip this to avoid ~32 ms of unnecessary frame-wait per step.
        if (tech.expensive) {
          await yieldFrame();
          if (signal?.aborted) return null;
        }

        const techStartTime = performance.now();
        let result: TechniqueResult;

        try {
          const r = tech.findResult(state);
          result = r instanceof Promise ? await r : r;

          if (signal?.aborted) return null;

          const duration = performance.now() - techStartTime;
          if (duration > MAX_TECHNIQUE_TIME_MS) {
            console.error(`[TIMEOUT] ${tech.name} took ${duration.toFixed(0)}ms`);
            result = { type: 'none' };
          }
        } catch (err) {
          console.error(`[ERROR] ${tech.name} failed:`, err);
          result = { type: 'none' };
        }

        const techTimeMs = performance.now() - techStartTime;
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
          store.filteredDeductions = analysis.hint ? analysis.supportingDeductions : analysis.validDeductions;

          if (analysis.hint) {
            return logAndReturn(analysis.hint, tech.name, techTimeMs, analysis.supportingDeductions);
          }
        }
      }
    }

    const totalTimeMs = performance.now() - startTime;
    store.filteredDeductions = filterValidDeductions(accumulatedDeductions, state);
    updateDeductionStats(allGeneratedDeductions, store.filteredDeductions);
    addLogEntry({
      timestamp: Date.now(),
      technique: 'None',
      timeMs: totalTimeMs,
      message: 'No hint found',
      testedTechniques,
    });

    return null;
  } finally {
    clearActivePuzzleCache();
    store.isThinking = false;
    store.currentTechnique = null;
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
