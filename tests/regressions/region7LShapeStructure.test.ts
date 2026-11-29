import { describe, it, expect } from 'vitest';
import { createEmptyPuzzleState } from '../../src/types/puzzle';
import { findLShapes } from '../../src/logic/helpers';
import { G13Schema } from '../../src/logic/schemas/schemas/G13_simpleShapes';
import { puzzleStateToBoardState } from '../../src/logic/schemas/model/state';
import { toCanonicalDeductions } from '../../src/logic/schemas/deductionBridge';
import { expectQuotaRespected } from '../helpers/techniqueAssertions';

/**
 * Guard: region 7 of the example board is the four-cell L
 *   {(4,5) corner, (4,6) horizontal arm, (5,5) and (6,5) vertical arm}
 * and the solver must star (6,5), never the cells that sit next to the corner.
 * The corner (4,5) is adjacent to (5,5), so those two cannot both hold stars;
 * with one star per arm, (4,6) and (6,5) are forced.
 *
 * The rule lives in `G13_simpleShapes` since port 13 of specs/schema-engine.md:
 * (6,5) is a cell of every placement of the region's two non-adjacent stars, so
 * the enumeration names it without a dedicated L-shape branch. The old
 * `techniques/simpleShapes.ts` had one, and needed it.
 */

const EXAMPLE_REGIONS = [
  [10, 10, 10, 1, 1, 1, 2, 2, 3, 3],
  [10, 10, 10, 1, 1, 1, 2, 2, 3, 3],
  [4, 4, 10, 10, 1, 2, 2, 2, 2, 3],
  [4, 10, 10, 10, 1, 2, 2, 3, 2, 3],
  [4, 10, 5, 10, 1, 7, 7, 3, 3, 3],
  [4, 10, 5, 1, 1, 7, 3, 3, 9, 3],
  [4, 5, 5, 5, 1, 7, 3, 8, 9, 3],
  [4, 4, 5, 5, 5, 5, 5, 8, 9, 9],
  [4, 4, 6, 6, 6, 5, 5, 8, 9, 9],
  [6, 6, 6, 5, 5, 5, 5, 8, 9, 9],
];

const EXAMPLE_DEF = { size: 10, starsPerUnit: 2, regions: EXAMPLE_REGIONS };

describe('region 7 L-shape of the example board', () => {
  it('is detected as an L with corner (4,5) and one horizontal arm cell', () => {
    const state = createEmptyPuzzleState(EXAMPLE_DEF);
    const lShapes = findLShapes(state);
    const region7 = lShapes.find((shape) => shape.regionId === 7);

    expect(region7).toBeDefined();
    if (!region7) return;
    expect(region7.corner).toEqual({ row: 4, col: 5 });
    expect(region7.arms.horizontal).toEqual([{ row: 4, col: 6 }]);
    expect(region7.arms.vertical).toEqual([{ row: 5, col: 5 }, { row: 6, col: 5 }]);
  });

  it('stars the far vertical cell (6,5) and not the corner pair', async () => {
    const state = createEmptyPuzzleState(EXAMPLE_DEF);
    const apps = await G13Schema.apply({
      state: puzzleStateToBoardState(state),
      puzzleState: state,
    });

    const app = apps.find((application) => application.params.regionId === 7);
    expect(app).toBeDefined();
    if (!app) return;

    const marks = toCanonicalDeductions(app.deductions, state, 'schema-based');
    const stars = marks.flatMap((mark) =>
      mark.kind === 'cell' && mark.type === 'forceStar' ? [`${mark.cell.row},${mark.cell.col}`] : [],
    );
    expect(stars).toContain('6,5');
    expect(stars).not.toContain('5,5');
    expect(stars).not.toContain('4,5');

    // The application keeps every region inside its quota.
    expectQuotaRespected(state, {
      kind: 'place-star',
      resultCells: stars.map((key) => {
        const [row, col] = key.split(',').map(Number);
        return { row, col };
      }),
    });
  });
});
