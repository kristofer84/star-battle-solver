/**
 * Does asking the branch pass for a star, only when the plain pass answered a
 * cross, buy back the crosses before the second star?
 *
 *   npx tsx scripts/probePreferStar.mts
 *
 * Measurement only, no rules added. Two walks per board, same process, same
 * position sequence until they diverge:
 *
 * - baseline: `findNextHint`, the shipped selection (first verified mark in
 *   schema tier/priority order).
 * - variant: baseline first; if the chosen hint marks cross(es) only, run the
 *   branch pass (`findBranchSchemaApplication`, the G16/G27/G28/G32 pass) and
 *   verify its application with `verifyAndBuildSchemaHint`. If that verifies to
 *   a star, take the star instead. Otherwise keep the baseline cross. A taken
 *   star is also cross-checked with `checkEntailment`; a refused one is counted
 *   as `refuted` and never taken, so the variant cannot mark an unproved cell.
 *
 * The added cost of the variant is the branch pass plus the one verification,
 * measured per triggered step; "added" here is what production would pay on top
 * of the baseline attempt, because both walks verify their own hint through the
 * same verifier.
 *
 * Star-first (`scripts/countOpening.mts --star-first`) is the expensive alternative
 * this probe is compared against; it enumerates every available mark each step.
 */
import type { PuzzleState } from '../src/types/puzzle';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import { findNextHint } from '../src/logic/techniques';
import {
  findBranchSchemaApplication,
  buildSchemaNarrative,
  lastSchemaPass,
} from '../src/logic/schemas/runtime';
import { getBranchSchemas } from '../src/logic/schemas/registry';
import { verifyAndBuildSchemaHint } from '../src/logic/schemas/verification/schemaHintVerifier';
import { checkEntailment } from '../tests/helpers/soundnessOracle';
import { EXAMPLE_REGIONS } from '../tests/fixtures/exampleBoard';
import { samplePuzzles } from '../src/specs/samplePuzzles';
import { parsePuzzleString } from '../tests/helpers/parsePuzzleString';

const MAX_HINTS = 200;
const BRANCH_SCHEMA_IDS = new Set(getBranchSchemas().map((schema) => schema.id));

interface Walk {
  hints: number;
  /** Hints the baseline answered out of the tier-3 branch pass. */
  fromBranchPass: number;
  stars: number;
  starAt: number[];
  crossesBeforeStar2: number;
  ms: number;
  blocked: boolean;
}

interface VariantWalk extends Walk {
  triggered: number;
  /** Branch pass ran and its application contained a `forceStar` mark. */
  proposed: number;
  converted: number;
  /** Hint indices where the branch pass's star replaced the baseline cross. */
  convertedAt: number[];
  /** Branch schema that answered each triggered step, for the report. */
  branchSchemaCounts: Record<string, number>;
  /** Branch pass time only, per triggered step. */
  branchMs: number[];
  /** Branch pass + verification, per triggered step: what production would add. */
  addedMs: number[];
  /** Stars the branch pass proved but `checkEntailment` refused (must stay 0). */
  refuted: number;
}

function initialState(regions: number[][]): PuzzleState {
  return createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
}

function clone(state: PuzzleState): PuzzleState {
  return { def: state.def, cells: state.cells.map((row) => [...row]) };
}

function applyHint(state: PuzzleState, hint: { kind: string; resultCells: Array<{ row: number; col: number }> }): void {
  for (const cell of hint.resultCells) {
    state.cells[cell.row][cell.col] = hint.kind === 'place-star' ? 'star' : 'cross';
  }
}

function starStats(starAt: number[], stars: number): Pick<Walk, 'stars' | 'starAt' | 'crossesBeforeStar2'> {
  return {
    stars,
    starAt,
    crossesBeforeStar2: starAt.length >= 2 ? starAt[1] - starAt[0] - 1 : -1,
  };
}

async function baselineWalk(start: PuzzleState): Promise<Walk> {
  const state = clone(start);
  const t0 = performance.now();
  let hints = 0;
  let fromBranchPass = 0;
  const starAt: number[] = [];
  while (hints < MAX_HINTS) {
    const hint = await findNextHint(state);
    if (!hint) break;
    hints += 1;
    if (BRANCH_SCHEMA_IDS.has(lastSchemaPass.hit)) fromBranchPass += 1;
    if (hint.kind === 'place-star') starAt.push(hints);
    applyHint(state, hint);
  }
  const ms = performance.now() - t0;
  const stars = state.cells.flat().filter((cell) => cell === 'star').length;
  return { hints, fromBranchPass, ms, blocked: hints < MAX_HINTS, ...starStats(starAt, stars) };
}

async function variantWalk(start: PuzzleState): Promise<VariantWalk> {
  const state = clone(start);
  const t0 = performance.now();
  let hints = 0;
  let fromBranchPass = 0;
  let triggered = 0;
  let repeatedBranchPass = 0;
  let proposed = 0;
  let converted = 0;
  const convertedAt: number[] = [];
  const branchSchemaCounts: Record<string, number> = {};
  let refuted = 0;
  const starAt: number[] = [];
  const branchMs: number[] = [];
  const addedMs: number[] = [];

  while (hints < MAX_HINTS) {
    const hint = await findNextHint(state);
    if (!hint) break;
    hints += 1;
    if (BRANCH_SCHEMA_IDS.has(lastSchemaPass.hit)) fromBranchPass += 1;

    if (hint.kind === 'place-star') {
      starAt.push(hints);
      applyHint(state, hint);
      continue;
    }

    // Baseline answered a cross. Ask the branch pass whether it proves a star.
    // If that cross was itself a branch-pass answer, this asks the same pass the
    // same question on the same position.
    const baselineWasBranchPass = BRANCH_SCHEMA_IDS.has(lastSchemaPass.hit);
    triggered += 1;
    if (baselineWasBranchPass) repeatedBranchPass += 1;
    const askedAt = performance.now();
    const branchApp = await findBranchSchemaApplication(state);
    const afterBranch = performance.now();
    if (branchApp) branchSchemaCounts[branchApp.schemaId] = (branchSchemaCounts[branchApp.schemaId] ?? 0) + 1;
    let chosen = hint;
    const hasStar = branchApp?.deductions.some((ded) => !('kind' in ded) && ded.type === 'forceStar') ?? false;
    if (hasStar) proposed += 1;
    if (branchApp && hasStar) {
      const narrative = buildSchemaNarrative(branchApp, state);
      const verified = await verifyAndBuildSchemaHint(
        state,
        branchApp,
        narrative.baseExplanation,
        narrative.baseHighlights,
        { perCheckTimeoutMs: 250, maxSolutionsToFind: 1 },
      );
      if (verified.kind === 'verified-hint' && verified.hint.kind === 'place-star') {
        const cell = verified.hint.resultCells[0];
        const entailed = checkEntailment(state, cell.row * state.def.size + cell.col, 'star');
        if (entailed.kind === 'entailed') {
          chosen = verified.hint;
          converted += 1;
          convertedAt.push(hints);
        } else {
          refuted += 1;
        }
      }
    }
    branchMs.push(afterBranch - askedAt);
    addedMs.push(performance.now() - askedAt);
    if (chosen.kind === 'place-star') starAt.push(hints);
    applyHint(state, chosen);
  }

  const ms = performance.now() - t0;
  const stars = state.cells.flat().filter((cell) => cell === 'star').length;
  return {
    hints,
    fromBranchPass,
    ms,
    blocked: hints < MAX_HINTS,
    ...starStats(starAt, stars),
    triggered,
    repeatedBranchPass,
    proposed,
    converted,
    convertedAt,
    branchSchemaCounts,
    branchMs,
    addedMs,
    refuted,
  };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

const boards: Array<[string, PuzzleState]> = [
  ['example', initialState(EXAMPLE_REGIONS)],
  ...samplePuzzles
    .filter((p) => p.name === 'Puzzle 1' || p.name === 'Puzzle 2')
    .map((p) => [p.name, parsePuzzleString(p.data)] as [string, PuzzleState]),
];

console.log('baseline = findNextHint (shipped order); variant = branch pass only when the chosen hint is a cross');
// Every walk runs twice and the second run is reported: the first one pays V8
// warm-up and schema registration, which inflated the baseline by 30-100% on
// this host when the two walks were timed once each.
console.log('board          walk  star1@  star2@  crosses  hints  walkms    triggered  star proposed  ->star  added median/max ms  (branch median/max ms)');
for (const [name, start] of boards) {
  await baselineWalk(start);
  await variantWalk(start);
  const base = await baselineWalk(start);
  const variant = await variantWalk(start);
  const addedMedian = median(variant.addedMs);
  const addedMax = variant.addedMs.length > 0 ? Math.max(...variant.addedMs) : 0;
  const branchMedian = median(variant.branchMs);
  const branchMax = variant.branchMs.length > 0 ? Math.max(...variant.branchMs) : 0;
  console.log(
    `${name.padEnd(14)} base   ${String(base.starAt[0] ?? '-').padStart(6)}  ${String(base.starAt[1] ?? '-').padStart(6)}  ${String(base.crossesBeforeStar2).padStart(7)}  ${String(base.hints).padStart(5)}  ${base.ms.toFixed(0).padStart(7)}`,
  );
  console.log(
    `${''.padEnd(14)} vary   ${String(variant.starAt[0] ?? '-').padStart(6)}  ${String(variant.starAt[1] ?? '-').padStart(6)}  ${String(variant.crossesBeforeStar2).padStart(7)}  ${String(variant.hints).padStart(5)}  ${variant.ms.toFixed(0).padStart(7)}  ${String(variant.triggered).padStart(10)}  ${String(variant.proposed).padStart(13)}  ${String(variant.converted).padStart(6)}  ${addedMedian.toFixed(1).padStart(6)} / ${addedMax.toFixed(1).padStart(7)}      (${branchMedian.toFixed(1)} / ${branchMax.toFixed(1)})`,
  );
  const ratio = base.ms > 0 ? variant.ms / base.ms : Number.NaN;
  const addedTotal = variant.addedMs.reduce((sum, ms) => sum + ms, 0);
  console.log(
    `${''.padEnd(14)} ratio  variant/baseline walk time ${ratio.toFixed(2)}x, baseline answers from the branch pass ${base.fromBranchPass}/${base.hints} (variant ${variant.fromBranchPass}/${variant.hints}), of the triggered steps ${variant.repeatedBranchPass}/${variant.triggered} asked that pass again, added work ${addedTotal.toFixed(0)} ms = ${((addedTotal / base.ms) * 100).toFixed(0)}% of the baseline walk, converted at hints [${variant.convertedAt.join(',')}] by ${JSON.stringify(variant.branchSchemaCounts)}, stars ${base.stars} -> ${variant.stars}, refuted branch stars ${variant.refuted}, blocked ${base.blocked}/${variant.blocked}`,
  );
}
