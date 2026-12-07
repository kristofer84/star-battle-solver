import type { PuzzleState } from '../../../types/puzzle';
import type { Hint, HintHighlight } from '../../../types/hints';
import type { SchemaApplication } from '../types';
import { puzzleStateToBoardState } from '../model/state';
import { renderClaims } from '../explanation/render';
import type { CellClaim } from '../explanation/claims';
import { countSolutions, countSolutionsAsync } from '../../search';
import {
  getCached,
  getCachedConsistency,
  makePositionKey,
  makeVerificationKey,
  setCached,
  setCachedConsistency,
} from './verificationCache';
import { cellLabel } from '../../helpers';

export type VerifiedCellAssignment = {
  row: number;
  col: number;
  value: 'star' | 'cross';
};

export type VerificationStatus =
  | 'proved' // contradiction proven, exhaustive in the configured bounds
  | 'disproved' // opposite assumption still allows at least one completion
  | 'inconclusive'; // timeout/cap reached, cannot conclude

export type ProofStep =
  | {
      kind: 'assumption';
      cell: { row: number; col: number };
      assumed: 'star' | 'cross';
    }
  | {
      kind: 'search-result';
      solutionsFound: number;
      timedOut: boolean;
      cappedAtMax: boolean;
      timeoutMs: number;
      maxCount: number;
    }
  | {
      kind: 'conclusion';
      conclusion: 'forced-star' | 'forced-cross' | 'not-forced';
      cell: { row: number; col: number };
    };

export type VerifiedCandidate = {
  status: VerificationStatus;
  assignment: VerifiedCellAssignment;
  proof: ProofStep[];
};

/** Deterministic ceiling for one "is this cell forced?" count. */
export const DEFAULT_PER_CHECK_NODE_BUDGET = 200_000;

export type VerifySchemaHintOptions = {
  /**
   * Wall-clock valve per opposite-assumption check.
   *
   * It used to be the budget (100 ms in the batch path), which made "is this cell
   * forced?" a question about the machine: under load the count did not finish, the
   * mark was dropped, and a different tier answered. `perCheckNodeBudget` is the
   * bound that decides now; this only stops a pathological position.
   */
  perCheckTimeoutMs: number;
  /**
   * Deterministic work budget per check, in search nodes. A node count is a property
   * of the position, so the same hint is proved on a busy box and an idle one.
   */
  perCheckNodeBudget?: number;
  /** Count at most this many solutions. For forcedness you only need 1. */
  maxSolutionsToFind: number; // should be 1
  /** Optional cancellation (Stop button / cancelled solve run). */
  signal?: AbortSignal;
};

function cloneCells(cells: PuzzleState['cells']): PuzzleState['cells'] {
  return cells.map(row => [...row]);
}

/**
 * The board with one cell assumed to hold `assumed`, or `null` when the cell is
 * already marked with the other value. `null` means the assumption contradicts
 * the current marks, which is a proof of the opposite mark without any search.
 * Exported for `branchCompletion.ts`, which needs the same clone-and-mark step
 * for a hypothesis it is about to count.
 */
export function applyAssumption(
  state: PuzzleState,
  cell: { row: number; col: number },
  assumed: 'star' | 'cross'
): PuzzleState | null {
  const next = cloneCells(state.cells);
  const cur = next[cell.row][cell.col];
  if (cur === assumed) return { ...state, cells: next };
  if (cur !== 'empty') return null; // conflict: already opposite mark
  next[cell.row][cell.col] = assumed;
  return { ...state, cells: next };
}


/**
 * Whether the position as it stands has at least one completion.
 *
 * Cached per position (see `verificationCache.ts`). A count that times out is
 * treated as "has a completion", i.e. the guard does not fire on a merely slow
 * board: a timeout is not evidence of inconsistency, and a mark proved by a
 * completed count is still a mark.
 */
function positionHasCompletion(state: PuzzleState): boolean {
  const key = makePositionKey(state);
  const cached = getCachedConsistency(key);
  if (cached !== undefined) return cached;
  const res = countSolutions(state, { maxCount: 1, timeoutMs: 400 });
  const hasCompletion = res.count > 0 || res.timedOut;
  if (!res.timedOut) setCachedConsistency(key, hasCompletion);
  return hasCompletion;
}

export async function verifyForcedCell(
  state: PuzzleState,
  assignment: VerifiedCellAssignment,
  options: VerifySchemaHintOptions
): Promise<VerifiedCandidate> {
  const cacheKey = makeVerificationKey(state, assignment);
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const oppositeAssumed: 'star' | 'cross' =
    assignment.value === 'star' ? 'cross' : 'star';

  const proof: ProofStep[] = [
    { kind: 'assumption', cell: { row: assignment.row, col: assignment.col }, assumed: oppositeAssumed },
  ];

  const assumedState = applyAssumption(
    state,
    { row: assignment.row, col: assignment.col },
    oppositeAssumed
  );

  if (!assumedState) {
    // Opposite assumption immediately conflicts with current marks => forced.
    proof.push({
      kind: 'search-result',
      solutionsFound: 0,
      timedOut: false,
      cappedAtMax: false,
      timeoutMs: options.perCheckTimeoutMs,
      maxCount: options.maxSolutionsToFind,
    });
    proof.push({
      kind: 'conclusion',
      conclusion: assignment.value === 'star' ? 'forced-star' : 'forced-cross',
      cell: { row: assignment.row, col: assignment.col },
    });
    const out: VerifiedCandidate = { status: 'proved', assignment, proof };
    setCached(cacheKey, out);
    return out;
  }

  const res = await countSolutionsAsync(assumedState, {
    timeoutMs: options.perCheckTimeoutMs,
    maxNodes: options.perCheckNodeBudget ?? DEFAULT_PER_CHECK_NODE_BUDGET,
    maxCount: options.maxSolutionsToFind,
    signal: options.signal,
    yieldEveryMs: 16,
  });

  proof.push({
    kind: 'search-result',
    solutionsFound: res.count,
    timedOut: res.timedOut || res.aborted,
    cappedAtMax: res.cappedAtMax,
    timeoutMs: options.perCheckTimeoutMs,
    maxCount: options.maxSolutionsToFind,
  });

  // Soundness rules:
  // - Only conclude forced if we found 0 solutions AND we did NOT time out AND did NOT cap.
  // - A *star* conclusion is not reported on a position that has no completion.
  //   With no completion the opposite assumption has none either, so every cell
  //   on the board comes back "forced" and the count cannot say which cell holds
  //   a star: on the position in `tests/integration-basics.test.ts` (five crosses
  //   in row 6, no completion) the same search blesses a star *and* a cross on
  //   the same undecided cell. That is a vacuous proof, and reporting the star
  //   would put a mark the user cannot rely on in front of them.
  //
  //   Crosses are still reported on such a position. That asymmetry is
  //   deliberate: the conclusions a broken board can still justify are the ones
  //   the marks themselves refute — adjacency and saturated units, which are
  //   cross rules, and which is exactly the hint a user with a wrong mark needs.
  //   Declining those too would turn "your marks are wrong somewhere" into "no
  //   technique applies". So the guard drops the star claim and keeps the cross.
  //
  //   Cost: one completed count per position, cached, and only for candidates
  //   that would otherwise be reported as proved.
  if (res.count === 0 && !res.timedOut && !res.cappedAtMax && !res.aborted) {
    if (assignment.value === 'star' && !positionHasCompletion(state)) {
      proof.push({
        kind: 'conclusion',
        conclusion: 'not-forced',
        cell: { row: assignment.row, col: assignment.col },
      });
      const out: VerifiedCandidate = { status: 'inconclusive', assignment, proof };
      setCached(cacheKey, out);
      return out;
    }
    proof.push({
      kind: 'conclusion',
      conclusion: assignment.value === 'star' ? 'forced-star' : 'forced-cross',
      cell: { row: assignment.row, col: assignment.col },
    });
    const out: VerifiedCandidate = { status: 'proved', assignment, proof };
    setCached(cacheKey, out);
    return out;
  }

  // If we found at least one solution under the opposite assumption, it is not forced.
  if (res.count > 0) {
    proof.push({
      kind: 'conclusion',
      conclusion: 'not-forced',
      cell: { row: assignment.row, col: assignment.col },
    });
    const out: VerifiedCandidate = { status: 'disproved', assignment, proof };
    setCached(cacheKey, out);
    return out;
  }

  // Otherwise it was inconclusive (timeout/cap with count==0)
  proof.push({
    kind: 'conclusion',
    conclusion: 'not-forced',
    cell: { row: assignment.row, col: assignment.col },
  });
  const out: VerifiedCandidate = { status: 'inconclusive', assignment, proof };
  setCached(cacheKey, out);
  return out;
}

export type VerifySchemaApplicationResult =
  | { kind: 'no-verified-deductions' }
  | { kind: 'verified-hint'; hint: Hint };

export async function verifyAndBuildSchemaHint(
  state: PuzzleState,
  app: SchemaApplication,
  baseExplanation: string,
  baseHighlights: HintHighlight | undefined,
  options: VerifySchemaHintOptions
): Promise<VerifySchemaApplicationResult> {
  const size = state.def.size;

  // Convert schema deductions to row/col + proposed value
  const proposed: VerifiedCellAssignment[] = app.deductions
    .filter((d): d is Extract<typeof d, { cell: number }> => !('kind' in d))
    .map(d => {
      const row = Math.floor(d.cell / size);
      const col = d.cell % size;
      return { row, col, value: d.type === 'forceStar' ? 'star' : 'cross' };
    });

  // Deduplicate identical assignments and drop anything that conflicts with current state.
  const key = (a: VerifiedCellAssignment) => `${a.row},${a.col}:${a.value}`;
  const seen = new Set<string>();
  const filtered: VerifiedCellAssignment[] = [];
  for (const a of proposed) {
    const cur = state.cells[a.row][a.col];
    if (cur === a.value) continue; // already satisfied
    if (cur !== 'empty') continue; // conflicts with current marks, drop
    const k = key(a);
    if (seen.has(k)) continue;
    seen.add(k);
    filtered.push(a);
  }

  if (filtered.length === 0) return { kind: 'no-verified-deductions' };

  // A star is the more informative half of the same argument, so when an
  // application proves both kinds, mark the star first. The pass stops at the
  // first proved deduction, so this decides the teaching order: left to the
  // schema's own row-major order, a rule that crosses a row and also places a
  // star there would spend its hint on the cross. `Array.sort` is stable, so
  // equal values keep that order.
  filtered.sort((a, b) => (a.value === b.value ? 0 : a.value === 'star' ? -1 : 1));

  // IMPORTANT: verifying every deduction can be expensive if a schema yields many.
  // Strategy: verify in order and stop after the first proved deduction.
  // (You can extend to verify more later.)
  for (const a of filtered) {
    if (options.signal?.aborted) {
      return { kind: 'no-verified-deductions' };
    }
    const verified = await verifyForcedCell(state, a, options);
    if (verified.status !== 'proved') {
      continue;
    }

    // Build user-facing explanation:
    // - schema narrative (already exists)
    // - appended proof summary (always present)
    const proofLine = buildProofSummaryLine(verified.proof, a);
    const cellId = a.row * size + a.col;
    const narrowed = narrowClaimsToCell(app.claims ?? [], cellId);
    const narrowedText = narrowed.length > 0
      ? renderClaims(narrowed, puzzleStateToBoardState(state))
      : '';
    let narrative = narrowedText || baseExplanation;
    // A hint has to say what it marks. Several schemas narrate the argument and
    // never mention the cell, and one of them used to render a placeholder
    // ("Compute remaining stars: undefined"). Appending the conclusion from the
    // mark itself is one place to guarantee it, whatever the schema wrote.
    const markLabel = `R${a.row + 1}C${a.col + 1}`;
    const markWord = a.value === 'star' ? 'a star' : 'a cross';
    if (!narrative.includes(markLabel)) {
      narrative = `${narrative.replace(/\s+$/, '')} So ${markLabel} must be ${markWord}.`;
    }

    const hint: Hint = {
      id: `schema-verified-${app.schemaId}-${Date.now()}`,
      kind: a.value === 'star' ? 'place-star' : 'place-cross',
      technique: 'schema-based',
      resultCells: [{ row: a.row, col: a.col }],
      explanation: `${narrative}\n\nProof:\n${proofLine}`,
      highlights: mergeHighlights(baseHighlights, { cells: [{ row: a.row, col: a.col }] }),
    };

    return { kind: 'verified-hint', hint };
  }

  return { kind: 'no-verified-deductions' };
}


/**
 * Re-render the schema narrative for the single cell that survived verification.
 *
 * A schema explains the whole application; the verifier keeps one proved cell
 * (see the loop above). Rendering the whole claim list then describes a set the
 * hint does not mark - "so those cells are crosses (R3C6, R3C7 and R3C8)" next
 * to a hint that crosses R3C6 - which is how a correct deduction reads as a
 * wrong explanation. Keeping the context claims plus the mark's own claim keeps
 * the two in step.
 */
function narrowClaimsToCell(claims: CellClaim[], cellId: number): CellClaim[] {
  const context = claims.filter((claim) => claim.context === true);
  const mark = claims.find((claim) => claim.context !== true && claim.cell === cellId);
  if (!mark) return [];
  return [...context, { ...mark, reason: narrowReasonToCell(mark.reason, cellId) }];
}

/**
 * The claim's own cell list, filtered to the cell the hint marks.
 *
 * Every reason that lists marks (a unit's empty cells, a band's crosses, a
 * pattern's verdict cells) is written for all of them; leaving the full list in
 * place next to a hint that marks one of them is the drift the narrowing exists
 * to prevent. Fields that name what the rule *read* (`emptyCells`, `focus`,
 * `candidates`, `viable`) are untouched: they are context, not marks.
 */
function narrowReasonToCell(reason: CellClaim['reason'], cellId: number): CellClaim['reason'] {
  const only = (cells: number[]): number[] => cells.filter((cell) => cell === cellId);
  switch (reason.kind) {
    // `unitQuota.cells` is the unit's candidate set, which is the count the
    // sentence states; filtering it to the marked cell would make it say "needs
    // 2 stars among 1 cell".
    case 'confinement':
    case 'saturation':
    case 'lastSharedCandidate':
    case 'areaQuota':
    case 'cageQuota':
    case 'intersectionCap':
    case 'bandFill':
    case 'windows':
    case 'lineSaturation':
    case 'adjacency':
    case 'sharedQuota':
    case 'differential':
    case 'composite':
    case 'seaIsolation':
    case 'caseCommon':
    case 'otherUnitStars':
    case 'twoOfThreeInUnit':
    case 'oneOfTwoInUnit':
    case 'blockStar':
    case 'fish':
    case 'nRooks':
      return { ...reason, cells: only(reason.cells) };
    case 'unitQuota':
      return reason;
    case 'runCells':
      return { ...reason, cells: only(reason.cells) };
    case 'lockedLine':
      return { ...reason, outside: only(reason.outside) };
    case 'linePattern':
      return { ...reason, verdict: only(reason.verdict) };
    case 'pattern':
      return { ...reason, proved: only(reason.proved) };
    case 'allCompletions':
      // `cells` is every cell the enumeration decided, which the sentence does
      // not list; narrowing it keeps the claim describing the one cell the hint
      // marks. The completion count is the argument and is untouched.
      return { ...reason, cells: only(reason.cells) };
    case 'bandOutside':
      // `outside` is what the region has beyond the band and the sentence lists
      // it; the marked cell is not one of them, so nothing here names it.
      return reason;
    case 'maxPacking':
      return { ...reason, cells: only(reason.cells) };
    case 'setAssumption':
      // `assumed` is the set the argument turns on, not the marks.
      return reason;
    case 'wouldStarve':
    case 'exhaustedCase':
    case 'projection':
      return reason;
  }
}

function mergeHighlights(
  a: HintHighlight | undefined,
  b: HintHighlight | undefined
): HintHighlight | undefined {
  if (!a && !b) return undefined;
  const out: HintHighlight = {
    cells: [],
    rows: [],
    cols: [],
    regions: [],
  };
  for (const src of [a, b]) {
    if (!src) continue;
    if (src.cells) out.cells!.push(...src.cells);
    if (src.rows) out.rows!.push(...src.rows);
    if (src.cols) out.cols!.push(...src.cols);
    if (src.regions) out.regions!.push(...src.regions);
  }
  // drop empties
  if (!out.cells!.length) delete out.cells;
  if (!out.rows!.length) delete out.rows;
  if (!out.cols!.length) delete out.cols;
  if (!out.regions!.length) delete out.regions;
  return out.cells || out.rows || out.cols || out.regions ? out : undefined;
}

function buildProofSummaryLine(proof: ProofStep[], a: VerifiedCellAssignment): string {
  const sr = proof.find(p => p.kind === 'search-result') as
    | Extract<ProofStep, { kind: 'search-result' }>
    | undefined;
  const assumed = proof.find(p => p.kind === 'assumption') as
    | Extract<ProofStep, { kind: 'assumption' }>
    | undefined;

  const assumedText = assumed
    ? `Assume ${cellLabel(assumed.cell)} is ${assumed.assumed}.`
    : 'Assume the opposite.';

  if (!sr) return `${assumedText} No valid completion exists, so it is forced.`;

  if (sr.timedOut || sr.cappedAtMax) {
    return `${assumedText} Search was inconclusive (timeout/cap).`;
  }

  if (sr.solutionsFound === 0) {
    const forcedText = a.value === 'star' ? 'a star' : 'a cross';
    return `${assumedText} No valid completions exist, so ${cellLabel({ row: a.row, col: a.col })} must be ${forcedText}.`;
  }

  return `${assumedText} At least one completion exists, so it is not forced.`;
}
