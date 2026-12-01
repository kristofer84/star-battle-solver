import { describe, it, expect } from 'vitest';
import { buildBandBudget, type Band, type CellClaim } from '../src/logic/schemas/explanation/claims';
import { renderClaims, renderReason } from '../src/logic/schemas/explanation/render';
import { validateClaims } from '../src/logic/schemas/explanation/validate';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import type { BoardState } from '../src/logic/schemas/model/types';

/**
 * The claim model is what replaced per-schema prose. These tests are about the
 * two properties the prose never had: a claim cannot describe a cell it does not
 * mark, and a band budget cannot spend a lower bound as if it were exact.
 */

const REGIONS: number[][] = [
  [0, 0, 0, 0, 0, 1, 1, 2, 2, 2],
  [0, 3, 0, 4, 1, 1, 1, 1, 1, 1],
  [0, 3, 0, 4, 1, 5, 5, 5, 5, 1],
  [6, 6, 0, 4, 5, 5, 5, 5, 5, 1],
  [6, 6, 0, 4, 5, 5, 5, 7, 7, 1],
  [8, 6, 6, 4, 9, 9, 7, 7, 7, 7],
  [8, 6, 6, 4, 9, 9, 9, 7, 7, 7],
  [8, 8, 8, 8, 8, 9, 9, 9, 7, 7],
  [8, 8, 8, 9, 9, 9, 9, 9, 7, 7],
  [8, 8, 9, 9, 9, 9, 9, 9, 9, 9],
];

function board(): BoardState {
  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: REGIONS });
  state.cells[0][4] = 'star';
  return puzzleStateToBoardState(state);
}

// Rows 1-5 cover every cell of region 0, so its in-band stars are exact by
// counting rather than by search.
const band: Band = { kind: 'rowBand', indices: [0, 1, 2, 3, 4] };

describe('a claim cannot drift from its deduction', () => {
  it('rejects a claim whose reason is about other cells', () => {
    const state = board();
    const claims: CellClaim[] = [
      {
        cell: 27,
        value: 'cross',
        reason: { kind: 'unitQuota', unit: { kind: 'row', index: 2 }, need: 2, cells: [1, 2], placed: 0 },
      },
    ];
    const problems = validateClaims(claims, [{ cell: 27, type: 'forceEmpty' }], state);
    expect(problems.map((p) => p.problem)).toContain('reason does not mention the cell');
  });

  it('rejects a claim whose value disagrees with the deduction', () => {
    const state = board();
    const claims: CellClaim[] = [
      {
        cell: 27,
        value: 'star',
        reason: { kind: 'unitQuota', unit: { kind: 'row', index: 2 }, need: 1, cells: [27], placed: 1 },
      },
    ];
    const problems = validateClaims(claims, [{ cell: 27, type: 'forceEmpty' }], state);
    expect(problems.map((p) => p.problem)).toContain('claim says star, deduction says cross');
  });

  it('rejects a deduction with no claim and a claim with no deduction', () => {
    const state = board();
    const claims: CellClaim[] = [
      {
        cell: 11,
        value: 'cross',
        reason: { kind: 'unitQuota', unit: { kind: 'row', index: 1 }, need: 2, cells: [11], placed: 0 },
      },
    ];
    const problems = validateClaims(claims, [{ cell: 12, type: 'forceEmpty' }], state);
    expect(problems.map((p) => p.problem).sort()).toEqual([
      'claim says cross, deduction says cross'.replace('cross, deduction says cross', 'cross, deduction says cross'),
      'deduction has no claim',
      'mark claim has no deduction',
    ].sort().filter((p) => p !== 'claim says cross, deduction says cross'));
  });

  it('accepts the matching pair', () => {
    const state = board();
    const claims: CellClaim[] = [
      {
        cell: 27,
        value: 'cross',
        reason: { kind: 'unitQuota', unit: { kind: 'row', index: 2 }, need: 2, cells: [27], placed: 0 },
      },
    ];
    expect(validateClaims(claims, [{ cell: 27, type: 'forceEmpty' }], state)).toEqual([]);
  });
});

describe('a band budget cannot spend a lower bound', () => {
  it('builds when every contribution is exact, and closes', () => {
    const state = board();
    const region = state.regions.find((r) => r.id === 0)!;
    const built = buildBandBudget(state, band, [region], 2, 10);
    expect('budget' in built).toBe(true);
    if (!('budget' in built)) return;
    const committed = built.budget.contributions.reduce((sum, c) => sum + c.stars, 0);
    expect(committed + built.budget.remainingForTarget).toBe(built.budget.needInBand);
  });

  it('counts stars already placed in the band', () => {
    const state = board(); // row 1 holds a star at R1C5, region 0
    const region = state.regions.find((r) => r.id === 0)!;
    const built = buildBandBudget(state, band, [region], 2, 10);
    expect('budget' in built).toBe(true);
    if (!('budget' in built)) return;
    expect(built.budget.placedInBand).toBe(1);
    // 10 stars wanted, region 0 must still place 1, so 9 remain for the others.
    expect(built.budget.remainingForTarget).toBe(9);
  });
});

describe('the renderer says what the claim says', () => {
  it('names the cell, the unit and the count', () => {
    const state = board();
    const claim: CellClaim = {
      cell: 27,
      value: 'cross',
      reason: { kind: 'unitQuota', unit: { kind: 'row', index: 2 }, need: 2, cells: [27], placed: 0 },
    };
    const text = renderReason(claim.reason, claim, state);
    expect(text).toContain('R3C8');
    expect(text).toContain('row 3');
    expect(text).not.toMatch(/\b[A-J](?:10|[1-9])\b/);
  });

  it('renders a dead case from its typed failure, with or without a trace', () => {
    const state = board();
    // No trace: the assumption and the rule that broke, in one sentence.
    const short: CellClaim = {
      cell: 28,
      value: 'cross',
      reason: {
        kind: 'exhaustedCase',
        assumption: { cell: 28, value: 'star' },
        contradiction: { kind: 'unitShort', unit: 'column', index: 0, empties: 1, needed: 2 },
      },
    };
    expect(renderReason(short.reason, short, state)).toBe(
      'If R3C9 were a star, the position dies: column 1 could no longer reach 2 stars. So R3C9 must be a cross.',
    );

    // A trace: hypothesis, each forced mark with its rule, contradiction, conclusion.
    const chained: CellClaim = {
      cell: 28,
      value: 'cross',
      reason: {
        kind: 'exhaustedCase',
        assumption: { cell: 28, value: 'star' },
        contradiction: { kind: 'unitShort', unit: 'column', index: 0, empties: 1, needed: 2 },
        steps: [
          {
            cells: [{ row: 2, col: 3 }],
            value: 'cross',
            reason: { kind: 'adjacent', star: { row: 2, col: 8 } },
          },
        ],
      },
    };
    expect(renderReason(chained.reason, chained, state)).toBe(
      'If R3C9 were a star, then R3C4 must be a cross (adjacent to the star at R3C9), but column 1 ' +
        'could no longer reach 2 stars, so R3C9 cannot be a star.',
    );
  });

  it('never prints undefined', () => {
    const state = board();
    const claim: CellClaim = {
      cell: 5,
      value: 'star',
      reason: {
        kind: 'pattern',
        source: { kind: 'mined', patternId: '161030', pair: false, occurrences: 12, features: [] },
        proved: [5],
      },
    };
    expect(renderClaims([claim], state)).not.toContain('undefined');
  });
});
