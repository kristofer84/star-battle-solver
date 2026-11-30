import { describe, it, expect } from 'vitest';
import { renderExplanation } from '../src/logic/schemas/explanations/templates';
import type { ExplanationInstance, SchemaContext } from '../src/logic/schemas/types';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { createEmptyPuzzleState } from '../src/types/puzzle';

/**
 * Every cell named in a hint must be addressable on the board.
 *
 * History: the schema model labels cells "A1..J10" (row letter, column number).
 * That is its internal coordinate style, so templated sentences used to read
 * "so A7 and A9 must be stars" for two cells in row 1, and the hint panel's own
 * action line said "place a star at R1C9". The reader was given two coordinate
 * systems in four lines.
 */

const REGIONS = Array.from({ length: 10 }, (_, r) => new Array(10).fill(r % 10));

function ctx(): SchemaContext {
  return { state: puzzleStateToBoardState(createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: REGIONS })) };
}

describe('hint explanations use the board coordinate label', () => {
  it('renders a single cell as R#C#, never as a row letter', () => {
    const instance: ExplanationInstance = {
      schemaId: 'test',
      steps: [
        {
          kind: 'exclusionStar',
          entities: {
            cell: 8 * 10 + 6,
            units: [{ kind: 'row', id: 'row_9', breaks: 'full', starsPlaced: 2, starsRequired: 2, empties: 1 }],
          },
        },
      ],
    };
    const lines = renderExplanation(instance, ctx());
    expect(lines.join(' ')).toContain('R9C7');
    expect(lines.join(' ')).not.toMatch(/\b[A-J](?:10|[1-9])\b/);
  });

  it('renders a run of cells as R#C# to R#C#', () => {
    const instance: ExplanationInstance = {
      schemaId: 'test',
      steps: [
        {
          kind: 'adjacentExclusion',
          entities: { cell: 5 * 10 + 5, unit: { kind: 'row', id: 'row_5' }, candidates: [5 * 10 + 5, 5 * 10 + 6] },
        },
      ],
    };
    const text = renderExplanation(instance, ctx()).join(' ');
    expect(text).toMatch(/R6C6/);
    expect(text).not.toMatch(/\bF[1-9]\b/);
  });
});
