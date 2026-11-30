/**
 * G29 – Entanglement Patterns (mined matcher)
 *
 * Port of the deleted `techniques/entanglementPatterns.ts`. The rule is not
 * computed here, it is pre-computed: `src/specs/entanglements/*.json` holds
 * mined rules, each a canonical star configuration together with the cells that
 * were always empty when that configuration occurred, quoted with the number of
 * boards it was mined from. `entanglements/matcher.ts` maps a canonical
 * configuration onto this board with one of the eight D4 transforms plus a
 * translation offset, and `entanglements/features.ts` evaluates the constraint
 * features a rule was mined under. This schema is the thin wrapper over that
 * pipeline: it walks the rule families in the order the technique did and turns
 * the first set of cells that survives verification into one application.
 *
 * Soundness gate. A mined rule was found on other boards, so it can point at a
 * cell that some solution of this board fills with a star
 * (`tests/regressions/README-entanglement.md` records exactly that case: pattern
 * [161030] forced a cross on (8,3), a star in the user's completed board).
 * Every candidate therefore goes through `verifyForcedCells`, which counts
 * solutions under the opposite assumption and keeps only the cells it proves.
 * A cell the counter cannot prove, or cannot finish counting for (timeout, cap),
 * is dropped rather than guessed, and a rule whose whole candidate set is
 * dropped is not an application at all; the next rule is tried. The verifier
 * runs on the technique's default budget, not a smaller one, so the gate that
 * keeps this rule honest is exactly the gate that already held it.
 *
 * This is the one schema that searches inside `apply()`. The rule *is* a
 * mined pattern, so the proof that the pattern applies here can only be a
 * count; the schema contract in `specs/schema-engine.md` §1 gives that job to
 * the verifier, and the verifier is what decides which cells reach the user.
 * The runtime's own verifier then re-checks the first deduction and finds it in
 * the shared verification cache, so the check is paid once.
 *
 * Deductions: one `forceEmpty` cell (a cross) per proved cell; every family in
 * the data forces emptiness. Only the first surviving rule becomes an
 * application, which is the technique's own early return: the plain pass takes
 * `applications[0]` and never asks for a second rule.
 *
 * Tier 3, priority 29: the mined family, after the counting and projection
 * rules, so a rule the board can explain from its own geometry always wins.
 */

import type { Coords, PuzzleState } from '../../../types/puzzle';
import type {
  ConstrainedRule,
  LoadedEntanglementSpec,
  PairEntanglementPattern,
  TripleRule,
} from '../../../types/entanglements';
import type {
  ExplanationInstance,
  Schema,
  SchemaApplication,
  SchemaContext,
  SchemaDeduction,
} from '../types';
import { CellState } from '../model/types';
import type { CellClaim } from '../explanation/claims';
import {
  filterSpecsByPuzzle,
  getConstrainedRuleId,
  getPairPatternId,
  getTripleRuleId,
  loadEntanglementSpecs,
} from '../../entanglements/loader';
import {
  applyConstrainedRule,
  applyPairPattern,
  applyTripleRule,
  getAllPlacedStars,
} from '../../entanglements/matcher';
import { logEntanglementDebug, warnEntanglementDebug } from '../../entanglements/debug';
import { verifyForcedCells } from '../../verification/forceVerifier';
import { coordsToCellId } from '../deductionBridge';

/** Which family of mined rule produced the match. */
type PatternFamily = 'triple' | 'constrained' | 'pair';

/** One rule that matched this board, before its cells are verified. */
interface PatternMatch {
  family: PatternFamily;
  patternId: string;
  /** The cells the rule claims are empty. */
  candidates: Coords[];
  /** Boards the rule was mined from (pair patterns: compatible solutions). */
  occurrences: number;
  /** The mined constraint features the rule holds under. */
  features: string[];
}

/**
 * The spec files, loaded once. `loadEntanglementSpecs` is synchronous: the JSON
 * is imported by `src/specs/entanglements/index.ts`, so this is parsing, not
 * I/O. A failed load leaves an empty list rather than throwing from a schema,
 * which is the behaviour the technique had.
 */
let cachedSpecs: LoadedEntanglementSpec[] | null = null;

function specs(): LoadedEntanglementSpec[] {
  if (cachedSpecs !== null) return cachedSpecs;
  try {
    cachedSpecs = loadEntanglementSpecs();
    logEntanglementDebug(`[G29] loaded ${cachedSpecs.length} entanglement spec file(s)`);
  } catch (error) {
    warnEntanglementDebug('[G29] failed to load entanglement specs:', error);
    cachedSpecs = [];
  }
  return cachedSpecs;
}

/** A rule that matched, with everything the explanation needs. */
function tripleMatch(rule: TripleRule, candidates: Coords[]): PatternMatch {
  return {
    family: 'triple',
    patternId: getTripleRuleId(rule),
    candidates,
    occurrences: rule.occurrences,
    features: rule.constraint_features,
  };
}

function constrainedMatch(rule: ConstrainedRule, candidates: Coords[]): PatternMatch {
  return {
    family: 'constrained',
    patternId: getConstrainedRuleId(rule),
    candidates,
    occurrences: rule.occurrences,
    features: rule.constraint_features,
  };
}

function pairMatch(pattern: PairEntanglementPattern, candidates: Coords[]): PatternMatch {
  return {
    family: 'pair',
    patternId: getPairPatternId(pattern),
    candidates,
    occurrences: pattern.compatible_solutions,
    features: [],
  };
}

/**
 * Every rule that matches this board, in the order the technique tried them:
 * triple rules (unconstrained, then constrained), then constrained-entanglement
 * rules, then pair patterns. Order matters because the caller stops at the first
 * rule whose cells verify.
 */
function* matchingPatterns(
  loaded: LoadedEntanglementSpec[],
  state: PuzzleState,
  stars: Coords[],
): Generator<PatternMatch> {
  const { size, starsPerUnit } = state.def;
  const matching = filterSpecsByPuzzle(loaded, size, starsPerUnit);

  for (const spec of matching) {
    const data = spec.tripleData;
    if (!spec.hasTriplePatterns || !data) continue;

    for (const rule of data.unconstrained_rules) {
      const candidates = applyTripleRule(rule, state, stars);
      if (candidates.length > 0) yield tripleMatch(rule, candidates);
    }
    for (const rule of data.constrained_rules) {
      const candidates = applyTripleRule(rule, state, stars);
      if (candidates.length > 0) yield tripleMatch(rule, candidates);
    }
  }

  for (const spec of matching) {
    const data = spec.constrainedData;
    if (!data) continue;

    for (const rule of [...data.unconstrained_rules, ...data.constrained_rules]) {
      const candidates = applyConstrainedRule(rule, state, stars);
      if (candidates.length > 0) yield constrainedMatch(rule, candidates);
    }
  }

  for (const spec of matching) {
    const data = spec.pairData;
    if (!data) continue;

    for (const pattern of data.patterns) {
      const candidates = applyPairPattern(pattern, state, stars);
      if (candidates.length > 0) yield pairMatch(pattern, candidates);
    }
  }
}

/** How many placed stars the explanation names before it summarises. */
const STARS_IN_EXPLANATION = 3;

/**
 * The explanation names the pattern, the stars it was matched against and the
 * cells it rules out, because those are the three things a reader needs to check
 * the deduction without opening the pattern viewer. The pattern id stays inside
 * `[...]` so `HintPanel.vue` still renders it as a link into the viewer.
 */
function buildExplanation(
  match: PatternMatch,
  stars: Coords[],
  proved: Coords[],
  size: number,
): ExplanationInstance {
  return {
    schemaId: 'G29_entanglementPatterns',
    steps: [
      {
        kind: 'entanglementPattern',
        entities: {
          patternId: match.patternId,
          family: match.family,
          occurrences: match.occurrences,
          features: match.features,
          stars: stars.slice(0, STARS_IN_EXPLANATION).map((cell) => coordsToCellId(cell.row, cell.col, size)),
          starCount: stars.length,
          forcedEmpty: proved.map((cell) => coordsToCellId(cell.row, cell.col, size)),
          // Runtime highlight builder: the stars and the ruled-out cells.
          cells: [...stars, ...proved].map((cell) => coordsToCellId(cell.row, cell.col, size)),
        },
      },
    ],
  };
}

/**
 * The typed reason for a mined match, or null when nothing was proved.
 *
 * A mined rule is a catalogue entry, so the reason is `pattern`: the source
 * names the pattern (the id stays inside `[...]` because `HintPanel.vue` renders
 * it as a link into the viewer), the number of boards it was mined from and the
 * constraint features it holds under - all read from the match, so the sentence
 * cannot drift from what was matched - and `proved` is the list the solution
 * count kept.
 */
function patternClaims(match: PatternMatch, proved: Coords[], size: number): CellClaim[] | null {
  if (proved.length === 0) return null;
  const family = match.family === 'pair' ? 'Mined pair pattern' : 'Mined pattern';
  const features = match.features.length > 0 ? ` (${match.features.join(', ')})` : '';
  const source =
    `${family} [${match.patternId}] from ${match.occurrences} board${match.occurrences === 1 ? '' : 's'}${features}`;
  const cells = proved.map((cell) => coordsToCellId(cell.row, cell.col, size));
  return cells.map((cellId) => ({
    cell: cellId,
    value: 'cross' as const,
    // `proved` is this cell: the renderer writes one sentence per claim, so the
    // whole list repeated per cell would be one list per ruled-out cell.
    reason: { kind: 'pattern' as const, source: { kind: 'catalogue' as const, label: source }, proved: [cellId] },
  }));
}

function buildApplication(
  state: PuzzleState,
  match: PatternMatch,
  stars: Coords[],
  proved: Coords[],
): SchemaApplication {
  const { size } = state.def;
  const deductions: SchemaDeduction[] = proved.map((cell) => ({
    cell: coordsToCellId(cell.row, cell.col, size),
    type: 'forceEmpty',
  }));

  const claims = patternClaims(match, proved, size);
  return {
    ...(claims ? { claims } : {}),
    schemaId: 'G29_entanglementPatterns',
    params: {
      patternId: match.patternId,
      family: match.family,
      occurrences: match.occurrences,
      features: match.features,
      // Everything the rule claimed, and what the solution count kept of it.
      candidateCells: match.candidates.length,
      provedCells: proved.length,
    },
    deductions,
    explanation: buildExplanation(match, stars, proved, size),
  };
}

export const G29Schema: Schema = {
  id: 'G29_entanglementPatterns',
  kind: 'mixed',
  priority: 29,
  tier: 3,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const state = ctx.puzzleState;
    if (!state) return [];

    // Every family in the mined data forces a *cross*, and a cross can only be
    // news on a cell that is still undecided. With no undecided cell left there
    // is nothing this schema could state, so it must not pay for the matching:
    // the cost is combinatorial in the placed stars (`findPatternMappings`
    // enumerates C(stars, pattern size) x 8 transforms per rule), and on a board
    // walked to completion that was 3.2 s per call, twice per hint attempt
    // (plain pass plus deduction pool), for a guaranteed empty answer. Measured
    // on the published example board at the final position: 3191 ms before this
    // guard, 0.02 ms after it.
    const boardState = ctx.state;
    let hasUnknown = false;
    for (const cellState of boardState.cellStates) {
      if (cellState === CellState.Unknown) {
        hasUnknown = true;
        break;
      }
    }
    if (!hasUnknown) return [];

    const stars = getAllPlacedStars(state);
    if (stars.length === 0) return [];

    for (const match of matchingPatterns(specs(), state, stars)) {
      const proved = verifyForcedCells(state, match.candidates, 'cross');
      if (proved.length === 0) continue;
      logEntanglementDebug(
        `[G29] pattern [${match.patternId}] proved ${proved.length}/${match.candidates.length} cell(s)`,
      );
      return [buildApplication(state, match, stars, proved)];
    }

    return [];
  },
};
