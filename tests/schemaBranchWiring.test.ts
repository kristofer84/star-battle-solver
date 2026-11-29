import { describe, it, expect, vi } from 'vitest';
import { createEmptyPuzzleState, type PuzzleState } from '../src/types/puzzle';
import {
  enumerateLinePlacements,
  findLineCaseSplitResult,
} from '../src/logic/techniques/lineCaseSplit';
import { findForcingChainsResult } from '../src/logic/techniques/forcingChains';
import { propagateFixedPoint } from '../src/logic/propagation';
import { countStars, emptyCells, rowCells } from '../src/logic/helpers';
import {
  forcingChainBranchesToSchemaBranches,
  lineCaseSplitBranchesToSchemaBranches,
} from '../src/logic/schemas/branchAdapters';
import {
  commonDeductions,
  deadHypothesisDeductions,
} from '../src/logic/schemas/branchResolver';
import { registerSchema } from '../src/logic/schemas/registry';
import {
  BRANCH_SCHEMAS_ENABLED,
  findBestSchemaApplication,
} from '../src/logic/schemas/runtime';
import type { BranchSchema, SchemaBranch } from '../src/logic/schemas/types';

/**
 * The branch capability has two consumers: the technique-to-schema adapters
 * (`schemas/branchAdapters.ts`) and the tier-3 pass in `schemas/runtime.ts`.
 * These tests pin both against the real techniques, so that porting
 * `lineCaseSplit` / `forcingChains` into `schemas/schemas/` only has to move
 * code, not re-derive the conversion.
 */

/** The user analysis board from `tests/lineCaseSplitAndSaturation.test.ts`. */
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

function parsePuzzle(puzzleStr: string): PuzzleState {
  const lines = puzzleStr.trim().split('\n').map((line) => line.trim());
  const regions: number[][] = [];

  for (let r = 0; r < 10; r += 1) {
    const tokens = lines[r].split(/\s+/);
    const regionRow: number[] = [];
    for (let c = 0; c < 10; c += 1) {
      const match = tokens[c].match(/^(\d+)([xs]?)$/);
      if (!match) throw new Error(`Bad cell at (${r},${c}): ${tokens[c]}`);
      regionRow.push(parseInt(match[1], 10));
    }
    regions.push(regionRow);
  }

  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
  for (let r = 0; r < 10; r += 1) {
    const tokens = lines[r].split(/\s+/);
    for (let c = 0; c < 10; c += 1) {
      const match = tokens[c].match(/^(\d+)([xs]?)$/);
      if (!match) continue;
      if (match[2] === 's') state.cells[r][c] = 'star';
      else if (match[2] === 'x') state.cells[r][c] = 'cross';
    }
  }
  return state;
}

/** Every row its own region: row rules fire first, chains stay short. */
function rowRegionsState(): PuzzleState {
  const regions: number[][] = [];
  for (let r = 0; r < 10; r += 1) {
    regions.push(new Array(10).fill(r));
  }
  return createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
}

describe('lineCaseSplit branch adapter', () => {
  const state = parsePuzzle(PUZZLE);

  // Row 5 (index 4) needs one more star and has exactly three empty cells, so
  // the technique enumerates three cases. Two of them die, which is what the
  // dead-case consumer is for.
  const lineEmpties = emptyCells(state, rowCells(state, 4));
  const remaining = state.def.starsPerUnit - countStars(state, rowCells(state, 4));
  const placements = enumerateLinePlacements(state, lineEmpties, remaining);
  const results = placements.map((placement) =>
    propagateFixedPoint(state, { cells: placement, value: 'star' }, 8),
  );
  const branches = lineCaseSplitBranchesToSchemaBranches(
    10,
    placements.map((placement, i) => ({ placement, result: results[i] })),
  );

  it('enumerates the same three cases the technique splits on', () => {
    expect(remaining).toBe(1);
    expect(placements).toEqual([
      [{ row: 4, col: 1 }],
      [{ row: 4, col: 3 }],
      [{ row: 4, col: 4 }],
    ]);
    expect(branches).toHaveLength(3);
  });

  it('maps the placement cells to CellId star hypotheses', () => {
    expect(branches.map((branch) => branch.hypothesis)).toEqual([
      [{ cell: 41, type: 'forceStar' }],
      [{ cell: 43, type: 'forceStar' }],
      [{ cell: 44, type: 'forceStar' }],
    ]);
  });

  it('copies the propagation contradiction onto the cases that die', () => {
    expect(branches.map((branch) => branch.contradiction !== undefined)).toEqual([
      true,
      false,
      true,
    ]);
    const dead = results[0];
    expect(dead.ok).toBe(false);
    if (dead.ok) return;
    expect(branches[0].contradiction).toBe(dead.contradiction);
  });

  it('maps every propagation step to a cell deduction, without duplicates', () => {
    const steps = results[1].ok ? results[1].steps : [];
    expect(steps.length).toBeGreaterThan(0);

    for (const step of steps) {
      const type = step.value === 'star' ? 'forceStar' : 'forceEmpty';
      for (const coord of step.cells) {
        expect(branches[1].forced).toContainEqual({
          cell: coord.row * 10 + coord.col,
          type,
        });
      }
    }

    const keys = branches[1].forced.map((deduction) =>
      'kind' in deduction ? deduction.kind : `${deduction.cell}|${deduction.type}`,
    );
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('feeds the dead cases back to the same crosses the technique reports', () => {
    const crosses = deadHypothesisDeductions(branches);
    expect(crosses).toEqual([
      { cell: 41, type: 'forceEmpty' },
      { cell: 44, type: 'forceEmpty' },
    ]);

    // The technique derives exactly these two crosses from the same dead
    // cases, so the adapter keeps its conclusion.
    const result = findLineCaseSplitResult(state);
    expect(result.type).not.toBe('none');
    const techniqueCrosses = (result.type === 'none' ? [] : result.deductions ?? [])
      .filter((deduction) => deduction.kind === 'cell' && deduction.type === 'forceEmpty')
      .map((deduction) => {
        const cell = (deduction as { cell: { row: number; col: number } }).cell;
        return cell.row * 10 + cell.col;
      });
    expect(techniqueCrosses).toEqual(expect.arrayContaining([41, 44]));
  });

  it('intersects nothing when a single case survives', () => {
    expect(commonDeductions(branches)).toEqual([]);
  });
});

describe('forcingChains branch adapter', () => {
  // Row 3 (index 2) has three empty cells for two stars, and (2,7)/(2,8) are
  // adjacent: assuming a cross at (2,3) kills the row, assuming a star at
  // (2,3) survives. Same state as `tests/forcingChains.test.ts`.
  const state = rowRegionsState();
  for (const c of [0, 1, 2, 4, 5, 6, 9]) {
    state.cells[2][c] = 'cross';
  }
  const cell = { row: 2, col: 3 };
  const starResult = propagateFixedPoint(state, { cells: [cell], value: 'star' }, 10);
  const crossResult = propagateFixedPoint(state, { cells: [cell], value: 'cross' }, 10);
  const branches = forcingChainBranchesToSchemaBranches(10, [
    { cell, value: 'star', result: starResult },
    { cell, value: 'cross', result: crossResult },
  ]);

  it('builds one single-cell hypothesis per tested value', () => {
    expect(branches).toHaveLength(2);
    expect(branches[0].hypothesis).toEqual([{ cell: 23, type: 'forceStar' }]);
    expect(branches[1].hypothesis).toEqual([{ cell: 23, type: 'forceEmpty' }]);
  });

  it('nests the propagation result under the matching hypothesis', () => {
    expect(starResult.ok).toBe(true);
    expect(crossResult.ok).toBe(false);
    if (crossResult.ok) return;

    expect(branches[0].contradiction).toBeUndefined();
    expect(branches[1].contradiction).toBe(crossResult.contradiction);
    expect(branches[1].forced.length).toBeGreaterThan(0);
  });

  it('yields the mark the technique reports for the dead hypothesis', () => {
    expect(deadHypothesisDeductions(branches)).toEqual([
      { cell: 23, type: 'forceStar' },
    ]);

    const result = findForcingChainsResult(state);
    const deductions = result.type === 'none' ? [] : result.deductions ?? [];
    expect(deductions).toContainEqual(
      expect.objectContaining({ kind: 'cell', type: 'forceStar' }),
    );
  });
});

describe('runtime branch pass', () => {
  const branches: SchemaBranch[] = [
    {
      // Cell 0 is dead, so the runtime should negate its hypothesis to a cross.
      hypothesis: [{ cell: 0, type: 'forceStar' }],
      forced: [{ cell: 11, type: 'forceEmpty' }, { cell: 55, type: 'forceEmpty' }],
      contradiction: 'a star at A1 leaves row 1 short of stars',
    },
    {
      hypothesis: [{ cell: 1, type: 'forceStar' }],
      forced: [
        { cell: 11, type: 'forceEmpty' },
        { cell: 12, type: 'forceEmpty' },
        { cell: 55, type: 'forceEmpty' },
      ],
    },
    {
      hypothesis: [{ cell: 2, type: 'forceStar' }],
      forced: [
        { cell: 11, type: 'forceEmpty' },
        { cell: 13, type: 'forceEmpty' },
        { cell: 55, type: 'forceEmpty' },
      ],
    },
  ];

  // Registered in the global registry for the rest of this file: its `apply`
  // returns nothing, so the plain pass behaves as if no schema were present.
  const branchSpy = vi.fn(async () => branches);
  const stub: BranchSchema = {
    id: 'stub-branch',
    kind: 'core',
    priority: 1,
    tier: 3,
    apply: async () => [],
    branch: branchSpy,
  };
  registerSchema(stub);

  function boardWithMarkedCell(): PuzzleState {
    const state = createEmptyPuzzleState({
      size: 10,
      starsPerUnit: 2,
      regions: Array.from({ length: 10 }, (_, r) => new Array(10).fill(r)),
    });
    // Cell 55 (row 5, col 5) is already marked: the branch path must not
    // re-emit it as a deduction.
    state.cells[5][5] = 'cross';
    return state;
  }

  it('is on now that a branch schema is registered', () => {
    expect(BRANCH_SCHEMAS_ENABLED).toBe(true);
  });

  it('does not call branch schemas when the caller turns the pass off', async () => {
    branchSpy.mockClear();
    const best = await findBestSchemaApplication(boardWithMarkedCell(), {
      branchSchemasEnabled: false,
    });

    expect(best).toBeNull();
    expect(branchSpy).not.toHaveBeenCalled();
  });

  it('resolves branch cases into cell marks when enabled', async () => {
    branchSpy.mockClear();
    const best = await findBestSchemaApplication(boardWithMarkedCell());

    expect(branchSpy).toHaveBeenCalledTimes(1);
    expect(best).not.toBeNull();
    if (!best) return;

    expect(best.app.schemaId).toBe('stub-branch');
    // Shared by both surviving cases → cross at 11. Hypothesis 0 is dead → its
    // negation is a cross at 0. Cell 55 is already a cross in the state, so it
    // is filtered out.
    expect(best.app.deductions).toEqual([
      { cell: 11, type: 'forceEmpty' },
      { cell: 0, type: 'forceEmpty' },
    ]);
    // The dead case is the one the narrative explains.
    expect(best.baseExplanation).toContain('leaves row 1 short');
    expect(best.baseExplanation).toContain('must be a cross');
  });
});
