import { describe, it, expect, vi, afterEach } from 'vitest';
import { createEmptyPuzzleState, type PuzzleState } from '../src/types/puzzle';
import { findSchemaBasedHint } from '../src/logic/techniques/schemaBased';
import { validateState } from '../src/logic/validation';
import * as search from '../src/logic/search';
import { verifyAndBuildSchemaHint } from '../src/logic/schemas/verification/schemaHintVerifier';
import type { SchemaApplication } from '../src/logic/schemas/types';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { enumerateAllCompletions } from '../src/logic/schemas/miner/exactSolver';
import { solvePuzzle } from '../src/logic/search';

const EXAMPLE_REGIONS = [
  [0, 0, 0, 1, 1, 1, 2, 2, 3, 3],
  [0, 0, 0, 1, 1, 1, 2, 2, 3, 3],
  [4, 4, 0, 0, 1, 2, 2, 2, 2, 3],
  [4, 0, 0, 0, 1, 2, 2, 3, 2, 3],
  [4, 0, 5, 0, 1, 7, 7, 3, 3, 3],
  [4, 0, 5, 1, 1, 7, 3, 3, 9, 3],
  [4, 5, 5, 5, 1, 7, 3, 8, 9, 3],
  [4, 4, 5, 5, 5, 5, 5, 8, 9, 9],
  [4, 4, 6, 6, 6, 5, 5, 8, 9, 9],
  [6, 6, 6, 5, 5, 5, 5, 8, 9, 9],
];

function createExampleState(): PuzzleState {
  return createEmptyPuzzleState({
    size: 10,
    starsPerUnit: 2,
    regions: EXAMPLE_REGIONS,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('schema-based verification', () => {
  it('a proved hint is always sound', async () => {
    const def = {
      size: 10,
      starsPerUnit: 2,
      regions: EXAMPLE_REGIONS,
    };

    const solved = search.solvePuzzle(def);
    expect(solved).not.toBeNull();
    if (!solved) return;

    // Make a nearly-complete state: all non-stars are crosses.
    const state: PuzzleState = createEmptyPuzzleState(def);
    for (let r = 0; r < def.size; r += 1) {
      for (let c = 0; c < def.size; c += 1) {
        state.cells[r][c] = solved.cells[r][c] === 'star' ? 'star' : 'cross';
      }
    }

    // Remove exactly one star; it should become forced again.
    let removed: { row: number; col: number } | null = null;
    for (let r = 0; r < def.size && !removed; r += 1) {
      for (let c = 0; c < def.size; c += 1) {
        if (state.cells[r][c] === 'star') {
          state.cells[r][c] = 'empty';
          removed = { row: r, col: c };
          break;
        }
      }
    }
    expect(removed).not.toBeNull();
    if (!removed) return;

    const hint = await findSchemaBasedHint(state);
    expect(hint).not.toBeNull();
    if (!hint) return;

    expect(hint.resultCells).toHaveLength(1);
    expect(hint.explanation).toContain('Proof:');

    const { row, col } = hint.resultCells[0];
    expect({ row, col }).toEqual(removed);
    expect(hint.kind).toBe('place-star');

    const nextState: PuzzleState = {
      ...state,
      cells: state.cells.map(r => [...r]),
    };

    nextState.cells[row][col] = hint.kind === 'place-star' ? 'star' : 'cross';

    expect(validateState(nextState)).toEqual([]);

    const sol = search.countSolutions(nextState, { maxCount: 1, timeoutMs: 2000 });
    expect(sol.timedOut).toBe(false);
    expect(sol.count).toBeGreaterThanOrEqual(1);

    // Opposite assumption must yield 0 completions (proved, no timeout/cap)
    const opposite: PuzzleState = {
      ...state,
      cells: state.cells.map(r => [...r]),
    };

    opposite.cells[row][col] = hint.kind === 'place-star' ? 'cross' : 'star';

    const opp = search.countSolutions(opposite, { maxCount: 1, timeoutMs: 2000 });
    expect(opp.timedOut).toBe(false);
    expect(opp.cappedAtMax).toBe(false);
    expect(opp.count).toBe(0);
  });

  it('inconclusive checks do not produce hints', async () => {
    const state = createExampleState();

    // Construct a fake schema application with a single candidate.
    // We will force countSolutions to time out so verification cannot prove forcedness.
    const app: SchemaApplication = {
      schemaId: 'test',
      params: {},
      deductions: [{ cell: 0, type: 'forceStar' }],
    };

    vi.spyOn(search, 'countSolutions').mockReturnValue({
      count: 0,
      timedOut: true,
      nodesExhausted: false,
      cappedAtMax: false,
    });

    const res = await verifyAndBuildSchemaHint(
      state,
      app,
      'Base explanation',
      undefined,
      { perCheckTimeoutMs: 1, maxSolutionsToFind: 1 }
    );

    expect(res.kind).toBe('no-verified-deductions');
  });

  it('partial enumeration cannot mark always results in exactSolver', () => {
    const size = 4;
    const regions = Array.from({ length: size }, (_, r) =>
      Array.from({ length: size }, () => r)
    );
    const state = createEmptyPuzzleState({
      size,
      starsPerUnit: 1,
      regions,
    });
    const boardState = puzzleStateToBoardState(state);

    const analysis = enumerateAllCompletions(boardState, 1, 5000);

    expect(analysis.complete).toBe(false);

    const results = Array.from(analysis.cellResults.values());
    expect(results.length).toBe(size * size);
    expect(results.every(v => v === 'variable')).toBe(true);
  });
});

describe('the verifier prefers a star when the application proves both', () => {
  /**
   * A star and a cross are both proved here, and the cross comes first in the
   * application. The pass stops at the first proved deduction, so without the
   * star-first ordering this hint would throw away the more informative half of
   * the same argument and mark a cross. On the bundled boards no schema happens
   * to emit both kinds today, so this is the only place the preference is
   * pinned; it matters for any future rule that crosses a row and also stars it.
   */
  function undecidedPair(): {
    state: PuzzleState;
    starCell: number;
    crossCell: number;
  } {
    const solved = solvePuzzle(createExampleState().def);
    expect(solved).not.toBeNull();
    const size = 10;
    const starCell = 0 * size + 0; // set below from the completion
    void starCell;

    // `solvePuzzle` marks the stars and leaves the rest empty, so the decided
    // board is "star where the completion has one, cross everywhere else".
    const cells = solved!.cells.map((row) =>
      (row as string[]).map((value) => (value === 'star' ? 'star' : 'cross')),
    ) as PuzzleState['cells'];
    let star = -1;
    let cross = -1;
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) {
        if (cells[row][col] === 'star' && star < 0 && row > 2 && col > 2) star = row * size + col;
        if (cells[row][col] === 'cross' && cross < 0 && row > 2 && col > 2) cross = row * size + col;
      }
    }
    expect(star).toBeGreaterThanOrEqual(0);
    expect(cross).toBeGreaterThanOrEqual(0);

    const state: PuzzleState = {
      def: createExampleState().def,
      cells: cells.map((line, row) =>
        line.map((value, col) => {
          const cell = row * size + col;
          return cell === star || cell === cross ? 'empty' : value;
        }),
      ),
    };
    return { state, starCell: star, crossCell: cross };
  }

  function application(crossCell: number, starCell: number): SchemaApplication {
    return {
      schemaId: 'test-proves-both',
      params: {},
      // Deliberately cross first: the order a schema's own loop would produce.
      deductions: [
        { cell: crossCell, type: 'forceEmpty' },
        { cell: starCell, type: 'forceStar' },
      ],
    };
  }

  it('marks the star, not the cross', async () => {
    const { state, starCell, crossCell } = undecidedPair();
    const result = await verifyAndBuildSchemaHint(state, application(crossCell, starCell), '', undefined, {
      perCheckTimeoutMs: 500,
      maxSolutionsToFind: 1,
    });

    expect(result.kind).toBe('verified-hint');
    if (result.kind !== 'verified-hint') return;
    expect(result.hint.kind).toBe('place-star');
    expect(result.hint.resultCells).toEqual([
      { row: Math.floor(starCell / 10), col: starCell % 10 },
    ]);
  });

  it('marks the star whichever order the application lists it in', async () => {
    const { state, starCell, crossCell } = undecidedPair();
    const result = await verifyAndBuildSchemaHint(
      state,
      { ...application(crossCell, starCell), deductions: [...application(crossCell, starCell).deductions].reverse() },
      '',
      undefined,
      { perCheckTimeoutMs: 500, maxSolutionsToFind: 1 },
    );

    expect(result.kind).toBe('verified-hint');
    if (result.kind !== 'verified-hint') return;
    expect(result.hint.kind).toBe('place-star');
  });
});
