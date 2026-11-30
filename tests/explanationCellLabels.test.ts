import { describe, it, expect } from 'vitest';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import type { CellClaim } from '../src/logic/schemas/explanation/claims';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { createEmptyPuzzleState } from '../src/types/puzzle';

/**
 * Every cell named in a hint must be addressable on the board.
 *
 * History: the schema model labels cells "A1..J10" (row letter, column number).
 * That is its internal coordinate style, so sentences used to read "so A7 and A9
 * must be stars" for two cells in row 1, and the hint panel's own action line
 * said "place a star at R1C9". The reader was given two coordinate systems in
 * four lines. The claim renderer builds every label through
 * `explanation/labels.ts`, which is the one place a cell becomes text.
 */

const REGIONS = Array.from({ length: 10 }, (_, r) => new Array(10).fill(r % 10));

function board() {
  return puzzleStateToBoardState(
    createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: REGIONS }),
  );
}

describe('hint explanations use the board coordinate label', () => {
  it('renders a single cell as R#C#, never as a row letter', () => {
    const claims: CellClaim[] = [{
      cell: 8 * 10 + 6,
      value: 'cross',
      reason: {
        kind: 'unitQuota',
        unit: { kind: 'row', index: 8 },
        need: 0,
        cells: [8 * 10 + 6],
        placed: 2,
      },
    }];
    const text = renderClaims(claims, board());
    expect(text).toContain('R9C7');
    expect(text).not.toMatch(/\b[A-J](?:10|[1-9])\b/);
  });

  it('renders a set of cells as R#C# labels, never as a row letter', () => {
    const claims: CellClaim[] = [{
      cell: 5 * 10 + 5,
      value: 'cross',
      reason: {
        kind: 'lastSharedCandidate',
        units: [{ kind: 'row', index: 5 }, { kind: 'column', index: 5 }],
        cells: [5 * 10 + 5, 5 * 10 + 6],
      },
    }];
    const text = renderClaims(claims, board());
    expect(text).toMatch(/R6C6 and R6C7/);
    expect(text).not.toMatch(/\bF[1-9]\b/);
  });
});
