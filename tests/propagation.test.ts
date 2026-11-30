import { describe, it, expect } from 'vitest';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import {
  propagateFixedPoint,
  describeChain,
  type Propagation,
} from '../src/logic/propagation';

/** Region layout where every row is its own region. */
function rowRegionsState() {
  const regions: number[][] = [];
  for (let r = 0; r < 10; r += 1) regions.push(new Array(10).fill(r));
  return createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
}

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

describe('propagateFixedPoint', () => {
  it('records the forced marks and the rule that breaks', () => {
    const state = rowRegionsState();
    // Row 3 has three empties for two stars; crossing (2,3) leaves two
    // adjacent empties that must both be stars.
    for (const c of [0, 1, 2, 4, 5, 6, 9]) state.cells[2][c] = 'cross';

    const result = propagateFixedPoint(state, { cells: [{ row: 2, col: 3 }], value: 'cross' });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.steps.length).toBeGreaterThan(0);
    expect(result.steps[0].value).toBe('star');
    expect(result.steps[0].reason).toBe('row 3 has 2 empty cells left and needs 2 more stars');
    expect(result.contradiction).toBe('the stars at R3C8 and R3C9 are adjacent');
  });

  it('returns the stars it forced when nothing breaks', () => {
    const state = rowRegionsState();
    for (const c of [0, 1, 2, 4, 5, 6, 9]) state.cells[2][c] = 'cross';

    const result = propagateFixedPoint(state, { cells: [{ row: 2, col: 7 }], value: 'star' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.stars.map((c) => `${c.row},${c.col}`)).toContain('2,7');
  });

  it('does not mutate the input state', () => {
    const state = rowRegionsState();
    const before = clone(state.cells);
    propagateFixedPoint(state, { cells: [{ row: 0, col: 0 }], value: 'star' });
    expect(state.cells).toEqual(before);
  });
});

describe('describeChain', () => {
  const chain = (steps: Propagation['steps'], contradiction: string): Propagation => ({
    ok: false,
    steps,
    contradiction,
  });

  it('names hypothesis, forced marks, contradiction and conclusion', () => {
    const result = chain(
      [{ cells: [{ row: 2, col: 7 }, { row: 2, col: 8 }], value: 'star', reason: 'row 3 has 2 empty cells left and needs 2 more stars' }],
      'the stars at R3C8 and R3C9 are adjacent',
    );

    expect(
      describeChain({
        hypothesis: 'If R3C4 were a cross',
        conclusion: 'R3C4 cannot be a cross',
        result,
      }),
    ).toBe(
      'If R3C4 were a cross, then R3C8 and R3C9 must be stars (row 3 has 2 empty cells left and needs 2 more stars), but the stars at R3C8 and R3C9 are adjacent, so R3C4 cannot be a cross.',
    );
  });

  it('says so when the hypothesis contradicts without forcing anything', () => {
    expect(
      describeChain({
        hypothesis: 'If R3C4 were a star',
        conclusion: 'R3C4 cannot be a star',
        result: chain([], 'the stars at R3C4 and R3C5 are adjacent'),
      }),
    ).toBe(
      'If R3C4 were a star, the position dies: the stars at R3C4 and R3C5 are adjacent, so R3C4 cannot be a star.',
    );
  });

  it('keeps the head and the tail of a long chain and counts what it skipped', () => {
    const steps = Array.from({ length: 6 }, (_, i) => ({
      cells: [{ row: i, col: i }, { row: i, col: i + 1 }],
      value: 'cross' as const,
      reason: `step ${i + 1}`,
    }));

    const text = describeChain({
      hypothesis: "If row 1's stars sat at R1C1 and R1C7",
      conclusion: 'no row 1 placement may use R1C1',
      result: chain(steps, 'row 4 could no longer reach 2 stars'),
    });

    expect(text).toContain('step 1');
    expect(text).toContain('… 6 further forced marks …');
    expect(text).toContain('step 5');
    expect(text).toContain('step 6');
    expect(text).not.toContain('step 3');
    expect(text).toContain('but row 4 could no longer reach 2 stars');
    expect(text).toContain('so no row 1 placement may use R1C1.');
  });
});
