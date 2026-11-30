import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PuzzleDef, PuzzleState, CellState } from '../src/types/puzzle';
import { countSolutions } from '../src/logic/search';
import { propagateFixedPoint } from '../src/logic/propagation';
import { forcingChainBranchesToSchemaBranches } from '../src/logic/schemas/branchAdapters';
import { deadHypothesisDeductions } from '../src/logic/schemas/branchResolver';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderExplanation } from '../src/logic/schemas/explanations/templates';
import { G16Schema } from '../src/logic/schemas/schemas/G16_byAThread';
import { G27Schema } from '../src/logic/schemas/schemas/G27_forcingChains';
import { G28Schema } from '../src/logic/schemas/schemas/G28_lineCaseSplit';
import {
  buildSchemaNarrative,
  findBranchSchemaApplication,
  lastBranchPass,
} from '../src/logic/schemas/runtime';
import { verifyAndBuildSchemaHint } from '../src/logic/schemas/verification/schemaHintVerifier';
import { initSchemas } from '../src/logic/schemas/index';
import type { SchemaBranch } from '../src/logic/schemas/types';
import {
  cellSplitOf,
  countCompletions,
  judgeCellSplit,
} from '../src/logic/schemas/verification/branchCompletion';

/**
 * The counting half of the deleted `techniques/byAThread.ts`, as the branch pass
 * runs it (`src/logic/schemas/verification/branchCompletion.ts`).
 *
 * The old technique counted completions per hypothesis of one cell and drew two
 * conclusions: a case with none is dead, and a case that leaves exactly one
 * completion while the other leaves more is the case a unique board must be in.
 * `G16_byAThread` only reports the propagation half, so every state below is one
 * where propagation is blind on the split cell: both cases survive all four
 * rules, and only the count decides. The expected counts are asserted against
 * `countSolutions` in the same test, so the states are checked, not trusted.
 *
 * Both boards use "one star per row, column and region, regions are the rows",
 * because that is the smallest shape where a split can be tight enough for the
 * count to matter and still loose enough for propagation to stay silent.
 */

const rows = (size: number): number[][] =>
  Array.from({ length: size }, (_, row) => new Array(size).fill(row));

const SIX_DEF: PuzzleDef = { size: 6, starsPerUnit: 1, regions: rows(6) };
const EIGHT_DEF: PuzzleDef = { size: 8, starsPerUnit: 1, regions: rows(8) };

/** One board as rows of `S` (star), `x` (cross) and `.` (empty). */
function stateOf(def: PuzzleDef, grid: string): PuzzleState {
  const cells: CellState[][] = grid
    .trim()
    .split('\n')
    .map((line) => [...line.trim()].map((ch) => (ch === 'S' ? 'star' : ch === 'x' ? 'cross' : 'empty')));
  return { def, cells };
}

/**
 * Found by searching 6×6 / 1-star boards for a split whose two cases both
 * survive propagation while a star at R1C3 has no completion at all and a cross
 * there leaves two, so R1C3 is a cross. A star there is in none of the board's
 * two completions, which is what makes the mark sound without any uniqueness
 * premise.
 */
const ZERO_CASE_STATE = () =>
  stateOf(
    SIX_DEF,
    `
xx.x..
.x.x.x
.xx.x.
x.xx.x
x.x.x.
..x..x
`,
  );

/**
 * The uniqueness reading: a star at R3C2 sits in exactly one completion, a cross
 * in two, so a board with a single solution would have to hold the star there.
 * The board has three completions, so that premise is false and the verdict is
 * reported instead of emitted.
 */
const UNIQUE_CASE_STATE = () =>
  stateOf(
    EIGHT_DEF,
    `
xxxSx.xx
xxxxxxSx
..xxxxx.
xxx...x.
x.xxx.xx
.xxxxxx.
xxx...x.
.x..xxxx
`,
  );

/** The split `G16_byAThread.branch` builds for one cell, same adapter and bound. */
function splitOf(state: PuzzleState, row: number, col: number): SchemaBranch[] {
  const cases = (['star', 'cross'] as const).map((value) => ({
    cell: { row, col },
    value,
    result: propagateFixedPoint(state, { cells: [{ row, col }], value }, 8),
  }));
  return forcingChainBranchesToSchemaBranches(state.def.size, cases);
}

/** Completions of the board with one cell assumed, capped so 2 means "several". */
function completionsWith(state: PuzzleState, row: number, col: number, value: 'star' | 'cross'): number {
  const cells = state.cells.map((line) => [...line]);
  cells[row][col] = value;
  return countSolutions({ ...state, cells }, { maxCount: 3, timeoutMs: 5000 }).count;
}

const judgeOptions = { budgetMs: 400, perCheckTimeoutMs: 120 };

/**
 * Hand the branch pass exactly one split to judge. G28/G27 are the earlier branch
 * schemas (they are the ports of the rules that ran before by-a-thread), so a
 * test about G16's counting path has to keep them from answering the split first.
 */
function onlyG16Split(split: SchemaBranch[]): void {
  vi.spyOn(G27Schema, 'branch').mockResolvedValue([]);
  vi.spyOn(G28Schema, 'branch').mockResolvedValue([]);
  vi.spyOn(G16Schema, 'branch').mockResolvedValue(split);
}

describe('completion verdicts for one cell split', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reports the unique case when one case completes exactly once and the other several times', async () => {
    const state = UNIQUE_CASE_STATE();
    const branches = splitOf(state, 2, 1);

    // Propagation finds nothing: both cases pass all four rules unchanged.
    expect(branches).toHaveLength(2);
    expect(branches.map((branch) => branch.contradiction)).toEqual([undefined, undefined]);

    // What the counting says, from the counter directly.
    expect(completionsWith(state, 2, 1, 'star')).toBe(1);
    expect(completionsWith(state, 2, 1, 'cross')).toBe(2);

    const judged = await judgeCellSplit(state, branches, judgeOptions);
    expect(judged.counted).toBe(2);
    expect(judged.statuses).toEqual(['one', 'many']);
    expect(judged.outcome).toBe('unique-case');

    // The old rule: the case with the single completion is the forced one, so a
    // unique board would have to hold the star at R3C2.
    const split = cellSplitOf(branches, state.def.size);
    expect(split).not.toBeNull();
    if (!split) return;
    expect(judged.statuses[split.starIndex]).toBe('one');

    // Reported, not turned into a mark: the branches are untouched, so the
    // resolvers still see two live cases and the pass emits nothing from this
    // split. `verifyForcedCell` declines the same mark for the same reason.
    expect(judged.branches).toEqual(branches);
    expect(deadHypothesisDeductions(judged.branches)).toEqual([]);
  });

  it('kills a case with no completion even when no propagation rule breaks', async () => {
    const state = ZERO_CASE_STATE();

    // A real board, not a contradictory one: it has two completions.
    expect(countSolutions(state, { maxCount: 3 }).count).toBe(2);

    const branches = splitOf(state, 0, 2);
    expect(branches.map((branch) => branch.contradiction)).toEqual([undefined, undefined]);

    expect(completionsWith(state, 0, 2, 'star')).toBe(0);
    expect(completionsWith(state, 0, 2, 'cross')).toBe(2);

    const judged = await judgeCellSplit(state, branches, judgeOptions);
    expect(judged.statuses).toEqual(['none', 'many']);
    expect(judged.outcome).toBe('no-completion');

    // The dead case carries the counting reason, so the resolvers negate it
    // exactly like a case that died in propagation.
    expect(judged.branches[0].contradiction).toBe(
      'a full search finds no completion with that mark',
    );
    expect(judged.branches[1].contradiction).toBeUndefined();
    expect(deadHypothesisDeductions(judged.branches)).toEqual([{ cell: 2, type: 'forceEmpty' }]);
  });

  it('treats a count that runs out of budget, or is aborted, as unknown', async () => {
    const state = ZERO_CASE_STATE();
    const branches = splitOf(state, 0, 2);

    // No budget at all: the pass must not ask, so both cases stay unknown...
    const starved = await judgeCellSplit(state, branches, { budgetMs: 0, perCheckTimeoutMs: 120 });
    expect(starved.counted).toBe(0);
    expect(starved.statuses).toEqual(['unknown', 'unknown']);
    expect(starved.outcome).toBeNull();

    // ...and unknown is not evidence: the branches are exactly as they came in,
    // so the pass emits nothing from this split and looks at the next schema.
    expect(starved.branches).toEqual(branches);
    expect(deadHypothesisDeductions(starved.branches)).toEqual([]);

    // A cancelled solve is the same answer, one layer down: the search stops
    // without a count and reports no evidence either way.
    const controller = new AbortController();
    controller.abort();
    const aborted = await countCompletions(
      state,
      { row: 0, col: 2, value: 'star' },
      { timeoutMs: 120, signal: controller.signal },
    );
    expect(aborted).toEqual({ status: 'unknown', count: 0, timedOut: true });
  });

  it('turns a zero-completion case into a mark inside the branch pass', async () => {
    initSchemas();
    const state = ZERO_CASE_STATE();
    // G16 picks the first cell whose split dies in propagation, which on this
    // board is another cell; the split under test is handed to the pass directly
    // so the counting path is the one that runs.
    onlyG16Split(splitOf(state, 0, 2));

    const app = await findBranchSchemaApplication(state);

    expect(app).not.toBeNull();
    if (!app) return;
    expect(app.schemaId).toBe('G16_byAThread');
    expect(app.deductions).toEqual([{ cell: 2, type: 'forceEmpty' }]);
    expect(app.params.completionOutcome).toBe('no-completion');
    expect(app.params.completionStatuses).toEqual(['none', 'many']);
    expect(lastBranchPass.counted).toBe(2);
    expect(lastBranchPass.outcomes).toEqual(['G16_byAThread:no-completion']);

    const text = renderExplanation(app.explanation, {
      state: puzzleStateToBoardState(state),
      puzzleState: state,
    }).join(' ');
    expect(text).toContain('Assuming R1C3 is a star is impossible');
    expect(text).toContain('a full search finds no completion with that mark');
    expect(text).toContain('So R1C3 must be a cross');

    // And it survives the gate that hands marks to the user: the verifier proves
    // the same statement from its own count of the opposite assumption, which is
    // the only proof rule it has (`verifyForcedCell`).
    const narrative = buildSchemaNarrative(app, state);
    const verified = await verifyAndBuildSchemaHint(
      state,
      app,
      narrative.baseExplanation,
      narrative.baseHighlights,
      { perCheckTimeoutMs: 250, maxSolutionsToFind: 1 },
    );
    expect(verified.kind).toBe('verified-hint');
    if (verified.kind !== 'verified-hint') return;
    expect(verified.hint.kind).toBe('place-cross');
    expect(verified.hint.resultCells).toEqual([{ row: 0, col: 2 }]);
  });

  it('records the unique-case verdict without emitting a mark', async () => {
    initSchemas();
    const state = UNIQUE_CASE_STATE();
    onlyG16Split(splitOf(state, 2, 1));

    const app = await findBranchSchemaApplication(state);

    expect(lastBranchPass.counted).toBe(2);
    expect(lastBranchPass.outcomes).toEqual(['G16_byAThread:unique-case']);
    // Nothing is forced at R3C2 by this split. Whatever the pass does return may
    // only come from a fact both cases propagate, never from the count.
    const marks = app?.deductions ?? [];
    expect(marks).not.toContainEqual({ cell: 17, type: 'forceStar' });
    expect(marks).not.toContainEqual({ cell: 17, type: 'forceEmpty' });
  });

  it('does not count a split propagation already decided', async () => {
    initSchemas();
    const state = ZERO_CASE_STATE();
    // G16's own split on this board: one case dies from adjacent stars.
    const branches = await G16Schema.branch({
      state: puzzleStateToBoardState(state),
      puzzleState: state,
    });
    expect(branches.some((branch) => branch.contradiction)).toBe(true);

    const judged = await judgeCellSplit(state, branches, judgeOptions);
    expect(judged.counted).toBe(0);
    expect(judged.statuses).toEqual(branches.map(() => 'unknown'));
    expect(judged.outcome).toBeNull();
    expect(judged.branches).toEqual(branches);
  });
});
