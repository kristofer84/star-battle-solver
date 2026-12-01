import { describe, it, expect } from 'vitest';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import { propagateFixedPoint, type ChainStep, type Contradiction } from '../src/logic/propagation';
import { describeChain, renderChainReason, renderContradiction } from '../src/logic/schemas/explanation/chain';

/** Region layout where every row is its own region. */
function rowRegionsState() {
  const regions: number[][] = [];
  for (let r = 0; r < 10; r += 1) regions.push(new Array(10).fill(r));
  return createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
}

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

const SIZE = 10;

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
    // The tightness rule carries both numbers it counted: the cells left and
    // the stars still to place.
    expect(result.steps[0].reason).toEqual({
      kind: 'unitTight',
      unit: 'row',
      index: 2,
      empties: 2,
      need: 2,
    });
    expect(result.contradiction).toEqual({
      kind: 'adjacentStars',
      a: { row: 2, col: 7 },
      b: { row: 2, col: 8 },
    });
  });

  it('names the unit and its quota when a quota is overrun', () => {
    const state = rowRegionsState();
    // Row 1 holds three non-adjacent stars, so its quota is already overrun
    // before the seed is read.
    state.cells[0][0] = 'star';
    state.cells[0][2] = 'star';
    state.cells[0][4] = 'star';

    const result = propagateFixedPoint(state, { cells: [{ row: 0, col: 6 }], value: 'cross' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.contradiction).toEqual({
      kind: 'unitOver',
      unit: 'row',
      index: 0,
      stars: 3,
      limit: 2,
    });
  });

  it('reports a seed on a filled cell instead of a sentence', () => {
    const state = rowRegionsState();
    state.cells[4][4] = 'cross';
    const result = propagateFixedPoint(state, { cells: [{ row: 4, col: 4 }], value: 'star' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.contradiction).toEqual({ kind: 'alreadyFilled', cell: { row: 4, col: 4 } });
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

describe('the chain renderer', () => {
  const step = (cells: ChainStep['cells'], reason: ChainStep['reason']): ChainStep => ({
    cells,
    value: 'star',
    reason,
  });

  it('writes each rule from its own numbers', () => {
    expect(
      renderChainReason({ kind: 'unitTight', unit: 'region', index: 3, empties: 1, need: 1 }, SIZE),
    ).toBe('region D has 1 empty cell left and needs 1 more star');
    expect(
      renderChainReason({ kind: 'unitFull', unit: 'row', index: 2, placed: 2 }, SIZE),
    ).toBe('row 3 already has 2 stars');
    expect(
      renderChainReason({ kind: 'adjacent', star: { row: 2, col: 7 } }, SIZE),
    ).toBe('adjacent to the star at R3C8');
    expect(
      renderChainReason({ kind: 'twoByTwo', blockTopLeft: { row: 2, col: 6 } }, SIZE),
    ).toBe('the 2×2 block at R3C7 already holds a star');
  });

  it('writes each contradiction from its own numbers', () => {
    const failures: Array<[Contradiction, string]> = [
      [
        { kind: 'adjacentStars', a: { row: 2, col: 7 }, b: { row: 2, col: 8 } },
        'the stars at R3C8 and R3C9 are adjacent',
      ],
      [
        { kind: 'twoByTwo', blockTopLeft: { row: 1, col: 1 } },
        'the 2×2 block at R2C2 would hold more than one star',
      ],
      [
        { kind: 'unitOver', unit: 'column', index: 6, stars: 3, limit: 2 },
        'column 7 would hold 3 stars instead of 2',
      ],
      [
        { kind: 'unitShort', unit: 'row', index: 3, empties: 1, needed: 2 },
        'row 4 could no longer reach 2 stars',
      ],
      [
        { kind: 'alreadyFilled', cell: { row: 3, col: 3 } },
        'R4C4 is already filled',
      ],
    ];
    for (const [failure, text] of failures) {
      expect(renderContradiction(failure, SIZE)).toBe(text);
    }
  });

  it('names hypothesis, forced marks, contradiction and conclusion', () => {
    const text = describeChain({
      assumption: { cell: 23, value: 'cross' },
      contradiction: { kind: 'adjacentStars', a: { row: 2, col: 7 }, b: { row: 2, col: 8 } },
      steps: [step([{ row: 2, col: 7 }, { row: 2, col: 8 }], {
        kind: 'unitTight',
        unit: 'row',
        index: 2,
        empties: 2,
        need: 2,
      })],
      size: SIZE,
    });

    expect(text).toBe(
      'If R3C4 were a cross, then R3C8 and R3C9 must be stars (row 3 has 2 empty cells left and needs 2 more stars), but the stars at R3C8 and R3C9 are adjacent, so R3C4 cannot be a cross.',
    );
  });

  it('says so when the hypothesis contradicts without forcing anything', () => {
    expect(
      describeChain({
        assumption: { cell: 23, value: 'star' },
        contradiction: { kind: 'adjacentStars', a: { row: 2, col: 3 }, b: { row: 2, col: 4 } },
        steps: [],
        size: SIZE,
      }),
    ).toBe(
      'If R3C4 were a star, the position dies: the stars at R3C4 and R3C5 are adjacent, so R3C4 cannot be a star.',
    );
  });

  it('states a line placement as a case, with the placements it kills', () => {
    const text = describeChain({
      assumption: { cell: 1, value: 'star' },
      placement: {
        line: { kind: 'row', index: 1 },
        cells: [19],
        deadCells: [19],
        deadPlacements: 1,
        totalPlacements: 3,
      },
      contradiction: { kind: 'unitShort', unit: 'column', index: 0, empties: 0, needed: 2 },
      steps: [],
      size: SIZE,
    });

    expect(text).toBe(
      "If row 2's star sat at R2C10, the position dies: column 1 could no longer reach 2 stars, so no row 2 placement may use R2C10.",
    );
  });

  it('keeps the head and the tail of a long chain and counts what it skipped', () => {
    const steps: ChainStep[] = Array.from({ length: 6 }, (_, i) => ({
      cells: [{ row: i, col: i }, { row: i, col: i + 1 }],
      value: 'cross' as const,
      reason: { kind: 'adjacent' as const, star: { row: 9, col: 9 } },
    }));

    const text = describeChain({
      assumption: { cell: 0, value: 'star' },
      placement: {
        line: { kind: 'row', index: 0 },
        cells: [0, 6],
        deadCells: [0],
        deadPlacements: 2,
        totalPlacements: 3,
      },
      contradiction: { kind: 'unitShort', unit: 'row', index: 3, empties: 1, needed: 2 },
      steps,
      size: SIZE,
    });

    expect(text).toContain('2 of the 3 row 1 placements use R1C1, and none of them survive.');
    expect(text).toContain('… 6 further forced marks …');
    expect(text).not.toContain('R3C3 must be a cross');
    expect(text).toContain('but row 4 could no longer reach 2 stars');
    expect(text).toContain('so no row 1 placement may use R1C1.');
  });
});
