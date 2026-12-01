import { describe, expect, it } from 'vitest';
import {
  G28Schema,
  enumerateLinePlacements,
} from '../src/logic/schemas/schemas/G28_lineCaseSplit';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { commonDeductions, deadHypothesisDeductions } from '../src/logic/schemas/branchResolver';
import { branchClaims, findBranchSchemaApplication } from '../src/logic/schemas/runtime';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import { describeChain } from '../src/logic/schemas/explanation/chain';
import { getSchema, initSchemas } from '../src/logic/schemas/index';
import { isBranchSchema } from '../src/logic/schemas/types';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import { parsePuzzleString } from './helpers/parsePuzzleString';
import type { PuzzleState } from '../src/types/puzzle';
import { countStars, emptyCells, rowCells } from '../src/logic/helpers';

const ctxOf = (state: PuzzleState) => ({
  state: puzzleStateToBoardState(state),
  puzzleState: state,
});

const REGIONS: number[][] = [
  [0, 0, 0, 0, 1, 1, 1, 1, 1, 1],
  [0, 0, 0, 7, 7, 1, 1, 1, 1, 1],
  [5, 0, 7, 7, 7, 7, 1, 1, 1, 3],
  [5, 5, 4, 7, 7, 6, 6, 6, 6, 3],
  [5, 5, 4, 4, 6, 6, 6, 6, 6, 3],
  [5, 4, 4, 4, 8, 8, 6, 6, 3, 3],
  [5, 4, 4, 4, 8, 8, 6, 3, 3, 3],
  [9, 9, 9, 9, 9, 8, 2, 2, 3, 3],
  [9, 9, 9, 9, 9, 2, 2, 2, 2, 3],
  [9, 9, 9, 9, 2, 2, 2, 2, 2, 2],
];

/** Mid-solve board (68 of 100 cells decided) on the layout above. */
const BOARD = `xxs..xxxsx
..x.sx.xxx
xsxxxx....
.x..sxsxx.
..s...xxx.
x..xxs.sxx
sxxsx.xxxx
xx.xxsxxsx
.s.sx.xx..
xx..xxxsxs`;

function boardState(): PuzzleState {
  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: REGIONS });
  BOARD.split('\n').forEach((line, r) => {
    [...line.trim()].forEach((ch, c) => {
      if (ch === 's') state.cells[r][c] = 'star';
      else if (ch === 'x') state.cells[r][c] = 'cross';
    });
  });
  return state;
}

/**
 * The user's analysis board. Region 0 has only {(1,1), (2,1), (3,1), (3,3)} as
 * candidates for its two stars, and the row-9 split forces a star in row 4
 * within {(3,9), (3,8)}. Row 4 has two stars left and those are the two
 * disjoint bounds, so (3,4) is a cross: the saturation step's case.
 */
const PUZZLE = `0x 0x 0x 0x 0x 1s 1x 2s 2x 2x
0x 0 0x 3 3x 3x 1x 1x 1x 2s
0x 0 0x 3 4x 3 3 1 5x 5x
0x 0 0x 0 4 3x 6x 1x 1 5
4x 4 4x 4 4 3x 6s 6x 1x 5x
7 8x 8 4 3x 3x 8x 6x 6s 5x
7 8x 8 4x 4 3 8 5x 5x 5x
7 8x 8 8 8 3x 8 5x 5 5
7 7x 7x 9x 8x 8x 8 5 5 8x
7x 7x 9s 9x 9s 8x 8x 8x 8x 8x`;

describe('G28_lineCaseSplit branch half', () => {
  it('is registered at tier 3 as a branch schema', async () => {
    initSchemas();
    const schema = getSchema('G28_lineCaseSplit');
    expect(schema).toBeDefined();
    if (!schema) return;
    expect(schema.tier).toBe(3);
    expect(isBranchSchema(schema)).toBe(true);
  });

  it('enumerates the row-5 placements of the analysis board', () => {
    const state = parsePuzzleString(PUZZLE);
    const lineEmpties = emptyCells(state, rowCells(state, 4));
    const remaining = state.def.starsPerUnit - countStars(state, rowCells(state, 4));

    expect(remaining).toBe(1);
    expect(enumerateLinePlacements(state, lineEmpties, remaining)).toEqual([
      [{ row: 4, col: 1 }],
      [{ row: 4, col: 3 }],
      [{ row: 4, col: 4 }],
    ]);
  });

  it('maps the column-10 split of the mid-solve board to star hypotheses', async () => {
    const branches = await G28Schema.branch(ctxOf(boardState()));

    expect(branches).toHaveLength(2);
    expect(branches.map((branch) => branch.hypothesis)).toEqual([
      [{ cell: 29, type: 'forceStar' }],
      [{ cell: 49, type: 'forceStar' }],
    ]);
    // Only the second placement dies; the first survives. The dead case states
    // the rule that broke, typed, and keeps the trace it died with.
    expect(branches[0].contradiction).toBeUndefined();
    expect(branches[0].steps).toBeUndefined();
    expect(branches[1].contradiction).toEqual({
      kind: 'unitShort',
      unit: 'column',
      index: 0,
      empties: 0,
      needed: 2,
    });
    expect(branches[1].steps?.length).toBeGreaterThan(0);
  });

  it('crosses the cell no surviving placement uses', async () => {
    const branches = await G28Schema.branch(ctxOf(boardState()));
    expect(deadHypothesisDeductions(branches)).toEqual([{ cell: 49, type: 'forceEmpty' }]);
  });

  it('intersects nothing when a single case survives', async () => {
    const branches = await G28Schema.branch(ctxOf(boardState()));
    expect(commonDeductions(branches)).toEqual([]);
  });

  it('splits the row-5 line of the analysis board and crosses the dead placements', async () => {
    const branches = await G28Schema.branch(ctxOf(parsePuzzleString(PUZZLE)));

    // Row 5 (index 4) is the first line whose cases kill a placement.
    expect(branches.map((branch) => branch.hypothesis)).toEqual([
      [{ cell: 41, type: 'forceStar' }],
      [{ cell: 43, type: 'forceStar' }],
      [{ cell: 44, type: 'forceStar' }],
    ]);
    expect(branches.map((branch) => branch.contradiction !== undefined)).toEqual([
      true,
      false,
      true,
    ]);
    // (4,1) and (4,4) are used by dead placements only.
    expect(deadHypothesisDeductions(branches)).toEqual([
      { cell: 41, type: 'forceEmpty' },
      { cell: 44, type: 'forceEmpty' },
    ]);
  });

  it('is what the branch pass hands back: the cross and the chain sentence', async () => {
    initSchemas();
    const state = boardState();
    const app = await findBranchSchemaApplication(state, ctxOf(state));

    expect(app?.schemaId).toBe('G28_lineCaseSplit');
    expect(app?.deductions).toEqual([{ cell: 49, type: 'forceEmpty' }]);
    const text = renderClaims(app!.claims!, ctxOf(state).state);
    expect(text).toContain("If column 10's star sat at R5C10");
    expect(text).toContain('so no column 10 placement may use R5C10.');
  });

  it('tests nothing before the board is decided enough', async () => {
    const regions = Array.from({ length: 10 }, (_, r) => new Array(10).fill(r));
    const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
    expect(await G28Schema.branch(ctxOf(state))).toEqual([]);
    expect(await G28Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('is deterministic: the same board yields the same split', async () => {
    const first = await G28Schema.branch(ctxOf(parsePuzzleString(PUZZLE)));
    const second = await G28Schema.branch(ctxOf(parsePuzzleString(PUZZLE)));
    expect(second).toEqual(first);
  });

  it('needs the caller board model: without puzzleState it reports nothing', async () => {
    const state = boardState();
    expect(await G28Schema.branch({ state: puzzleStateToBoardState(state) })).toEqual([]);
  });
});

describe('G28_lineCaseSplit case prose', () => {
  it('spells out the forced marks and the rule that broke', async () => {
    const branches = await G28Schema.branch(ctxOf(boardState()));
    const dead = branches.find((branch) => branch.contradiction);
    if (!dead?.contradiction || !dead.placement) throw new Error('expected a dead placement');
    // The case carries what it assumed and what it crosses; the sentence is the
    // renderer's.
    expect(dead.placement).toMatchObject({
      line: { kind: 'column', index: 9 },
      cells: [49],
      deadCells: [49],
      deadPlacements: 1,
      totalPlacements: 2,
    });
    const text = describeChain({
      assumption: { cell: 49, value: 'star' },
      placement: dead.placement,
      contradiction: dead.contradiction,
      steps: dead.steps ?? [],
      size: 10,
    });

    // Hypothesis, named with 1-based coordinates.
    expect(text).toContain("If column 10's star sat at R5C10");
    // An early consequence of the hypothesis.
    expect(text).toContain('R1C4, R2C2 and R2C4 must be crosses');
    // The long chain is summarised rather than dumped in full.
    expect(text).toMatch(/… \d+ further forced marks …/);
    // The rule that breaks.
    expect(text).toContain('but column 1 could no longer reach 2 stars');
    // And the conclusion the hint acts on.
    expect(text).toContain('so no column 10 placement may use R5C10.');
  });

  it('makes the chain the hint explanation instead of the generic one-liner', async () => {
    const state = boardState();
    const branches = await G28Schema.branch(ctxOf(state));
    const marks = deadHypothesisDeductions(branches);
    const text = renderClaims(branchClaims(branches, marks), ctxOf(state).state);

    expect(text).toContain("If column 10's star sat at R5C10");
    expect(text).not.toContain('technique determines');
    expect(text).not.toContain('Assuming');
  });
});

describe('G28_lineCaseSplit saturation step (apply)', () => {
  it('crosses every other empty cell when the bounds fill the line', async () => {
    const state = boardState();
    const applications = await G28Schema.apply(ctxOf(state));

    expect(applications).toHaveLength(1);
    const [app] = applications;
    expect(app.deductions).toEqual([
      { cell: 10, type: 'forceEmpty' },
      { cell: 11, type: 'forceEmpty' },
      { cell: 13, type: 'forceEmpty' },
    ]);
    // Row 2's remaining stars are covered by two disjoint bounds; the claim
    // names the line, its need, each bound's cells/minimum/source and the
    // crosses it proves.
    const claim = app.claims![0];
    expect(claim.reason.kind).toBe('lineSaturation');
    if (claim.reason.kind !== 'lineSaturation') return;
    expect(claim.reason.unit).toEqual({ kind: 'row', index: 1 });
    expect(claim.reason.need).toBe(1);
    expect(claim.reason.subsets).toHaveLength(1);
    expect(claim.reason.subsets[0].minStars).toBe(1);
    expect(claim.reason.cells).toEqual([10, 11, 13]);
    const text = renderClaims(app.claims!, ctxOf(state).state);
    expect(text).toContain('disjoint subsets');
    expect(text).toMatch(/region/i);
  });

  it('combines its own split bound with forced-placement on the analysis board', async () => {
    const state = parsePuzzleString(PUZZLE);
    const applications = await G28Schema.apply(ctxOf(state));

    expect(applications).toHaveLength(1);
    const [app] = applications;
    // (3,4) is the cross: row 4's two remaining stars are accounted for by the
    // forced-placement projection and this rule's split bound.
    expect(app.deductions).toEqual([{ cell: 34, type: 'forceEmpty' }]);

    const reason = app.claims![0].reason;
    expect(reason.kind).toBe('lineSaturation');
    if (reason.kind !== 'lineSaturation') return;
    // Each contributing subset carries a typed source, so the sentence names
    // where the bound came from: a region's placements, or a split of a line.
    const sources = reason.subsets.map((subset) => subset.source.kind);
    expect(sources.length).toBeGreaterThanOrEqual(2);
    expect(sources).toContain('regionPlacement');
    expect(sources).toContain('caseSplit');
    const text = renderClaims(app.claims!, ctxOf(state).state);
    expect(text).toContain('disjoint subsets');
    expect(text).toMatch(/region [A-J]/i);
    expect(text).toMatch(/possible placements of (row|column)/i);
  });

  it('reports nothing on a wide open board', async () => {
    const regions = Array.from({ length: 10 }, (_, r) => new Array(10).fill(r));
    const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
    expect(await G28Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('names the crossed cells in the claim for highlighting', async () => {
    const state = boardState();
    const [app] = await G28Schema.apply(ctxOf(state));
    const reason = app.claims![0].reason;

    expect(reason.kind).toBe('lineSaturation');
    if (reason.kind !== 'lineSaturation') return;
    expect(reason.unit).toEqual({ kind: 'row', index: 1 });
    expect(reason.cells).toEqual([10, 11, 13]);

    const highlights = buildSchemaNarrative(app, state).baseHighlights;
    expect(highlights?.rows).toEqual([1]);
    expect(highlights?.cells?.map((cell) => cell.row * 10 + cell.col).sort((a, b) => a - b))
      .toEqual(expect.arrayContaining([10, 11, 13]));
  });
});
