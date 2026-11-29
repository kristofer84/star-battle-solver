import type { PuzzleState } from '../types/puzzle';
import type { Hint, TechniqueId } from '../types/hints';
import type { TechniqueResult, Deduction } from '../types/deductions';
import { addLogEntry, store, updateDeductionStats } from '../store/puzzleStore';
import { analyzeDeductionsWithContext } from './mainSolver';
import { filterValidDeductions, mergeDeductions } from './deductionUtils';
import { buildPuzzleCache, setActivePuzzleCache, clearActivePuzzleCache } from './puzzleCache';
import { findTrivialMarksHint, findTrivialMarksResult } from './techniques/trivialMarks';
import { findLockedLineHint, findLockedLineResult } from './techniques/lockedLine';
import { findAdjacentRowColHint, findAdjacentRowColResult } from './techniques/adjacentRowCol';
import { findTwoByTwoHint, findTwoByTwoResult } from './techniques/twoByTwo';
import { findSquareCountingHint, findSquareCountingResult } from './techniques/squareCounting';
import { findCrossPressureHint, findCrossPressureResult } from './techniques/crossPressure';
import { findCrossEmptyPatternsHint, findCrossEmptyPatternsResult } from './techniques/crossEmptyPatterns';
import { findSharedRowColumnHint, findSharedRowColumnResult } from './techniques/sharedRowColumn';
import { findExactFillHint, findExactFillResult } from './techniques/exactFill';
import { findExclusionHint, findExclusionResult } from './techniques/exclusion';
import { findPressuredExclusionHint, findPressuredExclusionResult } from './techniques/pressuredExclusion';
import { findAdjacentExclusionHint, findAdjacentExclusionResult } from './techniques/adjacentExclusion';
import { findBandBlockDeficitHint, findBandBlockDeficitResult } from './techniques/bandBlockDeficit';
import { findForcedPlacementHint, findForcedPlacementResult } from './techniques/forcedPlacement';
import { findLineCaseSplitHint, findLineCaseSplitResult } from './techniques/lineCaseSplit';
import { findSimpleShapesHint, findSimpleShapesResult } from './techniques/simpleShapes';
import { findUndercountingHint, findUndercountingResult, findPartialUndercountingHint, findPartialUndercountingResult } from './techniques/undercounting';
import { findOvercountingHint, findOvercountingResult, findPartialOvercountingHint, findPartialOvercountingResult, findLockedOutsideFootprintHint, findLockedOutsideFootprintResult } from './techniques/overcounting';
import { findFinnedCountsHint, findFinnedCountsResult } from './techniques/finnedCounts';
import { findCompositeShapesHint, findCompositeShapesResult } from './techniques/compositeShapes';
import { findSqueezeHint, findSqueezeResult } from './techniques/squeeze';
import { findSetDifferentialsHint, findSetDifferentialsResult } from './techniques/setDifferentials';
import { findByAThreadHint, findByAThreadResult } from './techniques/byAThread';
import { findAtSeaHint, findAtSeaResult } from './techniques/atSea';
import { findByAThreadAtSeaHint, findByAThreadAtSeaResult } from './techniques/byAThreadAtSea';
import { findKissingLsHint, findKissingLsResult } from './techniques/kissingLs';
import { findTheMHint, findTheMResult } from './techniques/theM';
import { findPressuredTsHint, findPressuredTsResult } from './techniques/pressuredTs';
import { findFishHint, findFishResult } from './techniques/fish';
import { findNRooksHint, findNRooksResult } from './techniques/nRooks';
import { findEntanglementHint, findEntanglementResult } from './techniques/entanglement';
import { findEntanglementPatternHint, findEntanglementPatternResult } from './techniques/entanglementPatterns';
import { findSchemaBasedHint, findSchemaBasedResult } from './techniques/schemaBased';
import { findRegionCandidatesHint, findRegionCandidatesResult } from './techniques/regionCandidates';
import { findForcingChainsHint, findForcingChainsResult } from './techniques/forcingChains';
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
  findHint(state: PuzzleState): Hint | null | Promise<Hint | null>;
  findResult?(state: PuzzleState): TechniqueResult | Promise<TechniqueResult>;
}

/**
 * Techniques in difficulty order.
 *
 * Ordering principles:
 *   1. Basics (trivial, cheap, always applicable) first.
 *   2. Exclusion-family before counting — they're still O(n²) and very effective.
 *   3. Counting techniques (undercounting→set-differentials) in middle.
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
    findHint: findTrivialMarksHint,
    findResult: findTrivialMarksResult,
  },
  {
    id: 'locked-line',
    name: techniqueNameById['locked-line'],
    findHint: findLockedLineHint,
    findResult: findLockedLineResult,
  },
  {
    id: 'adjacent-row-col',
    name: techniqueNameById['adjacent-row-col'],
    findHint: findAdjacentRowColHint,
    findResult: findAdjacentRowColResult,
  },
  {
    id: 'two-by-two',
    name: techniqueNameById['two-by-two'],
    findHint: findTwoByTwoHint,
    findResult: findTwoByTwoResult,
  },
  {
    id: 'exact-fill',
    name: techniqueNameById['exact-fill'],
    findHint: findExactFillHint,
    findResult: findExactFillResult,
  },
  {
    id: 'simple-shapes',
    name: techniqueNameById['simple-shapes'],
    findHint: findSimpleShapesHint,
    findResult: findSimpleShapesResult,
  },
  // ── Exclusion family ────────────────────────────────────────────────────────
  {
    id: 'exclusion',
    name: techniqueNameById['exclusion'],
    findHint: findExclusionHint,
    findResult: findExclusionResult,
  },
  {
    id: 'pressured-exclusion',
    name: techniqueNameById['pressured-exclusion'],
    expensive: true,
    findHint: findPressuredExclusionHint,
    findResult: findPressuredExclusionResult,
  },
  {
    id: 'adjacent-exclusion',
    name: techniqueNameById['adjacent-exclusion'],
    expensive: true,
    findHint: findAdjacentExclusionHint,
    findResult: findAdjacentExclusionResult,
  },
  {
    id: 'band-block-deficit',
    name: techniqueNameById['band-block-deficit'],
    findHint: findBandBlockDeficitHint,
    findResult: findBandBlockDeficitResult,
  },
  {
    id: 'shared-row-column',
    name: techniqueNameById['shared-row-column'],
    expensive: true,
    findHint: findSharedRowColumnHint,
    findResult: findSharedRowColumnResult,
  },
  {
    id: 'cross-empty-patterns',
    name: techniqueNameById['cross-empty-patterns'],
    findHint: findCrossEmptyPatternsHint,
    findResult: findCrossEmptyPatternsResult,
  },
  {
    id: 'cross-pressure',
    name: techniqueNameById['cross-pressure'],
    findHint: findCrossPressureHint,
    findResult: findCrossPressureResult,
  },
  {
    id: 'forced-placement',
    name: techniqueNameById['forced-placement'],
    findHint: findForcedPlacementHint,
    findResult: findForcedPlacementResult,
  },
  {
    id: 'line-case-split',
    name: techniqueNameById['line-case-split'],
    expensive: true,
    findHint: findLineCaseSplitHint,
    findResult: findLineCaseSplitResult,
  },
  {
    id: 'region-candidates',
    name: techniqueNameById['region-candidates'],
    expensive: true,
    findHint: findRegionCandidatesHint,
    findResult: findRegionCandidatesResult,
  },
  {
    id: 'forcing-chains',
    name: techniqueNameById['forcing-chains'],
    expensive: true,
    findHint: findForcingChainsHint,
    findResult: findForcingChainsResult,
  },
  // ── Counting (ordered by win rate from benchmark) ───────────────────────────
  {
    id: 'overcounting',
    name: techniqueNameById['overcounting'],
    expensive: true,
    findHint: findOvercountingHint,
    findResult: findOvercountingResult,
  },
  {
    id: 'partial-overcounting',
    name: techniqueNameById['partial-overcounting'],
    expensive: true,
    findHint: findPartialOvercountingHint,
    findResult: findPartialOvercountingResult,
  },
  {
    id: 'locked-outside-footprint',
    name: techniqueNameById['locked-outside-footprint'],
    expensive: true,
    findHint: findLockedOutsideFootprintHint,
    findResult: findLockedOutsideFootprintResult,
  },
  {
    id: 'square-counting',
    name: techniqueNameById['square-counting'],
    expensive: true,
    findHint: findSquareCountingHint,
    findResult: findSquareCountingResult,
  },
  {
    id: 'undercounting',
    name: techniqueNameById['undercounting'],
    expensive: true,
    findHint: findUndercountingHint,
    findResult: findUndercountingResult,
  },
  {
    id: 'partial-undercounting',
    name: techniqueNameById['partial-undercounting'],
    expensive: true,
    findHint: findPartialUndercountingHint,
    findResult: findPartialUndercountingResult,
  },
  {
    id: 'finned-counts',
    name: techniqueNameById['finned-counts'],
    disabled: true,
    expensive: true,
    findHint: findFinnedCountsHint,
    findResult: findFinnedCountsResult,
  },
  {
    id: 'composite-shapes',
    name: techniqueNameById['composite-shapes'],
    expensive: true,
    findHint: findCompositeShapesHint,
    findResult: findCompositeShapesResult,
  },
  {
    id: 'squeeze',
    name: techniqueNameById['squeeze'],
    expensive: true,
    findHint: findSqueezeHint,
    findResult: findSqueezeResult,
  },
  {
    id: 'set-differentials',
    name: techniqueNameById['set-differentials'],
    disabled: true,
    expensive: true,
    findHint: findSetDifferentialsHint,
    findResult: findSetDifferentialsResult,
  },
  // ── Shape / pattern idiosyncrasies ──────────────────────────────────────────
  {
    id: 'at-sea',
    name: techniqueNameById['at-sea'],
    expensive: true,
    findHint: findAtSeaHint,
    findResult: findAtSeaResult,
  },
  {
    id: 'kissing-ls',
    name: techniqueNameById['kissing-ls'],
    expensive: true,
    findHint: findKissingLsHint,
    findResult: findKissingLsResult,
  },
  {
    id: 'the-m',
    name: techniqueNameById['the-m'],
    expensive: true,
    findHint: findTheMHint,
    findResult: findTheMResult,
  },
  {
    id: 'pressured-ts',
    name: techniqueNameById['pressured-ts'],
    expensive: true,
    findHint: findPressuredTsHint,
    findResult: findPressuredTsResult,
  },
  {
    id: 'fish',
    name: techniqueNameById['fish'],
    expensive: true,
    findHint: findFishHint,
    findResult: findFishResult,
  },
  {
    id: 'n-rooks',
    name: techniqueNameById['n-rooks'],
    expensive: true,
    findHint: findNRooksHint,
    findResult: findNRooksResult,
  },
  {
    id: 'schema-based',
    name: techniqueNameById['schema-based'],
    expensive: true,
    findHint: findSchemaBasedHint,
    findResult: findSchemaBasedResult,
  },
  {
    id: 'entanglement-patterns',
    name: techniqueNameById['entanglement-patterns'],
    expensive: true,
    findHint: findEntanglementPatternHint,
    findResult: findEntanglementPatternResult,
  },
  // ── Expensive search (moved from position 9 to here) ────────────────────────
  {
    id: 'entanglement',
    name: techniqueNameById['entanglement'],
    expensive: true,
    findHint: findEntanglementHint,
    findResult: findEntanglementResult,
  },
  // ── Uniqueness (most expensive — backtracking solvers) ──────────────────────
  {
    id: 'by-a-thread',
    name: techniqueNameById['by-a-thread'],
    expensive: true,
    findHint: findByAThreadHint,
    findResult: findByAThreadResult,
  },
  {
    id: 'by-a-thread-at-sea',
    name: techniqueNameById['by-a-thread-at-sea'],
    expensive: true,
    findHint: findByAThreadAtSeaHint,
    findResult: findByAThreadAtSeaResult,
  },
];

function wrapOldTechniqueResult(hint: Hint | null): TechniqueResult {
  return hint ? { type: 'hint', hint } : { type: 'none' };
}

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

  // When a place-cross hint is found first, we store it and keep scanning for a
  // place-star hint. Star placements always take precedence because they are more
  // informative (the cross is often just a consequence of a nearby forced star).
  let firstCrossHint: { hint: Hint; techName: string; techTimeMs: number; deductions: Deduction[] } | null = null;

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
    for (const tech of liveTechniques) {
      if (signal?.aborted) return null;

      const elapsedTotal = performance.now() - startTime;
      if (elapsedTotal > MAX_TOTAL_TIME_MS) {
        console.error(`[TIMEOUT] findNextHint exceeded ${MAX_TOTAL_TIME_MS}ms`);
        break;
      }

      if (store.disabledTechniques.includes(tech.id)) continue;

      // If we already have a cross hint and are about to run an expensive
      // technique, stop — we've scanned all cheap techniques for a star and
      // found none. Return the cross rather than spending seconds on costly
      // techniques that are unlikely to produce a simpler star deduction.
      if (firstCrossHint !== null && tech.expensive) break;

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
        if (tech.findResult) {
          const r = tech.findResult(state);
          result = r instanceof Promise ? await r : r;
        } else {
          const h = tech.findHint(state);
          result = wrapOldTechniqueResult(h instanceof Promise ? await h : h);
        }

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

      if (result.type === 'hint') {
        const deductionList = result.deductions ?? [];
        allGeneratedDeductions.push(...deductionList);
        if (result.hint.kind === 'place-star') {
          // Star placements take priority — return immediately.
          return logAndReturn(result.hint, tech.name, techTimeMs, deductionList);
        }
        // place-cross: save it if it's the first, then keep scanning for a star.
        if (firstCrossHint === null) {
          firstCrossHint = { hint: result.hint, techName: tech.name, techTimeMs, deductions: deductionList };
        }
        continue;
      }

      if (result.type === 'deductions') {
        allGeneratedDeductions.push(...result.deductions);
        accumulatedDeductions = mergeDeductions(accumulatedDeductions, result.deductions);

        const analysis = analyzeDeductionsWithContext(accumulatedDeductions, state);
        store.filteredDeductions = analysis.hint ? analysis.supportingDeductions : analysis.validDeductions;

        if (analysis.hint) {
          const deductionList = analysis.supportingDeductions;
          if (analysis.hint.kind === 'place-star') {
            return logAndReturn(analysis.hint, tech.name, techTimeMs, deductionList);
          }
          if (firstCrossHint === null) {
            firstCrossHint = { hint: analysis.hint, techName: tech.name, techTimeMs, deductions: deductionList };
          }
        }
      }
    }

    // No star hint found — return the earliest cross hint if one was collected.
    if (firstCrossHint !== null) {
      return logAndReturn(firstCrossHint.hint, firstCrossHint.techName, firstCrossHint.techTimeMs, firstCrossHint.deductions);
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

export { techniqueNameById } from './techniqueNames';
